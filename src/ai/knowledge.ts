// RAG, the library part: put documents on the shelves (index) and find the right pages for a question (search).
//
//   save a doc -> cut into chunks -> embed (numbers) -> store          (indexDoc)
//   a question -> embed -> nearest chunks, ONLY from the asker's group -> filter by score  (searchKnowledge)
import { Document } from "@langchain/core/documents";
import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import { env } from "../config/env";
import { Doc } from "../models/Doc";
import { isAdmin, scopeOf } from "../utils/scope";
import { aiConfigured } from "./models";
import { ensureIndexes, getVectorStore, knowledgeCollection } from "./vectorStore";

export type Source = { docId: string; title: string; text: string; score: number };

// ---------- 1. Cutting ----------
// Splits on headings, paragraphs, lines, then words: it only cuts mid-sentence as a last resort.
const splitter = RecursiveCharacterTextSplitter.fromLanguage("markdown", { chunkSize: 1000, chunkOverlap: 150 });

// ---------- 2. Indexing ----------
export async function indexDoc(doc: any) {
  await ensureIndexes();
  const collection = knowledgeCollection();
  const docId = String(doc._id);
  await collection.deleteMany({ doc: docId }); // remove the old pieces first (the doc may have changed)

  const body = (doc.content || "").trim();
  const pieces = body ? await splitter.splitText(body) : [];
  // Every chunk begins with its document's title, so it never loses track of where it came from.
  const texts = (pieces.length ? pieces : [""]).map((t) => (t ? `${doc.title}\n\n${t}` : doc.title));
  const metadata = (position: number) => ({ group: String(doc.group), doc: docId, docTitle: doc.title, position });
  const documents = texts.map((text, i) => new Document({ pageContent: text, metadata: metadata(i) }));

  if (aiConfigured()) {
    try {
      await getVectorStore().addDocuments(documents);
      return documents.length;
    } catch (err: any) {
      console.error("RAG: embedding failed, saving text only (keyword search still works):", err.message);
    }
  }
  await collection.insertMany(documents.map((d) => ({ text: d.pageContent, ...d.metadata }))); // no numbers, but keywords still work
  return documents.length;
}

export async function removeDocFromIndex(docId: unknown) {
  await knowledgeCollection().deleteMany({ doc: String(docId) });
}

// Rebuilds the library for every document the person may see (after turning RAG on, or to repair it).
export async function reindexAll(user?) {
  const docs = await Doc.find(user ? scopeOf(user) : {});
  let chunks = 0;
  for (const doc of docs) chunks += await indexDoc(doc);
  return { documents: docs.length, chunks };
}

// ---------- 3. Searching ----------
// SECURITY: this is the ONE place that decides whose pages may be searched. Everyone except the system admin
// is limited to their own group, and the filter is applied INSIDE the database search (a "pre-filter"),
// so another group's pages are never even looked at.
export function tenantFilter(user): Record<string, any> | null {
  if (isAdmin(user)) return {};
  return user?.group ? { group: { $eq: String(user.group) } } : null; // no group -> may search nothing
}

export async function searchKnowledge(user, question: string, limit = env.RAG_TOP_K): Promise<Source[]> {
  const filter = tenantFilter(user);
  const q = question.trim();
  if (!filter || !q) return [];

  if (aiConfigured()) {
    try {
      const hits = await getVectorStore().similaritySearchWithScore(q, limit * 3, Object.keys(filter).length ? filter : undefined);
      const ranked = hits
        .map(([d, score]) => ({ docId: String(d.metadata.doc), title: String(d.metadata.docTitle ?? ""), text: d.pageContent, score }))
        .filter((h) => h.score >= env.RAG_MIN_SCORE) // drop pages that are not really related
        .sort((a, b) => b.score - a.score);
      if (ranked.length) return diverse(ranked, limit);
    } catch (err: any) {
      console.error("RAG: meaning search failed, trying keywords:", err.message);
    }
  }

  // Backup: plain keyword search (works without any key).
  try {
    const hits = await knowledgeCollection()
      .find({ ...filter, $text: { $search: q } }, { projection: { score: { $meta: "textScore" }, embedding: 0 } })
      .sort({ score: { $meta: "textScore" } })
      .limit(limit)
      .toArray();
    return hits.map((h: any) => ({ docId: String(h.doc), title: h.docTitle ?? "", text: h.text, score: h.score }));
  } catch {
    return [];
  }
}

// At most 2 chunks per document, so one long document cannot fill every slot.
function diverse(ranked: Source[], limit: number) {
  const perDoc = new Map<string, number>();
  const out: Source[] = [];
  for (const r of ranked) {
    const n = perDoc.get(r.docId) ?? 0;
    if (n >= 2) continue;
    perDoc.set(r.docId, n + 1);
    out.push(r);
    if (out.length === limit) break;
  }
  return out;
}