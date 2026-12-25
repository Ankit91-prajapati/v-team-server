import Redis from "ioredis";
import { env } from "../config/env";

// Redis = a super-fast shared notebook that ALL copies of our server can read and write.
// It is OPTIONAL: if REDIS_URL is empty, nothing here connects and the app works on one server (like before).
//
// We use it for 3 things:  1) shared rate limits  2) shared cache  3) live chat between servers (pub/sub)

let main: Redis | null = null;
let subscriber: Redis | null = null;

export const isRedisEnabled = () => Boolean(env.REDIS_URL) || main !== null;

function make(name: string): Redis {
  const client = new Redis(env.REDIS_URL, {
    lazyConnect: false,
    maxRetriesPerRequest: 2, // a command fails fast instead of making the user wait forever
 enableOfflineQueue: true, // when Redis is down, do NOT pile up commands in memory
    retryStrategy: (attempt) => Math.min(attempt * 200, 5000), // keep trying to reconnect, up to every 5 s
    connectTimeout: 5000,
  });
  // Without this handler a Redis outage would crash Node ("unhandled error event"). We just log it.
  let lastLog = 0;
  client.on("error", (err) => {
    if (Date.now() - lastLog > 10_000) {
      lastLog = Date.now();
      console.error(`[redis:${name}] ${err.message} (the app keeps working without it)`);
    }
  });
  return client;
}

/** The normal connection (commands like GET / SET / INCR). Returns null when Redis is not configured. */
export function getRedis(): Redis | null {
  if (!isRedisEnabled()) return null;
  return (main ??= make("main"));
}

/** A SEPARATE connection for listening to channels. (A connection that subscribes can do nothing else.) */
export function getRedisSubscriber(): Redis | null {
  if (!isRedisEnabled()) return null;
  return (subscriber ??= make("sub"));
}

/** Close both connections (used on shutdown). */
export async function closeRedis() {
  const open = [main, subscriber].filter(Boolean) as Redis[];
  main = subscriber = null;
  await Promise.all(open.map((c) => c.quit().catch(() => c.disconnect())));
}

/** Tests only: plug in a fake Redis (ioredis-mock) so the Redis code paths can be tested without a real server. */
export function setRedisForTests(fakeMain: Redis | null, fakeSub: Redis | null) {
  main = fakeMain;
  subscriber = fakeSub;
}