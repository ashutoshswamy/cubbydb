import { createCipheriv, createDecipheriv, randomBytes, scrypt, scryptSync, timingSafeEqual } from "node:crypto";
import { CubbyError } from "./errors.js";

// OWASP's recommended scrypt cost, in the variant that needs 32 MB instead of 128.
const COST = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };

/** Encrypts values with AES-256-GCM. */
export class Cipher {
  readonly salt: string;
  #key: Buffer;

  constructor(passphrase: string, salt = randomBytes(16).toString("base64")) {
    this.salt = salt;
    this.#key = scryptSync(passphrase, Buffer.from(salt, "base64"), 32, COST);
  }

  /** `context` must match when opening, so a stored value cannot be moved to another key. */
  seal(text: string, context: string): string {
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.#key, nonce).setAAD(Buffer.from(context));
    return Buffer.concat([nonce, cipher.update(text, "utf8"), cipher.final(), cipher.getAuthTag()]).toString("base64");
  }

  open(sealed: string, context: string): string {
    const bytes = Buffer.from(sealed, "base64");
    try {
      const decipher = createDecipheriv("aes-256-gcm", this.#key, bytes.subarray(0, 12), { authTagLength: 16 });
      decipher.setAAD(Buffer.from(context)).setAuthTag(bytes.subarray(-16));
      return decipher.update(bytes.subarray(12, -16), undefined, "utf8") + decipher.final("utf8");
    } catch (cause) {
      throw new CubbyError("WRONG_KEY", `Cannot decrypt "${context}": the encryption key is wrong or the data was altered.`, { cause });
    }
  }
}

function hash(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, Buffer.from(salt, "base64"), 32, COST, (error, key) => (error ? reject(error) : resolve(key)));
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("base64");
  return `${salt}:${(await hash(password, salt)).toString("base64")}`;
}

export async function checkPassword(password: string, stored: string): Promise<boolean> {
  const [salt = "", expected = ""] = stored.split(":");
  return timingSafeEqual(await hash(password, salt), Buffer.from(expected, "base64"));
}
