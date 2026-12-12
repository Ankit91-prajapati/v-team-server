import { Doc } from "../models/Doc";
import { Meeting } from "../models/Meeting";
import { Project } from "../models/Project";
import { Task } from "../models/Task";
import { asyncHandler, escapeRegex } from "../utils/helpers";
import { scope } from "../utils/scope";
import { docView, searchView } from "../views";

// GET /search?q=text  ->  [{ id, title, type, updated }]
// Plain keyword search across docs, projects, tasks and meetings.
export const search = asyncHandler(async (req, res) => {
  const s = scope(req);
  const q = String(req.query.q ?? "").trim().slice(0, 100);

  if (!q) {
    const recent = await Doc.find(s).sort({ updatedAt: -1 }).limit(20); // empty search = recent docs
    return res.json(recent.map(docView));
  }

  const regex = new RegExp(escapeRegex(q), "i");
  const [docs, projects, tasks, meetings] = await Promise.all([
    Doc.find({ ...s, $or: [{ title: regex }, { content: regex }, { tags: regex }] }).limit(15),
    Project.find({ ...s, $or: [{ name: regex }, { description: regex }] }).limit(10),
    Task.find({ ...s, $or: [{ title: regex }, { description: regex }] }).limit(10),
    Meeting.find({ ...s, $or: [{ title: regex }, { notes: regex }] }).limit(10),
  ]);

  const hits = [
    ...docs.map((d) => ({ type: d.type, title: d.title, item: d })),
    ...projects.map((p) => ({ type: "Project", title: p.name, item: p })),
    ...tasks.map((t) => ({ type: "Task", title: t.title, item: t })),
    ...meetings.map((m) => ({ type: "Meeting", title: m.title, item: m })),
  ];
  hits.sort((a, b) => +b.item.updatedAt - +a.item.updatedAt); // newest first
  res.json(hits.slice(0, 30).map((h) => searchView(h.type, h.title, h.item)));
});
