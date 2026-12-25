import {rateLimit} from "express-rate-limit";
import RedisStore from "rate-limit-redis";
import { getRedis } from "../services/redis";

// Allow at most `max` requests per IP every `minutes` minutes.
//
// Where do we count?
//  - No Redis: in this server's memory. (Fine for ONE server.)
//  - With Redis: in Redis, so 3 servers behind a load balancer share ONE count.
//    Without that, a person could make 3x more requests by being sent to different servers.
let counter = 0; // gives each limiter its own key prefix in Redis

export const limiter = (max: number, minutes: number) => {
  const redis = getRedis();
  const prefix = `rl:${counter++}:`;
  return rateLimit({
    windowMs: minutes * 60_000,
    limit: max,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: "Too many requests, try again later" },
    // If Redis breaks, let people in ("fail open") instead of locking everybody out.
    passOnStoreError: true,
    ...(redis
      ? {
          store: new RedisStore({
            prefix,
            sendCommand: (...args: string[]) => (redis as any).call(...args),
          }),
        }
      : {}),
  });
};