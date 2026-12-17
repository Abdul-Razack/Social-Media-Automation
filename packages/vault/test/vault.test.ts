import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createVault, VaultError } from "../src/index.ts";

const newKey = () => randomBytes(32).toString("base64");
const SECRET = "AIzaSy-example-key-1234";

describe("vault", () => {
  const masterKey = newKey();
  const vault = createVault({ masterKey });

  it("returns the original secret", () => {
    expect(vault.decrypt(vault.encrypt(SECRET, "u1:c1"), "u1:c1")).toBe(SECRET);
  });

  it("hides the secret and never produces the same output twice", () => {
    const first = vault.encrypt(SECRET, "u1:c1");
    expect(first).not.toContain(SECRET);
    expect(first).not.toContain(Buffer.from(SECRET).toString("base64url"));
    expect(vault.encrypt(SECRET, "u1:c1")).not.toBe(first);
  });

  it("refuses a secret moved to another owner", () => {
    const payload = vault.encrypt(SECRET, "u1:c1");
    expect(() => vault.decrypt(payload, "u2:c1")).toThrow(VaultError);
  });

  it("refuses a changed secret", () => {
    const parts = vault.encrypt(SECRET, "u1:c1").split(".");
    const data = Buffer.from(parts[4]!, "base64url");
    data[0] = data[0]! ^ 1;
    parts[4] = data.toString("base64url");
    expect(() => vault.decrypt(parts.join("."), "u1:c1")).toThrow(VaultError);
  });

  it("refuses the wrong master key", () => {
    const payload = vault.encrypt(SECRET, "u1:c1");
    expect(() => createVault({ masterKey: newKey() }).decrypt(payload, "u1:c1")).toThrow(VaultError);
  });

  it("opens old secrets during key rotation", () => {
    const old = vault.encrypt(SECRET, "u1:c1");
    const rotated = createVault({ masterKey: newKey(), previousKey: masterKey });
    expect(rotated.decrypt(old, "u1:c1")).toBe(SECRET);
    expect(rotated.needsRotation(old)).toBe(true);
    expect(rotated.needsRotation(rotated.encrypt(SECRET, "u1:c1"))).toBe(false);
  });

  it("rejects a master key of the wrong size", () => {
    expect(() => createVault({ masterKey: "dG9vLXNob3J0" })).toThrow(VaultError);
  });
});
