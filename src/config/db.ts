import mongoose from "mongoose";
import { env } from "./env";

// Safe to call many times: on Vercel (serverless) a warm instance reuses the open connection.
export async function connectDb() {
  if (mongoose.connection.readyState === 1) return;
  mongoose.set("strictQuery", true);
  // maxPoolSize = how many database connections this server keeps open and re-uses (a "pool").
  // Too small = requests wait in line. Too big = Atlas runs out of connections (free M0 allows ~500 total).
  // Rule of thumb: pool size x number of servers must stay below your Atlas connection limit.
  await mongoose.connect(env.MONGODB_URI, {
    maxPoolSize: env.MONGO_MAX_POOL,
    minPoolSize: 1,
    serverSelectionTimeoutMS: 8000,
    socketTimeoutMS: 45_000, // do not hang forever on a dead connection
  });
  console.log("MongoDB connected");
}

// Used on shutdown: close the pool politely.
export async function disconnectDb() {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
}