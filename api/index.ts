// Vercel serverless entry: every /api/* request lands here (see vercel.json).
// The Express app and the MongoDB connection are created once per warm instance and reused.
import { createApp } from "../src/app";
import { connectDb } from "../src/config/db";
import { ensureDefaults } from "../src/services/bootstrap";
import type { Request, Response } from "express";

const app = createApp();
let ready: Promise<void> | null = null;

export default async function handler(req:Request, res:Response) {
  try {
    ready ??= (async () => {
      await connectDb();
      await ensureDefaults({ light: true }); // creates the system admin, migrates old data, makes #general per group
    })();
    await ready;
  } catch (err) {
    ready = null; // try again on the next request
    console.error("Startup failed:", err);
    res.statusCode = 503;
    res.setHeader("content-type", "application/json");
    return res.end(JSON.stringify({ message: "Service is starting. Please retry in a moment." }));
  }
  return app(req, res);
}
