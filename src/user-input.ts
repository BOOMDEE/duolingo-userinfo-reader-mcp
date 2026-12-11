import { z } from "zod";

const USERNAME_PATTERN = /^[\p{L}\p{N}_.-]+$/u;

export const usernameSchema = z
  .string()
  .trim()
  .min(1, "Username must not be empty.")
  .max(50, "Username must be 50 characters or fewer.")
  .regex(
    USERNAME_PATTERN,
    "Use a Duolingo username only; email addresses and other lookup keys are not accepted.",
  );

export const usernameListSchema = z
  .array(usernameSchema)
  .min(1, "Provide at least one username.")
  .refine(
    (usernames) =>
      new Set(usernames.map((username) => username.toLowerCase())).size ===
      usernames.length,
    "Duplicate usernames are not allowed in a batch.",
  );
