export const DUOLINGO_USERINFO_ENDPOINT =
  "https://www.duolingo.com/2017-06-30/users";

export const MAX_BATCH_SIZE = 10;
export const MAX_BATCH_CONCURRENCY = 3;
export const REQUEST_TIMEOUT_MS = 10_000;
export const MAX_RESPONSE_BYTES = 1_048_576;

export type LookupStatus = "ok" | "not_found" | "error";

export type LookupError = {
  code: string;
  message: string;
};

export type PublicProfile = Record<string, unknown>;

export type UserLookupResult = {
  username: string;
  status: LookupStatus;
  profile: PublicProfile | null;
  rawData: unknown | null;
  error?: LookupError;
};

const PROFILE_SCALAR_FIELDS = [
  "id",
  "username",
  "name",
  "bio",
  "picture",
  "streak",
  "totalXp",
  "currentCourseId",
  "learningLanguage",
  "fromLanguage",
] as const;

const COURSE_SCALAR_FIELDS = [
  "id",
  "title",
  "learningLanguage",
  "fromLanguage",
  "xp",
  "crowns",
] as const;

const ACHIEVEMENT_SCALAR_FIELDS = [
  "id",
  "name",
  "displayName",
  "title",
  "description",
  "progress",
  "maxProgress",
  "currentValue",
  "goalValue",
  "level",
  "tier",
  "icon",
  "iconUrl",
  "completed",
  "unlocked",
  "achieved",
  "total",
] as const;

const MAX_COURSES = 100;
const MAX_ACHIEVEMENTS = 200;
const MAX_TEXT_LENGTH = 2_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function safeScalar(value: unknown, maxLength = MAX_TEXT_LENGTH): unknown {
  if (typeof value === "string") return value.slice(0, maxLength);
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value === "boolean" || value === null) return value;
  return undefined;
}

function pickScalarFields(
  source: Record<string, unknown>,
  fields: readonly string[],
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const field of fields) {
    if (!Object.hasOwn(source, field)) continue;
    const value = safeScalar(source[field]);
    if (value !== undefined) result[field] = value;
  }
  return result;
}

function safePicture(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 2_048) return undefined;
  const candidate = value.startsWith("//") ? `https:${value}` : value;
  try {
    const parsed = new URL(candidate);
    return parsed.protocol === "https:" ? candidate : undefined;
  } catch {
    return undefined;
  }
}

function sanitizeCourse(value: unknown): Record<string, unknown> | null {
  if (!isRecord(value)) return null;
  const course = pickScalarFields(value, COURSE_SCALAR_FIELDS);
  return Object.keys(course).length > 0 ? course : null;
}

function sanitizeAchievement(value: unknown): Record<string, unknown> | null {
  if (!isRecord(value)) return null;
  const achievement = pickScalarFields(value, ACHIEVEMENT_SCALAR_FIELDS);
  return Object.keys(achievement).length > 0 ? achievement : null;
}

function sanitizeStreakData(value: unknown): Record<string, unknown> | undefined {
  if (!isRecord(value)) return undefined;
  const currentStreak = safeScalar(value.currentStreak);
  if (currentStreak === undefined) return undefined;
  return { currentStreak };
}

/**
 * Copy only fields deliberately classified as safe public profile data.
 * Unknown, private, internal, contact, classroom, and account-security fields
 * are dropped rather than passed through.
 */
export function sanitizePublicProfile(raw: unknown): PublicProfile {
  if (!isRecord(raw)) return {};

  const profile = pickScalarFields(raw, PROFILE_SCALAR_FIELDS);
  const picture = safePicture(raw.picture);
  if (picture) profile.picture = picture;
  else delete profile.picture;

  if (Array.isArray(raw.courses)) {
    profile.courses = raw.courses
      .slice(0, MAX_COURSES)
      .map(sanitizeCourse)
      .filter((course): course is Record<string, unknown> => course !== null);
  }

  if (Array.isArray(raw.achievements)) {
    profile.achievements = raw.achievements
      .slice(0, MAX_ACHIEVEMENTS)
      .map(sanitizeAchievement)
      .filter(
        (achievement): achievement is Record<string, unknown> =>
          achievement !== null,
      );
  }

  const streakData = sanitizeStreakData(raw.streakData);
  if (streakData) profile.streakData = streakData;

  return profile;
}

export function normalizeUsername(input: string): string {
  const username = input.trim();
  if (!username) throw new TypeError("Username must not be empty.");
  if (username.length > 50) {
    throw new TypeError("Username must be 50 characters or fewer.");
  }
  if (!/^[\p{L}\p{N}_.-]+$/u.test(username)) {
    throw new TypeError(
      "Use a Duolingo username only; email addresses and other lookup keys are not accepted.",
    );
  }
  return username;
}

function errorResult(
  username: string,
  code: string,
  message: string,
  rawData: unknown | null = null,
): UserLookupResult {
  return {
    username,
    status: "error",
    profile: null,
    rawData,
    error: { code, message },
  };
}

async function readLimitedJson(response: Response): Promise<unknown> {
  if (!response.body) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > MAX_RESPONSE_BYTES) {
      throw new Error("response_too_large");
    }
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw new Error("response_too_large");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
}

export async function lookupPublicProfile(
  requestedUsername: string,
  fetchImpl: typeof fetch = fetch,
): Promise<UserLookupResult> {
  let username = requestedUsername;
  try {
    username = normalizeUsername(requestedUsername);
  } catch (error) {
    return errorResult(
      requestedUsername,
      "invalid_username",
      error instanceof Error ? error.message : "Invalid username.",
    );
  }

  const url = new URL(DUOLINGO_USERINFO_ENDPOINT);
  url.searchParams.set("username", username);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetchImpl(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "Cache-Control": "no-store",
        "User-Agent": "Duolingo-Userinfo-Reader-MCP/0.1.0",
      },
      redirect: "error",
      signal: controller.signal,
    });

    if (response.status === 404) {
      return { username, status: "not_found", profile: null, rawData: null };
    }
    if (response.status === 429) {
      return errorResult(
        username,
        "rate_limited",
        "Duolingo rate-limited this request. Wait before trying again.",
      );
    }
    if (!response.ok) {
      const code = response.status >= 500 ? "upstream_unavailable" : "upstream_error";
      return errorResult(
        username,
        code,
        `Duolingo returned HTTP ${response.status}. No response body was forwarded.`,
      );
    }

    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().includes("application/json")) {
      return errorResult(
        username,
        "invalid_response",
        "Duolingo returned a non-JSON response.",
      );
    }

    let payload: unknown;
    try {
      payload = await readLimitedJson(response);
    } catch (error) {
      const code = error instanceof Error && error.message === "response_too_large"
        ? "response_too_large"
        : "invalid_response";
      return errorResult(
        username,
        code,
        code === "response_too_large"
          ? "Duolingo response exceeded the 1 MiB safety limit."
          : "Duolingo returned invalid JSON.",
      );
    }

    if (!isRecord(payload) || !Array.isArray(payload.users)) {
      return errorResult(
        username,
        "invalid_response",
        "Duolingo response did not contain a users array.",
        payload,
      );
    }

    const match = payload.users.find(
      (candidate) =>
        isRecord(candidate) &&
        typeof candidate.username === "string" &&
        candidate.username.toLowerCase() === username.toLowerCase(),
    );
    if (!match || !isRecord(match)) {
      return { username, status: "not_found", profile: null, rawData: payload };
    }

    return {
      username,
      status: "ok",
      profile: sanitizePublicProfile(match),
      rawData: payload,
    };
  } catch {
    if (controller.signal.aborted) {
      return errorResult(
        username,
        "timeout",
        `Duolingo did not respond within ${REQUEST_TIMEOUT_MS / 1_000} seconds.`,
      );
    }
    return errorResult(
      username,
      "network_error",
      "The request to Duolingo failed. Check connectivity and try again later.",
    );
  } finally {
    clearTimeout(timeout);
  }
}

export async function lookupPublicProfiles(
  usernames: readonly string[],
  fetchImpl: typeof fetch = fetch,
): Promise<UserLookupResult[]> {
  if (usernames.length < 1 || usernames.length > MAX_BATCH_SIZE) {
    throw new RangeError(`Provide between 1 and ${MAX_BATCH_SIZE} usernames.`);
  }

  const normalized = usernames.map(normalizeUsername);
  const unique = new Set(normalized.map((username) => username.toLowerCase()));
  if (unique.size !== normalized.length) {
    throw new TypeError("Duplicate usernames are not allowed in a batch.");
  }

  const results = new Array<UserLookupResult>(normalized.length);
  let nextIndex = 0;
  const workerCount = Math.min(MAX_BATCH_CONCURRENCY, normalized.length);
  const workers = Array.from({ length: workerCount }, async () => {
    while (true) {
      const index = nextIndex++;
      if (index >= normalized.length) return;
      results[index] = await lookupPublicProfile(normalized[index]!, fetchImpl);
    }
  });
  await Promise.all(workers);
  return results;
}
