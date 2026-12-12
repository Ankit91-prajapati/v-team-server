import mongoose from "mongoose";
import { env } from "./env";

// Safe to call many times: on Vercel (serverless) a warm instance reuses the open connection.
export async function connectDb() {
  if (mongoose.connection.readyState === 1) return;
  mongoose.set("strictQuery", true);
  await mongoose.connect(env.MONGODB_URI, { maxPoolSize: 5, serverSelectionTimeoutMS: 8000 });
  console.log("MongoDB connected");
}
