import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";
import {
  lookupPublicProfile,
  lookupPublicProfiles,
  MAX_BATCH_DURATION_MS,
  MAX_BATCH_RESPONSE_BYTES,
  MAX_BATCH_CONCURRENCY,
  REQUEST_TIMEOUT_MS,
  type PublicProfile,
  type UserLookupResult,
} from "./duolingo-api";
import { createOAuthProvider } from "./oauth-provider";
import type { OAuthEnv } from "./oauth-types";

export { AccountQuotaDurableObject } from "./account-quota";

const USERNAME_PATTERN = /^[\p{L}\p{N}_.-]+$/u;
const usernameSchema = z
  .string()
  .trim()
  .min(1, "Username must not be empty.")
  .max(50, "Username must be 50 characters or fewer.")
  .regex(
    USERNAME_PATTERN,
    "Use a Duolingo username only; email addresses and other lookup keys are not accepted.",
  );

const usernameListSchema = z
  .array(usernameSchema)
  .min(1, "Provide at least one username.")
  .refine(
    (usernames) =>
      new Set(usernames.map((username) => username.toLowerCase())).size ===
      usernames.length,
    "Duplicate usernames are not allowed in a batch.",
  );

const publicProfileSchema = z.record(z.string(), z.unknown());
const errorSchema = z.object({ code: z.string(), message: z.string() });
const lookupOutputSchema = z.object({
  username: z.string(),
  status: z.enum(["ok", "not_found", "error"]),
  profile: publicProfileSchema.nullable(),
  rawData: z.unknown().nullable(),
  error: errorSchema.optional(),
});
const batchResultSchema = z.object({
  username: z.string(),
  status: z.enum(["ok", "not_found", "error"]),
  profile: publicProfileSchema.nullable(),
  rawData: z.unknown().nullable(),
  error: errorSchema.optional(),
});
const batchOutputSchema = z.object({
  requested: z.number().int(),
  counts: z.object({
    found: z.number().int(),
    notFound: z.number().int(),
    errors: z.number().int(),
  }),
  results: z.array(batchResultSchema),
});
const courseOutputSchema = z.object({
  username: z.string(),
  status: z.enum(["ok", "not_found", "error"]),
  currentCourseId: z.unknown().nullable(),
  courses: z.array(publicProfileSchema),
  totals: z.object({
    courseCount: z.number().int(),
    courseXp: z.number(),
    crowns: z.number(),
  }),
  error: errorSchema.optional(),
});
const achievementOutputSchema = z.object({
  username: z.string(),
  status: z.enum(["ok", "not_found", "error"]),
  achievements: z.array(publicProfileSchema),
  achievementCount: z.number().int(),
  error: errorSchema.optional(),
});
const statsOutputSchema = z.object({
  username: z.string(),
  status: z.enum(["ok", "not_found", "error"]),
  stats: z.object({
    totalXp: z.number().nullable(),
    streak: z.number().nullable(),
    currentCourseId: z.string().nullable(),
    courseCount: z.number().int(),
    courseXp: z.number(),
    crowns: z.number(),
    languages: z.array(z.string()),
    xpDifference: z.number().nullable(),
  }).nullable(),
  error: errorSchema.optional(),
});
const comparisonOutputSchema = z.object({
  requested: z.number().int(),
  counts: z.object({
    found: z.number().int(),
    notFound: z.number().int(),
    errors: z.number().int(),
  }),
  users: z.array(z.object({
    username: z.string(),
    totalXp: z.number().nullable(),
    streak: z.number().nullable(),
    currentCourseId: z.string().nullable(),
    courseCount: z.number().int(),
  })),
  rankings: z.object({
    totalXp: z.array(z.object({ rank: z.number().int(), username: z.string(), value: z.number() })),
    streak: z.array(z.object({ rank: z.number().int(), username: z.string(), value: z.number() })),
  }),
  errors: z.array(z.object({ username: z.string(), status: z.enum(["not_found", "error"]), error: errorSchema.optional() })),
});

type JsonObject = Record<string, unknown>;

function jsonToolResult(data: JsonObject, isError = false) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
    structuredContent: data,
    ...(isError ? { isError: true } : {}),
  };
}

function getNumber(record: PublicProfile | null, key: string): number | null {
  const value = record?.[key];
  if (typeof value === "number" && Number.isFinite(value)) return value;
  return null;
}

function getString(record: PublicProfile | null, key: string): string | null {
  const value = record?.[key];
  return typeof value === "string" ? value : null;
}

function getArray(record: PublicProfile | null, key: string): PublicProfile[] {
  const value = record?.[key];
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item): item is PublicProfile =>
      typeof item === "object" && item !== null && !Array.isArray(item),
  );
}

function sumField(items: PublicProfile[], field: string): number {
  return items.reduce((sum, item) => {
    const value = item[field];
    return sum + (typeof value === "number" && Number.isFinite(value) ? value : 0);
  }, 0);
}

function countResults(results: UserLookupResult[]) {
  return {
    found: results.filter((item) => item.status === "ok").length,
    notFound: results.filter((item) => item.status === "not_found").length,
    errors: results.filter((item) => item.status === "error").length,
  };
}

function ranking(
  results: UserLookupResult[],
  field: "totalXp" | "streak",
): Array<{ rank: number; username: string; value: number }> {
  return results
    .filter((result) => result.status === "ok")
    .map((result) => ({ username: result.username, value: getNumber(result.profile, field) }))
    .filter((item): item is { username: string; value: number } => item.value !== null)
    .sort((a, b) => b.value - a.value || a.username.localeCompare(b.username))
    .map((item, index) => ({ rank: index + 1, ...item }));
}

export function createServer() {
  const server = new McpServer({
    name: "duolingo-userinfo-reader-mcp",
    version: "0.1.0",
  });

  server.registerTool(
    "get_user_info",
    {
      title: "Get one Duolingo public profile",
      description:
        "Read one explicitly supplied Duolingo username. Returns an allowlisted profile plus rawData containing the complete parsed upstream JSON response (up to 1 MiB), which may include email, phone, and private or internal fields; handle it as sensitive data.",
      inputSchema: z.object({ username: usernameSchema }),
      outputSchema: lookupOutputSchema,
    },
    async ({ username }) => {
      const result = await lookupPublicProfile(username);
      return jsonToolResult(result, result.status === "error");
    },
  );

  server.registerTool(
    "get_users_info",
    {
      title: "Get multiple Duolingo public profiles",
      description:
        `Read any number of explicitly supplied usernames; there is no fixed per-batch user-count ceiling. Results preserve input order. Each batch is bounded by a 64 KiB MCP request body, a ${MAX_BATCH_DURATION_MS / 1_000}-second total time limit, a ${MAX_BATCH_RESPONSE_BYTES / 1_048_576} MiB aggregate upstream-response budget, at most ${MAX_BATCH_CONCURRENCY} concurrent upstream requests, and ${REQUEST_TIMEOUT_MS / 1_000} seconds per username. Each successful result includes an allowlisted profile plus rawData with that query's complete parsed upstream JSON response (up to 1 MiB per username), which may contain sensitive or internal fields; email lookup and username enumeration are not supported.`,
      inputSchema: z.object({ usernames: usernameListSchema }),
      outputSchema: batchOutputSchema,
    },
    async ({ usernames }) => {
      const results = await lookupPublicProfiles(usernames);
      const data = { requested: usernames.length, counts: countResults(results), results };
      return jsonToolResult(data);
    },
  );

  server.registerTool(
    "compare_users",
    {
      title: "Compare Duolingo public profile metrics",
      description:
        `Compare public XP, streak, current course, and course count for two or more explicitly supplied usernames; there is no fixed per-batch user-count ceiling. The same 64 KiB request-body, ${MAX_BATCH_DURATION_MS / 1_000}-second batch-time, ${MAX_BATCH_RESPONSE_BYTES / 1_048_576} MiB aggregate-response, ${MAX_BATCH_CONCURRENCY}-concurrent-request, and ${REQUEST_TIMEOUT_MS / 1_000}-second per-user limits apply. Rankings include ties as stable sorted positions; no extra data is stored.`,
      inputSchema: z.object({
        usernames: usernameListSchema.min(2, "Provide at least two usernames to compare."),
      }),
      outputSchema: comparisonOutputSchema,
    },
    async ({ usernames }) => {
      const results = await lookupPublicProfiles(usernames);
      const found = results.filter((result) => result.status === "ok");
      const users = found.map((result) => {
        const courses = getArray(result.profile, "courses");
        return {
          username: result.username,
          totalXp: getNumber(result.profile, "totalXp"),
          streak: getNumber(result.profile, "streak"),
          currentCourseId: getString(result.profile, "currentCourseId"),
          courseCount: courses.length,
        };
      });
      const errors = results
        .filter((result) => result.status !== "ok")
        .map((result) => ({
          username: result.username,
          status: result.status as "not_found" | "error",
          ...(result.error ? { error: result.error } : {}),
        }));
      const data = {
        requested: usernames.length,
        counts: countResults(results),
        users,
        rankings: {
          totalXp: ranking(results, "totalXp"),
          streak: ranking(results, "streak"),
        },
        errors,
      };
      return jsonToolResult(data);
    },
  );

  server.registerTool(
    "get_user_learning_stats",
    {
      title: "Get derived Duolingo learning statistics",
      description:
        "Return a small JSON summary derived from one public profile: XP, streak, course count, course XP/crowns, languages, and the difference between total and course XP when both exist.",
      inputSchema: z.object({ username: usernameSchema }),
      outputSchema: statsOutputSchema,
    },
    async ({ username }) => {
      const result = await lookupPublicProfile(username);
      if (result.status !== "ok" || !result.profile) {
        return jsonToolResult({
          username: result.username,
          status: result.status,
          stats: null,
          ...(result.error ? { error: result.error } : {}),
        });
      }
      const profile = result.profile;
      const courses = getArray(profile, "courses");
      const totalXp = getNumber(profile, "totalXp");
      const courseXp = sumField(courses, "xp");
      const languages = Array.from(
        new Set(
          courses.flatMap((course) => [course.learningLanguage, course.fromLanguage])
            .filter((value): value is string => typeof value === "string" && value.length > 0),
        ),
      ).sort();
      const data = {
        username: result.username,
        status: result.status,
        stats: {
          totalXp,
          streak: getNumber(profile, "streak"),
          currentCourseId: getString(profile, "currentCourseId"),
          courseCount: courses.length,
          courseXp,
          crowns: sumField(courses, "crowns"),
          languages,
          xpDifference: totalXp === null ? null : totalXp - courseXp,
        },
      };
      return jsonToolResult(data);
    },
  );

  server.registerTool(
    "get_user_courses",
    {
      title: "Get Duolingo public course details",
      description:
        "Return the public course list for one username, including course title, language pair, XP, and crowns, plus aggregate totals.",
      inputSchema: z.object({ username: usernameSchema }),
      outputSchema: courseOutputSchema,
    },
    async ({ username }) => {
      const result = await lookupPublicProfile(username);
      const courses = result.status === "ok" ? getArray(result.profile, "courses") : [];
      const data = {
        username: result.username,
        status: result.status,
        currentCourseId: result.status === "ok" ? result.profile?.currentCourseId ?? null : null,
        courses,
        totals: {
          courseCount: courses.length,
          courseXp: sumField(courses, "xp"),
          crowns: sumField(courses, "crowns"),
        },
        ...(result.error ? { error: result.error } : {}),
      };
      return jsonToolResult(data, result.status === "error");
    },
  );

  server.registerTool(
    "get_user_achievements",
    {
      title: "Get Duolingo public achievement details",
      description:
        "Return achievement fields that pass the public-data allowlist for one username. Internal achievement payloads and unknown fields are omitted.",
      inputSchema: z.object({ username: usernameSchema }),
      outputSchema: achievementOutputSchema,
    },
    async ({ username }) => {
      const result = await lookupPublicProfile(username);
      const achievements = result.status === "ok" ? getArray(result.profile, "achievements") : [];
      const data = {
        username: result.username,
        status: result.status,
        achievements,
        achievementCount: achievements.length,
        ...(result.error ? { error: result.error } : {}),
      };
      return jsonToolResult(data, result.status === "error");
    },
  );

  return server;
}

const mcpHandler = createMcpHandler(createServer, {
  route: "/mcp",
});

const protectedMcpHandler = {
  fetch(request: Request, env: OAuthEnv, ctx: ExecutionContext) {
    return mcpHandler(request, env, ctx);
  },
};

export default createOAuthProvider(protectedMcpHandler);
