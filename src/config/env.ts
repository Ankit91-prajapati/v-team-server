import "dotenv/config";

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
  SMTP_HOST: get("SMTP_HOST"),
  SMTP_PORT: Number(get("SMTP_PORT", "587")),
  SMTP_USER: get("SMTP_USER"),
  SMTP_PASS: get("SMTP_PASS"),
  MAIL_FROM: get("MAIL_FROM", "V-Team <no-reply@example.com>"),
  ENCRYPTION_KEY: get("ENCRYPTION_KEY"), // encrypts integration tokens (falls back to JWT_SECRET)
  ALLOW_PRIVATE_INTEGRATION_HOSTS: get("ALLOW_PRIVATE_INTEGRATION_HOSTS", "false").toLowerCase() === "true",
};
