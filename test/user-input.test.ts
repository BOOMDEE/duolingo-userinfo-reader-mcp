import { describe, expect, it } from "vitest";
import { z } from "zod";
import { usernameListSchema, usernameSchema } from "../src/user-input";

describe("MCP username input compatibility", () => {
  it("advertises portable schemas for single and batch username inputs", () => {
    for (const schema of [
      z.object({ username: usernameSchema }),
      z.object({ usernames: usernameListSchema }),
      z.object({ usernames: usernameListSchema.min(2) }),
    ]) {
      const jsonSchema = z.toJSONSchema(schema);
      expect(JSON.stringify(jsonSchema)).not.toContain("pattern");
      expect(JSON.stringify(jsonSchema)).not.toContain("\\\\p{");
      expect(JSON.stringify(jsonSchema)).toContain("maxLength");
    }
  });

  it("still trims and accepts Unicode letters and numbers on the server", () => {
    expect(usernameSchema.parse("  学習者-１２  ")).toBe("学習者-１２");
    expect(usernameListSchema.parse(["BOOMDEE_Mango", "用户.２"])).toEqual([
      "BOOMDEE_Mango",
      "用户.２",
    ]);
  });

  it.each(["", "  ", "a".repeat(51), "person@example.com", "name/path", "name?query", "name🚀"])(
    "rejects invalid username %s on the server",
    (username) => {
      expect(usernameSchema.safeParse(username).success).toBe(false);
    },
  );

  it("retains batch uniqueness and minimum-size checks", () => {
    expect(usernameListSchema.safeParse([]).success).toBe(false);
    expect(usernameListSchema.safeParse(["Learner", "learner"]).success).toBe(false);
    expect(usernameListSchema.min(2).safeParse(["learner"]).success).toBe(false);
    expect(usernameListSchema.safeParse(["good", "person@example.com"]).success).toBe(false);
  });
});
