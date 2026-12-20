import bcrypt from "bcryptjs"
import { randomBytes , scrypt, timingSafeEqual } from "crypto"

const N = 16384, R = 8, P = 1, KEYLEN = 32; // Node's own defaults: similar strength to bcrypt cost 10, much cheaper on the CPU

const derive = (plain: string, salt: Buffer) =>
  new Promise<Buffer>((resolve, reject) =>
    scrypt(plain, salt, KEYLEN, { N, r: R, p: P, maxmem: 64 * 1024 * 1024 }, (err, key) => (err ? reject(err) : resolve(key)))
  );

export async function hashPassword(plain: string) {
  const salt = randomBytes(16);
  const key = await derive(plain, salt);
  return `scrypt$${salt.toString("base64")}$${key.toString("base64")}`;
}

export async function verifyPassword(plain: string, hash: string) {
  if (!hash) return false;
  if (hash.startsWith("scrypt$")) {
    const [, salt, key] = hash.split("$");
    const expected = Buffer.from(key, "base64");
    const actual = await derive(plain, Buffer.from(salt, "base64"));
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  }
  return bcrypt.compare(plain, hash); // legacy hash
}

export const needsRehash = (hash: string) => !hash.startsWith("scrypt$");
