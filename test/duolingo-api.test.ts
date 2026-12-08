import { describe, expect, it, vi } from "vitest";
import {
  DUOLINGO_USERINFO_ENDPOINT,
  lookupPublicProfile,
  lookupPublicProfiles,
  MAX_BATCH_CONCURRENCY,
  MAX_BATCH_RESPONSE_BYTES,
  MAX_RESPONSE_BYTES,
  MAX_BATCH_DURATION_MS,
  REQUEST_TIMEOUT_MS,
  normalizeUsername,
  sanitizePublicProfile,
} from "../src/duolingo-api";

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

describe("normalizeUsername", () => {
  it("trims valid usernames and supports Unicode letters", () => {
    expect(normalizeUsername("  learner_01  ")).toBe("learner_01");
    expect(normalizeUsername("学習者-01")).toBe("学習者-01");
  });

  it.each(["", "   ", "person@example.com", "name/path", "bad?query", "x".repeat(51)])(
    "rejects invalid lookup input %s",
    (input) => {
      expect(() => normalizeUsername(input)).toThrow();
    },
  );
});

describe("sanitizePublicProfile", () => {
  it("keeps public profile/course/achievement fields and drops sensitive or uncertain fields", () => {
    const profile = sanitizePublicProfile({
      id: 123,
      username: "learner",
      name: "Learner",
      bio: "Learning Japanese",
      picture: "https://duolingo-images.s3.amazonaws.com/avatar.jpg",
      profileCountry: "JP",
      creationDate: 1_700_000_000,
      streak: 42,
      totalXp: 9000,
      currentCourseId: "DUOLINGO_JA_EN",
      learningLanguage: "ja",
      fromLanguage: "en",
      email: "must-never-return@example.com",
      emailVerified: true,
      phone: "+1-555-0100",
      hasPhoneNumber: true,
      token: "secret",
      roles: ["admin"],
      privacySettings: { discoverable: true },
      joinedClassroomIds: ["internal-class"],
      internalFlag: "hidden",
      streakData: { currentStreak: 42, privateActivityLog: [1, 2] },
      courses: [
        {
          id: "DUOLINGO_JA_EN",
          title: "Japanese",
          learningLanguage: "ja",
          fromLanguage: "en",
          xp: 500,
          crowns: 20,
          authorId: "internal-author",
          healthEnabled: false,
          classroomId: "private-class",
        },
      ],
      achievements: [
        {
          id: "streak_10",
          name: "On a roll",
          progress: 10,
          iconUrl: "https://example.com/achievement.png",
          email: "must-never-return@example.com",
          internalPayload: "hidden",
        },
      ],
      _achievements: [{ secret: "hidden" }],
    });

    expect(profile).toEqual({
      id: 123,
      username: "learner",
      name: "Learner",
      bio: "Learning Japanese",
      picture: "https://duolingo-images.s3.amazonaws.com/avatar.jpg",
      streak: 42,
      totalXp: 9000,
      currentCourseId: "DUOLINGO_JA_EN",
      learningLanguage: "ja",
      fromLanguage: "en",
      courses: [
        {
          id: "DUOLINGO_JA_EN",
          title: "Japanese",
          learningLanguage: "ja",
          fromLanguage: "en",
          xp: 500,
          crowns: 20,
        },
      ],
      achievements: [
        {
          id: "streak_10",
          name: "On a roll",
          progress: 10,
          iconUrl: "https://example.com/achievement.png",
        },
      ],
      streakData: { currentStreak: 42 },
    });
    expect(profile).not.toHaveProperty("profileCountry");
    expect(profile).not.toHaveProperty("creationDate");
  });

  it("rejects non-HTTPS profile image URLs", () => {
    expect(sanitizePublicProfile({ picture: "javascript:alert(1)" })).toEqual({});
  });
});

describe("lookupPublicProfile", () => {
  it("uses only the fixed endpoint and returns both a filtered profile and complete raw JSON", async () => {
    const invalidFetch = vi.fn() as unknown as typeof fetch;
    const invalidResult = await lookupPublicProfile("learner name", invalidFetch);
    expect(invalidResult.status).toBe("error");
    expect(invalidResult.error?.code).toBe("invalid_username");
    expect(invalidFetch).not.toHaveBeenCalled();

    const upstreamPayload = {
      responseVersion: "v2",
      users: [
        {
          username: "learner_1",
          totalXp: 123,
          email: "should-not-leak@example.com",
          phone: "+1-555-0100",
          profileCountry: "JP",
          internalFlag: "preserved only in rawData",
        },
      ],
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      expect(url.origin + url.pathname).toBe(DUOLINGO_USERINFO_ENDPOINT);
      expect(url.searchParams.get("username")).toBe("learner_1");
      return jsonResponse(upstreamPayload);
    }) as unknown as typeof fetch;

    const result = await lookupPublicProfile("learner_1", fetchMock);
    expect(result).toEqual({
      username: "learner_1",
      status: "ok",
      profile: { username: "learner_1", totalXp: 123 },
      rawData: upstreamPayload,
    });
  });

  it("returns not_found for an empty users array", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ users: [] })) as unknown as typeof fetch;
    await expect(lookupPublicProfile("missing_user", fetchMock)).resolves.toEqual({
      username: "missing_user",
      status: "not_found",
      profile: null,
      rawData: { users: [] },
    });
  });

  it("turns upstream rate limiting into a safe structured error", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ error: "private upstream detail" }, 429)) as unknown as typeof fetch;
    const result = await lookupPublicProfile("learner_1", fetchMock);
    expect(result.status).toBe("error");
    expect(result.error?.code).toBe("rate_limited");
    expect(JSON.stringify(result)).not.toContain("private upstream detail");
  });

  it("rejects an upstream JSON response above the per-user byte limit", async () => {
    const body = JSON.stringify({ users: [], padding: "x".repeat(MAX_RESPONSE_BYTES) });
    const fetchMock = vi.fn(async () => new Response(body, {
      headers: { "content-type": "application/json" },
    })) as unknown as typeof fetch;
    const result = await lookupPublicProfile("learner_1", fetchMock);
    expect(result.status).toBe("error");
    expect(result.error?.code).toBe("response_too_large");
    expect(result.rawData).toBeNull();
  });

  it("applies a per-request timeout and returns a safe error", async () => {
    vi.useFakeTimers();
    try {
      const fetchMock = vi.fn((_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
        }),
      ) as unknown as typeof fetch;
      const pending = lookupPublicProfile("learner_1", fetchMock);
      await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
      const result = await pending;
      expect(result.status).toBe("error");
      expect(result.error?.code).toBe("timeout");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("lookupPublicProfiles", () => {
  it("preserves input order, rawData, and rejects repeated usernames", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const username = new URL(String(input)).searchParams.get("username") ?? "";
      return jsonResponse({ users: [{ username, totalXp: 1 }] });
    }) as unknown as typeof fetch;
    const results = await lookupPublicProfiles(["one", "two"], fetchMock);
    expect(results.map((item) => item.username)).toEqual(["one", "two"]);
    expect(results.map((item) => item.rawData)).toEqual([
      { users: [{ username: "one", totalXp: 1 }] },
      { users: [{ username: "two", totalXp: 1 }] },
    ]);
    await expect(lookupPublicProfiles(["One", "one"], fetchMock)).rejects.toThrow(/Duplicate/);
  });

  it("allows more than ten explicitly supplied users without a fixed count cap", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const username = new URL(String(input)).searchParams.get("username") ?? "";
      return jsonResponse({ users: [{ username, totalXp: 1 }] });
    }) as unknown as typeof fetch;
    const usernames = Array.from({ length: 12 }, (_, index) => `user_${index}`);
    const results = await lookupPublicProfiles(usernames, fetchMock);
    expect(results).toHaveLength(12);
    expect(results.every((result) => result.status === "ok" && result.rawData !== null)).toBe(true);
    expect(results.map((result) => result.username)).toEqual(usernames);
  });

  it("caps concurrent upstream requests at three while processing a batch above ten users", async () => {
    let active = 0;
    let peak = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 2));
      active -= 1;
      const username = new URL(String(input)).searchParams.get("username") ?? "";
      return jsonResponse({ users: [{ username, totalXp: 1 }] });
    }) as unknown as typeof fetch;
    const usernames = Array.from({ length: 12 }, (_, index) => `user_${index}`);
    const results = await lookupPublicProfiles(usernames, fetchMock);
    expect(results).toHaveLength(12);
    expect(peak).toBeLessThanOrEqual(MAX_BATCH_CONCURRENCY);
    expect(peak).toBe(MAX_BATCH_CONCURRENCY);
  });

  it("stops launching upstream requests after the aggregate response budget is exhausted", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const username = new URL(String(input)).searchParams.get("username") ?? "";
      return jsonResponse({ users: [{ username, padding: "x".repeat(1_000_000) }] });
    }) as unknown as typeof fetch;
    const usernames = Array.from({ length: 12 }, (_, index) => `user_${index}`);
    const results = await lookupPublicProfiles(usernames, fetchMock);
    expect(results).toHaveLength(12);
    expect(results.some((result) => result.error?.code === "batch_response_limit")).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(8);
    expect(MAX_BATCH_RESPONSE_BYTES).toBe(8 * 1024 * 1024);
  });

  it("returns batch-timeout errors for work not started before the deadline", async () => {
    vi.useFakeTimers();
    try {
      const initialTime = Date.now();
      let callCount = 0;
      let releaseRequests!: () => void;
      const requestsStarted = new Promise<void>((resolve) => {
        releaseRequests = resolve;
      });
      const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
        callCount += 1;
        if (callCount === MAX_BATCH_CONCURRENCY) {
          vi.setSystemTime(initialTime + MAX_BATCH_DURATION_MS + 1);
          releaseRequests();
        }
        await requestsStarted;
        const username = new URL(String(input)).searchParams.get("username") ?? "";
        return jsonResponse({ users: [{ username }] });
      }) as unknown as typeof fetch;
      const results = await lookupPublicProfiles(["first", "second", "third", "fourth"], fetchMock);
      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(results.slice(3).every((result) => result.error?.code === "batch_timeout")).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
