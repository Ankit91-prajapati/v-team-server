import rateLimit from "express-rate-limit";

// Allow at most `max` requests per IP every `minutes` minutes.
export const limiter = (max: number, minutes: number) =>
  rateLimit({
    windowMs: minutes * 60_000,
    limit: max,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: "Too many requests, try again later" },
  });
