// Encrypts integration tokens before they are saved (AES-256-GCM). A database leak alone never exposes them.
// The key comes from ENCRYPTION_KEY, or (if you did not set one) from JWT_SECRET.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "crypto";
import { env } from "../config/env";

const key = createHash("sha256").update(env.ENCRYPTION_KEY || env.JWT_SECRET).digest(); // 32 bytes

export function encrypt(plain: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((b) => b.toString("base64")).join(".");
}

export function decrypt(blob: string) {
  const [iv, tag, data] = blob.split(".").map((p) => Buffer.from(p, "base64"));
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

// "ghp_abcdefgh1234" -> "••••1234" (the only part of a secret the UI ever sees)
export const hint = (secret: string) => (secret.length > 8 ? `••••${secret.slice(-4)}` : "••••");
