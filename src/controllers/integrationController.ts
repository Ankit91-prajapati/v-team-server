import { Connection } from "../models/Connection";
import { Group } from "../models/Group";
import { Project } from "../models/Project";
import { Task } from "../models/Task";
import { audit } from "../services/audit";
import { safeFetch } from "../services/http";
import { findProvider, githubApi, githubHeaders, PROVIDERS, providerView, Provider } from "../services/providers";
import { syncProjects } from "../services/progress";
import { decrypt, encrypt, hint } from "../utils/crypto";
import { ApiError, asyncHandler, found } from "../utils/helpers";
import { groupForCreate, scope, scopeOne } from "../utils/scope";
import { connectionView } from "../views";

const populate = [{ path: "projects", select: "name" }, { path: "group", select: "name" }];

// GET /integrations/providers - what the "Add connection" form can offer (and which fields each needs)
export const providers = asyncHandler(async (_req, res) => {
  res.json(PROVIDERS.map(providerView));
});

// GET /integrations - this group's connections (system admin: all groups). Secrets are never included.
export const list = asyncHandler(async (req, res) => {
  const rows = await Connection.find(scope(req)).sort({ team: 1, createdAt: 1 }).populate(populate);
  res.json(rows.map(connectionView));
});

// Splits the submitted form values into public settings and the one secret, and checks required fields.
function splitValues(provider: Provider, values: Record<string, unknown> = {}, existing?: { config: Record<string, string>; secret?: string }) {
  const config: Record<string, string> = { ...(existing?.config ?? {}) };
  let secret = existing?.secret ?? "";
  for (const field of provider.fields) {
    const raw = values[field.key];
    if (raw === undefined) continue;
    const value = String(raw).trim().slice(0, 500);
    if (field.secret) {
      if (value) secret = value; // empty = keep the saved secret
    } else config[field.key] = value;
  }
  for (const field of provider.fields) {
    const have = field.secret ? secret : config[field.key];
    if (field.required && !have) throw new ApiError(400, `${field.label} is required`);
  }
  return { config, secret };
}

// Only projects of the connection's own group can be linked.
async function validProjectIds(ids: unknown, group: unknown) {
  if (!Array.isArray(ids) || !ids.length) return [];
  const rows = await Project.find({ _id: { $in: ids.map(String) }, group }).select("_id");
  return rows.map((p) => p._id);
}

// Runs the provider's own check and returns { status, statusMessage, account }.
async function check(provider: Provider, config, secret) {
  try {
    const result = (await provider.verify?.(config, secret)) ?? {};
    return { status: "connected", statusMessage: "", account: result.account ?? "", lastCheckedAt: new Date() };
  } catch (err) {
    if (err instanceof ApiError) return { status: "error", statusMessage: err.message, account: "", lastCheckedAt: new Date() };
    throw err;
  }
}

// POST /integrations - connect a new account. The credentials are verified BEFORE anything is saved.
export const create = asyncHandler(async (req, res) => {
  const provider = findProvider(String(req.body.provider));
  if (!provider || provider.comingSoon) throw new ApiError(400, "Unknown or unavailable provider");
  const name = String(req.body.name ?? "").trim() || provider.name;

  const { config, secret } = splitValues(provider, req.body.values);
  const outcome = await check(provider, config, secret);
  if (outcome.status === "error") throw new ApiError(400, outcome.statusMessage);

  const groupId = await groupForCreate(req);
  const group = found(await Group.findById(groupId), "Group");
  const connection = await Connection.create({
    group: groupId,
    provider: provider.key,
    name,
    team: group.name,
    config,
    secret: encrypt(secret),
    secretHint: hint(secret),
    projects: await validProjectIds(req.body.projects, groupId),
    notifyEvents: req.body.notifyEvents !== false,
    ...outcome,
    createdBy: req.user._id,
  });
  audit(req, "Connected integration", `${provider.name} - ${name}`, "Success", groupId);
  await connection.populate(populate);
  res.status(201).json(connectionView(connection));
});

// PATCH /integrations/:id - rename, relink projects, change settings or replace the token
export const update = asyncHandler(async (req, res) => {
  const connection = found(await Connection.findOne({ _id: req.params.id, ...scopeOne(req) }).select("+secret"), "Connection");
  const provider = found(findProvider(connection.provider), "Provider");

  if (req.body.name !== undefined) connection.name = String(req.body.name).trim() || connection.name;
  if (req.body.notifyEvents !== undefined) connection.notifyEvents = req.body.notifyEvents === true;
  if (req.body.projects !== undefined) connection.projects = await validProjectIds(req.body.projects, connection.group);

  if (req.body.values) {
    const { config, secret } = splitValues(provider, req.body.values, { config: connection.config, secret: connection.secret ? decrypt(connection.secret) : "" });
    const outcome = await check(provider, config, secret);
    if (outcome.status === "error") throw new ApiError(400, outcome.statusMessage);
    connection.config = config;
    connection.markModified("config");
    connection.secret = encrypt(secret);
    connection.secretHint = hint(secret);
    Object.assign(connection, outcome);
  }
  await connection.save();
  audit(req, "Updated integration", connection.name, "Success", connection.group);
  await connection.populate(populate);
  res.json(connectionView(connection));
});

// POST /integrations/:id/test - re-check the credentials (tokens expire, repos get renamed...)
export const test = asyncHandler(async (req, res) => {
  const connection = found(await Connection.findOne({ _id: req.params.id, ...scopeOne(req) }).select("+secret"), "Connection");
  const provider = found(findProvider(connection.provider), "Provider");
  Object.assign(connection, await check(provider, connection.config, decrypt(connection.secret)));
  await connection.save();
  await connection.populate(populate);
  res.json(connectionView(connection));
});

export const remove = asyncHandler(async (req, res) => {
  const connection = found(await Connection.findOneAndDelete({ _id: req.params.id, ...scopeOne(req) }), "Connection");
  audit(req, "Disconnected integration", connection.name, "Success", connection.group);
  res.status(204).end();
});

// POST /integrations/:id/sync  { includeClosed?: boolean }
// GitHub: imports open issues as tickets in the linked project. When an imported issue is closed on GitHub the ticket
// becomes "done", so the project percentage follows the repository. Closed issues from before the first sync are
// skipped unless includeClosed is true (otherwise a repo with 300 old issues would start at 99%).
export const sync = asyncHandler(async (req, res) => {
  const connection = found(await Connection.findOne({ _id: req.params.id, ...scopeOne(req) }).select("+secret"), "Connection");
  if (connection.provider !== "github") throw new ApiError(400, "Issue sync is available for GitHub connections");
  const projectId = connection.projects[0];
  if (!projectId) throw new ApiError(400, "Link this connection to a project first (Edit -> Projects)");

  const { owner, repo } = connection.config;
  const api = githubApi(connection.config);
  const headers = githubHeaders(decrypt(connection.secret));

  const issues: any[] = [];
  for (let page = 1; page <= 3; page++) {
    const r = await safeFetch(`${api}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues?state=all&per_page=100&sort=updated&direction=desc&page=${page}`, { headers });
    if (r.status === 401 || r.status === 403) throw new ApiError(400, "GitHub rejected the token. Edit the connection and paste a new one.");
    if (!r.ok) throw new ApiError(502, `GitHub answered ${r.status}`);
    const batch = (await r.json()).filter((i) => !i.pull_request); // the issues API also returns pull requests
    issues.push(...batch);
    if (batch.length < 100) break;
  }

  const keyOf = (i) => `${owner}/${repo}#${i.number}`;
  const existing = await Task.find({ group: connection.group, "external.provider": "github", "external.key": { $in: issues.map(keyOf) } });
  const byKey = new Map(existing.map((t) => [t.external.key, t]));
  const includeClosed = req.body?.includeClosed === true;

  let created = 0;
  let closed = 0;
  const fresh = [];
  for (const issue of issues) {
    const task = byKey.get(keyOf(issue));
    if (!task) {
      if (issue.state === "closed" && !includeClosed) continue;
      fresh.push({
        title: String(issue.title).slice(0, 200),
        description: String(issue.body ?? "").slice(0, 5000),
        group: connection.group,
        project: projectId,
        status: issue.state === "closed" ? "done" : "todo",
        completedAt: issue.state === "closed" ? new Date(issue.closed_at ?? Date.now()) : null,
        createdBy: req.user._id,
        external: { provider: "github", key: keyOf(issue), url: issue.html_url },
      });
    } else if (issue.state === "closed" && task.status !== "done") {
      task.status = "done";
      task.completedAt = new Date(issue.closed_at ?? Date.now());
      await task.save();
      closed++;
    }
  }
  if (fresh.length) {
    await Task.insertMany(fresh);
    created = fresh.length;
  }

  await syncProjects(projectId); // recalculates the project percentage
  connection.lastSyncAt = new Date();
  await connection.save();
  audit(req, "Synced GitHub issues", `${owner}/${repo}: +${created}, ${closed} closed`, "Success", connection.group);
  res.json({ created, closed, total: issues.length });
});
