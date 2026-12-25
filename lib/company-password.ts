import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

export const USERNAME_PATTERN = /^[a-z0-9][a-z0-9._-]{2,39}$/;
export const MIN_PASSWORD = 8;
export const MAX_PASSWORD = 200;

const COST = 32768;

export function normalizeUsername(value: unknown) {
  return String(value ?? "").trim().toLowerCase();
}

function derive(password: string, salt: Buffer, cost: number) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password.normalize("NFKC"), salt, 32, { N: cost, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (error, key) => error ? reject(error) : resolve(key));
  });
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  return `scrypt$${COST}$${salt.toString("base64url")}$${(await derive(password, salt, COST)).toString("base64url")}`;
}

// Without a stored hash (unknown username) the same work is done, so the answer time does not reveal which usernames exist.
export async function verifyPassword(password: string, stored: string | null | undefined) {
  const [kind, cost, salt, key] = (stored ?? "").split("$");
  if (kind !== "scrypt" || !salt || !key) {
    await derive(password, Buffer.alloc(16), COST);
    return false;
  }
  const expected = Buffer.from(key, "base64url");
  const actual = await derive(password, Buffer.from(salt, "base64url"), Number(cost));
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
