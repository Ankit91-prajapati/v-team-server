import { randomUUID } from "node:crypto";
import compression from "compression";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import mongoose from "mongoose";
import morgan from "morgan";
import { env } from "./config/env";
import { errorHandler, notFound } from "./middleware/error";
import { limiter } from "./middleware/rateLimit";
import api from "./routes";

// Log line = normal Apache-style line + the request id, so one request can be followed through nginx and the API logs.
morgan.token("id", (req: any) => req.id);
const LOG_FORMAT = env.isProd
  ? ':remote-addr - :remote-user [:date[clf]] ":method :url HTTP/:http-version" :status :res[content-length] ":referrer" ":user-agent" rid=:id'
  : ":method :url :status :response-time ms rid=:id";

// Set to true when the server is shutting down: /api/ready then answers 503 so the load balancer stops sending new users here.
let draining = false;
export const startDraining = () => {
  draining = true;
};

export function createApp() {
  const app = express();
  app.set("trust proxy", 1); // get the real client IP when running behind nginx / a hosting proxy
  app.disable("x-powered-by");

  // 1) Request id: a short label for every request. The load balancer (nginx) may already have made one; otherwise we make it.
  app.use((req: any, res, next) => {
    const incoming = String(req.headers["x-request-id"] || "");
    req.id = /^[\w-]{8,64}$/.test(incoming) ? incoming : randomUUID();
    res.setHeader("X-Request-Id", req.id);
    next();
  });

  app.use(helmet()); // safe security headers

  // 2) Compression: JSON shrinks ~5-10x, so pages load faster and bandwidth bills drop.
  //    The AI chat streams live text (text/event-stream): compressing would hold the words back, so we skip it.
  app.use(
    compression({
      filter: (req, res) => {
        if (String(res.getHeader("Content-Type") || "").includes("text/event-stream")) return false;
        return compression.filter(req, res);
      },
    }),
  );

  app.use(cors({ origin: env.CLIENT_URLS, credentials: true, exposedHeaders: ["X-Total-Count", "X-Request-Id"] }));

  // 3) API answers are PRIVATE (they depend on who is logged in). Tell every CDN / proxy / browser cache: never store them.
  app.use("/api", (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Vary", "Authorization");
    next();
  });

  // 4) Readiness probe (used by the load balancer / Docker): 200 only when the database is connected.
  //    /api/health (in routes) = "the process is alive".  /api/ready = "it can really serve users". Not rate limited on purpose.
  app.get("/api/ready", (_req, res) => {
    const dbUp = mongoose.connection.readyState === 1;
    const ok = dbUp && !draining;
    res.status(ok ? 200 : 503).json({ ready: ok, db: dbUp ? "up" : "down", draining, instance: env.INSTANCE_ID.slice(0, 8) });
  });

  app.use(express.json({ limit: "1mb" })); // read JSON request bodies
  app.use(morgan(LOG_FORMAT)); // request logging

  app.use("/api", limiter(1000, 15));
  app.use("/api", api);

  app.use(notFound); // unknown URL -> 404
  app.use(errorHandler); // must be last
  return app;
}