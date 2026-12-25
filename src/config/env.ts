import "dotenv/config";
import { randomUUID } from "node:crypto";

// Reads a value from the .env file (or uses the fallback).
const get = (key, fallback = "") => process.env[key] || fallback;

if (get("JWT_SECRET").length < 16) {
  console.error("JWT_SECRET is missing or too short (min 16 characters). Set it in .env");
  process.exit(1);
}

export const env = {
  isProd: get("NODE_ENV") === "production",
  PORT: Number(get("PORT", "5000")),
  MONGODB_URI: get("MONGODB_URI", "mongodb://127.0.0.1:27017/veloryn"),
  JWT_SECRET: get("JWT_SECRET"),
  JWT_EXPIRES_IN: get("JWT_EXPIRES_IN", "7d"),
  CLIENT_URLS: get("CLIENT_URL", "http://localhost:3000").split(",").map((url) => url.trim()),
  APP_TIMEZONE: get("APP_TIMEZONE", "UTC"),
  ALLOW_REGISTRATION: get("ALLOW_REGISTRATION", "true").toLowerCase() !== "false",
  ADMIN_NAME: get("ADMIN_NAME", "Admin"),
  ADMIN_EMAIL: get("ADMIN_EMAIL", "admin@veloryn.local"),
  ADMIN_PASSWORD: get("ADMIN_PASSWORD"),
  GEMINI_API_KEY: get("GEMINI_API_KEY"),
  GEMINI_MODEL: get("GEMINI_MODEL", "gemini-3.8-flash"),
  GEMINI_FALLBACK_MODEL: get("GEMINI_FALLBACK_MODEL", "gemini-3.6-flash"), // used if the main model is busy or retired
  // Email (for password-reset codes). Leave SMTP_HOST empty in development: the code is printed in the server console instead.
  SMTP_HOST: get("SMTP_HOST"),
  SMTP_PORT: Number(get("SMTP_PORT", "587")),
  SMTP_USER: get("SMTP_USER"),
  SMTP_PASS: get("SMTP_PASS"),
  MAIL_FROM: get("MAIL_FROM", "V-Team <no-reply@example.com>"),
  // ---- AI: RAG (search your documents) + agent. Same GEMINI_API_KEY as the Copilot. ----
  GEMINI_EMBED_MODEL: get("GEMINI_EMBED_MODEL", "gemini-embedding-001"),
  EMBED_DIMENSIONS: Number(get("EMBED_DIMENSIONS", "768")), // must match the Atlas vector index if you use Atlas
  VECTOR_STORE: get("VECTOR_STORE", "mongo") === "atlas" ? "atlas" : "mongo", // "mongo" = any MongoDB, "atlas" = MongoDB Atlas Vector Search (scales)
  ATLAS_VECTOR_INDEX: get("ATLAS_VECTOR_INDEX", "knowledge_vector_index"),
  RAG_TOP_K: Number(get("RAG_TOP_K", "5")), // how many pages to hand to the AI
  RAG_MIN_SCORE: Number(get("RAG_MIN_SCORE", "0.70")), // 0..1, higher = stricter about "related". Tune with: npm run rag:eval
  COPILOT_MODE: get("COPILOT_MODE", "agent") === "rag" ? "rag" : "agent", // "agent" = AI picks tools, "rag" = simple one-shot answer
  AGENT_MAX_STEPS: Number(get("AGENT_MAX_STEPS", "6")), // most model calls in one answer (cost + loop safety)
  ENCRYPTION_KEY: get("ENCRYPTION_KEY"), // encrypts integration tokens (falls back to JWT_SECRET)
  // ---- Scale: everything below is optional. Without them the app still runs fine on ONE server. ----
  // Redis shares rate limits, cache and live-chat events between many API servers. Example: redis://localhost:6379
  REDIS_URL: get("REDIS_URL"),
  // How many MongoDB connections ONE server keeps open. Serverless (Vercel) = small, a long-running server = bigger.
  MONGO_MAX_POOL: Number(get("MONGO_MAX_POOL", process.env.VERCEL ? "5" : "20")),
  // A name for this running copy of the server (used so a server ignores its own Redis messages).
  INSTANCE_ID: get("INSTANCE_ID", randomUUID()),
  // On shutdown, wait this long for running requests to finish, then force-quit.
  SHUTDOWN_TIMEOUT_MS: Number(get("SHUTDOWN_TIMEOUT_MS", "10000")),
  // Optional CDN address that serves the website's static files (used by the CLIENT; listed here for one-place docs).
  CDN_URL: get("CDN_URL"),
  ALLOW_PRIVATE_INTEGRATION_HOSTS: get("ALLOW_PRIVATE_INTEGRATION_HOSTS", "false").toLowerCase() === "true",
};