// Where the "meaning fingerprints" live. Two choices, SAME collection and SAME document shape:
//   VECTOR_STORE=mongo  any MongoDB (even local). Compares in Node. Fine for small and medium data.
//   VECTOR_STORE=atlas  MongoDB Atlas Vector Search (LangChain's official store). Built for big data.
// Because the shape is identical, moving from "mongo" to "atlas" later needs NO data migration:
// change the env value, then run `npm run reindex` once (it also creates the Atlas index).
import { VectorStore } from "@langchain/core/vectorstores";
import { Document } from "@langchain/core/documents";
import type { EmbeddingsInterface } from "@langchain/core/embeddings";
import { MongoDBAtlasVectorSearch } from "@langchain/mongodb";
import mongoose from "mongoose";
import { env } from "../config/env";
import { getEmbeddings } from "./models";

export const COLLECTION = "knowledge_chunks";
// One stored chunk looks like:  { text, embedding: [...768 numbers], group, doc, docTitle, position }
const TEXT_KEY = "text";
const EMBEDDING_KEY = "embedding";

export function knowledgeCollection() {
  const db = mongoose.connection.db;
  if (!db) throw new Error("MongoDB is not connected yet.");
  return db.collection(COLLECTION);
}

const dot = (a: number[], b: number[]) => {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
};

// A small LangChain VectorStore for plain MongoDB. Score = (1 + cosine) / 2, the same 0..1 scale Atlas uses.
export class MongoCosineStore extends VectorStore {
  declare FilterType: Record<string, any>;
  private collection: ReturnType<typeof knowledgeCollection>;
  private maxScan: number;

  constructor(embeddings: EmbeddingsInterface, collection: ReturnType<typeof knowledgeCollection>, maxScan = 20_000) {
    super(embeddings, {});
    this.collection = collection;
    this.maxScan = maxScan;
  }
  _vectorstoreType() {
    return "mongo_cosine";
  }
  async addVectors(vectors: number[][], documents: Document[]) {
    if (!documents.length) return;
    await this.collection.insertMany(documents.map((d, i) => ({ [TEXT_KEY]: d.pageContent, [EMBEDDING_KEY]: vectors[i], ...d.metadata })));
  }
  async addDocuments(documents: Document[]) {
    await this.addVectors(await this.embeddings.embedDocuments(documents.map((d) => d.pageContent)), documents);
  }
  async similaritySearchVectorWithScore(query: number[], k: number, filter?: Record<string, any>): Promise<[Document, number][]> {
    const cursor = this.collection.find({ ...(filter ?? {}), [EMBEDDING_KEY]: { $type: "array" } }).limit(this.maxScan);
    const top: { score: number; doc: any }[] = []; // only the best k are kept in memory
    for await (const doc of cursor) {
      const score = (1 + dot(query, doc[EMBEDDING_KEY])) / 2;
      if (top.length < k || score > top[top.length - 1].score) {
        top.push({ score, doc });
        top.sort((a, b) => b.score - a.score);
        if (top.length > k) top.pop();
      }
    }
    return top.map(({ score, doc }) => {
      const { [TEXT_KEY]: text, [EMBEDDING_KEY]: _embedding, _id, ...metadata } = doc;
      return [new Document({ pageContent: text, metadata: { ...metadata, id: String(_id) } }), score];
    });
  }
}

export function getVectorStore(): VectorStore {
  const collection = knowledgeCollection();
  if (env.VECTOR_STORE === "atlas") {
    return new MongoDBAtlasVectorSearch(getEmbeddings(), {
      collection: collection as any, // same driver, slightly different type versions
      indexName: env.ATLAS_VECTOR_INDEX,
      textKey: TEXT_KEY,
      embeddingKey: EMBEDDING_KEY,
    });
  }
  return new MongoCosineStore(getEmbeddings(), collection);
}

// Indexes that make lookups fast. Safe to call many times.
let ready = false;
export async function ensureIndexes() {
  if (ready) return;
  const c = knowledgeCollection();
  await Promise.all([
    c.createIndex({ group: 1, doc: 1 }),
    c.createIndex({ text: "text", docTitle: "text" }), // keyword search: the backup when embeddings are not available
  ]);
  ready = true;
}

// Atlas only: creates the vector index (takes a minute to become ready). Returns what happened.
export async function ensureAtlasIndex() {
  if (env.VECTOR_STORE !== "atlas") return "skipped (VECTOR_STORE is not atlas)";
  const c = knowledgeCollection();
  const existing = await c.listSearchIndexes(env.ATLAS_VECTOR_INDEX).toArray();
  if (existing.length) return "already exists";
  await c.createSearchIndex({
    name: env.ATLAS_VECTOR_INDEX,
    type: "vectorSearch",
    definition: {
      fields: [
        { type: "vector", path: EMBEDDING_KEY, numDimensions: env.EMBED_DIMENSIONS, similarity: "cosine" },
        { type: "filter", path: "group" }, // REQUIRED: this is how each group stays separate
        { type: "filter", path: "doc" },
      ],
    },
  });
  return "created (wait about a minute until it is ready in Atlas)";
}