import { expect, it } from "vitest";
import { safeUrl } from "../src/logging.ts";

it("keeps reset tokens and query strings out of the logs", () => {
  expect(safeUrl("/api/auth/reset-password/abc123?callbackURL=%2Fx")).toBe(
    "/api/auth/reset-password/[hidden]",
  );
  expect(safeUrl("/api/me?token=abc123")).toBe("/api/me");
  expect(safeUrl("/api/auth/reset-password")).toBe("/api/auth/reset-password");
});
