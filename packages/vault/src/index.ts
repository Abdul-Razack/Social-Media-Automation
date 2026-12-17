import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const VERSION = "v1";
const IV_BYTES = 12;
const TAG_BYTES = 16;

export class VaultError extends Error {
  override name = "VaultError";
}

export interface Vault {
  /**
   * Encrypts a secret. `context` ties the result to its owner (for example
   * the user and connection IDs), so a value copied to another row won't open.
   */
  encrypt(plaintext: string, context: string): string;
  decrypt(payload: string, context: string): string;
  /** True when the value was encrypted with an older master key. */
  needsRotation(payload: string): boolean;
}

interface MasterKey {
  id: string;
  key: Buffer;
}

function loadKey(base64: string): MasterKey {
  const key = Buffer.from(base64, "base64");
  if (key.length !== 32) {
    throw new VaultError("The master key must be 32 bytes, encoded as base64");
  }
  // A short fingerprint says which key to use without revealing the key.
  return { id: createHash("sha256").update(key).digest("hex").slice(0, 8), key };
}

export function createVault(options: { masterKey: string; previousKey?: string }): Vault {
  const current = loadKey(options.masterKey);
  const keys = new Map([[current.id, current.key]]);
  if (options.previousKey) {
    const previous = loadKey(options.previousKey);
    keys.set(previous.id, previous.key);
  }

  function parse(payload: string) {
    const [version, keyId, iv, tag, data, ...rest] = payload.split(".");
    if (version !== VERSION || !keyId || !iv || !tag || data === undefined || rest.length > 0) {
      throw new VaultError("The stored secret has an unknown format");
    }
    return { keyId, iv, tag, data };
  }

  return {
    encrypt(plaintext, context) {
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv(ALGORITHM, current.key, iv, { authTagLength: TAG_BYTES });
      cipher.setAAD(Buffer.from(context, "utf8"));
      const data = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
      return [
        VERSION,
        current.id,
        iv.toString("base64url"),
        cipher.getAuthTag().toString("base64url"),
        data.toString("base64url"),
      ].join(".");
    },

    decrypt(payload, context) {
      const { keyId, iv, tag, data } = parse(payload);
      const key = keys.get(keyId);
      if (!key) throw new VaultError("The master key for this secret is not available");
      try {
        const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(iv, "base64url"), {
          authTagLength: TAG_BYTES,
        });
        decipher.setAAD(Buffer.from(context, "utf8"));
        decipher.setAuthTag(Buffer.from(tag, "base64url"));
        return Buffer.concat([
          decipher.update(Buffer.from(data, "base64url")),
          decipher.final(),
        ]).toString("utf8");
      } catch {
        throw new VaultError("The secret could not be decrypted");
      }
    },

    needsRotation(payload) {
      return parse(payload).keyId !== current.id;
    },
  };
}
