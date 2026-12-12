import cors from "cors";
import express from "express";
import helmet from "helmet";
import morgan from "morgan";
import { env } from "./config/env";
import { errorHandler, notFound } from "./middleware/error";
import { limiter } from "./middleware/rateLimit";
import api from "./routes";

export function createApp() {
  const app = express();
  app.set("trust proxy", 1); // get the real client IP when running behind nginx / a hosting proxy

  app.use(helmet()); // safe security headers
  app.use(cors({ origin: env.CLIENT_URLS, credentials: true, exposedHeaders: ["X-Total-Count"] }));
  app.use(express.json({ limit: "1mb" })); // read JSON request bodies
  app.use(morgan(env.isProd ? "combined" : "dev")); // request logging

  app.use("/api", limiter(1000, 15));
  app.use("/api", api);

  app.use(notFound); // unknown URL -> 404
  app.use(errorHandler); // must be last
  app.get("/", (req, res) => {
  res.status(200).json({
    success: true,
    message: "Server is running 🚀"
  });
});
  return app;
}
