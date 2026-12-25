import { checkOwner } from "../middleware/auth";
import { Doc } from "../models/Doc";
import { audit } from "../services/audit";
import { indexDoc, reindexAll, removeDocFromIndex } from "../ai/knowledge";
import { asyncHandler, found, pick } from "../utils/helpers";
import { groupForCreate, scope, scopeOne } from "../utils/scope";
import { docView } from "../views";

const FIELDS = ["title", "type", "content", "tags"];

// Updates the search library after a document changes. If it fails, the document is still saved: we only log it.
async function keepLibraryFresh(job: () => Promise<unknown>) {
  try {
    await job();
  } catch (err: any) {
    console.error("RAG index update failed:", err.message);
  }
}

// POST /docs/reindex -> rebuild the search library for every document this person can see.
export const reindex = asyncHandler(async (req, res) => {
  res.json(await reindexAll(req.user));
});

// GET /docs?type=Docs
export const list = asyncHandler(async (req, res) => {
  const filter = { ...scope(req), ...(req.query.type ? { type: String(req.query.type) } : {}) };
  const docs = await Doc.find(filter).sort({ updatedAt: -1 }).limit(200);
  res.json(docs.map(docView));
});

export const show = asyncHandler(async (req, res) => {
  res.json(docView(found(await Doc.findOne({ _id: req.params.id, ...scopeOne(req) }), "Document")));
});

export const create = asyncHandler(async (req, res) => {
  const doc = await Doc.create({ ...pick(req.body, FIELDS), group: await groupForCreate(req), author: req.user._id });
  await keepLibraryFresh(() => indexDoc(doc));
  audit(req, "Created document", doc.title);
  res.status(201).json(docView(doc));
});

export const update = asyncHandler(async (req, res) => {
  const doc = found(await Doc.findOne({ _id: req.params.id, ...scopeOne(req) }), "Document");
  checkOwner(req.user, doc.author);
  Object.assign(doc, pick(req.body, FIELDS));
  await doc.save();
  await keepLibraryFresh(() => indexDoc(doc));
  audit(req, "Updated document", doc.title);
  res.json(docView(doc));
});

export const remove = asyncHandler(async (req, res) => {
  const doc = found(await Doc.findOne({ _id: req.params.id, ...scopeOne(req) }), "Document");
  checkOwner(req.user, doc.author);
  await doc.deleteOne();
  await keepLibraryFresh(() => removeDocFromIndex(doc._id));
  audit(req, "Deleted document", doc.title);
  res.status(204).end();
});