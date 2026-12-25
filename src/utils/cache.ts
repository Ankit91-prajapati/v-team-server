import { getRedis } from "../services/redis";

// A tiny cache: remember the answer of slow work for a few seconds so 1000 people asking
// the same thing cause ONE database query instead of 1000.
//
//   const data = await cached(`risks:${groupId}`, 30, () => buildRisks(groupId));
//
// - Keys MUST include the group/user (e.g. `risks:${groupId}`), or people would see each other's data!
// - With Redis the cache is shared by all servers. Without Redis each server has its own small cache.
// - If 100 requests arrive at the same moment for the same key, `loader` runs ONCE (no "stampede").

type Entry = { value: unknown; expires: number };

const memory = new Map<string, Entry>();
const inFlight = new Map<string, Promise<unknown>>();
const MAX_MEMORY_KEYS = 500; // never let the cache eat all the RAM
const PREFIX = "cache:";

function remember(key: string, value: unknown, ttlSeconds: number) {
  if (memory.size >= MAX_MEMORY_KEYS) {
    // Drop expired items first, then the oldest one.
    const now = Date.now();
    for (const [k, e] of memory) if (e.expires <= now) memory.delete(k);
    if (memory.size >= MAX_MEMORY_KEYS) memory.delete(memory.keys().next().value as string);
  }
  memory.set(key, { value, expires: Date.now() + ttlSeconds * 1000 });
}

export async function cached<T>(key: string, ttlSeconds: number, loader: () => Promise<T>): Promise<T> {
  const redis = getRedis();
  const fullKey = PREFIX + key;

  // 1) Fresh copy in this server's memory?
  const hit = memory.get(fullKey);
  if (hit && hit.expires > Date.now()) return hit.value as T;

  // 2) Someone is already loading this exact thing? Wait for them instead of doing it again.
  const running = inFlight.get(fullKey);
  if (running) return running as Promise<T>;

  const job = (async () => {
    // 3) Shared copy in Redis? (errors are ignored: Redis is only an optimisation)
    if (redis) {
      try {
        const text = await redis.get(fullKey);
        if (text !== null) {
          const value = JSON.parse(text) as T;
          remember(fullKey, value, Math.min(ttlSeconds, 5)); // tiny local copy saves Redis round-trips
          return value;
        }
      } catch {
        /* Redis down: just load fresh */
      }
    }
    // 4) Really do the work.
    const value = await loader();
    remember(fullKey, value, ttlSeconds);
    if (redis) redis.set(fullKey, JSON.stringify(value), "EX", ttlSeconds).catch(() => {});
    return value;
  })();

  inFlight.set(fullKey, job);
  try {
    return await job;
  } finally {
    inFlight.delete(fullKey); // also runs when loader throws, so errors are never cached
  }
}

/** Forget every key that starts with `prefix` (e.g. invalidate(`risks:${groupId}`) after a ticket changes). */
export async function invalidate(prefix: string) {
  const start = PREFIX + prefix;
  for (const k of memory.keys()) if (k.startsWith(start)) memory.delete(k);
  const redis = getRedis();
  if (!redis) return;
  try {
    let cursor = "0";
    do {
      const [next, keys] = await redis.scan(cursor, "MATCH", `${start}*`, "COUNT", 200);
      cursor = next;
      if (keys.length) await redis.del(...keys);
    } while (cursor !== "0");
  } catch {
    /* ignore: entries expire by themselves anyway */
  }
}

/** Test helper: empty the local memory cache. */
export function clearMemoryCache() {
  memory.clear();
  inFlight.clear();
}