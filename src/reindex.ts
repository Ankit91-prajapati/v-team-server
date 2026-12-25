// Rebuilds the RAG search library for ALL documents. Run:  npm run reindex
// With VECTOR_STORE=atlas it also creates the Atlas vector index.
import mongoose from "mongoose";
import { connectDb } from "./config/db";
import { reindexAll } from "./ai/knowledge";
import { ensureAtlasIndex, ensureIndexes } from "./ai/vectorStore";

(async () => {
  await connectDb();
  await ensureIndexes();
  console.log("Atlas index:", await ensureAtlasIndex());
  console.log("Indexing...", await reindexAll());
  await mongoose.disconnect();
})().catch(async (e) => {
  console.error(e.message || e);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});