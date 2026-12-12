// Pushes workspace events ("ticket completed", "project completed") to the Slack / Teams / webhook
// connections of the teams involved. It never throws: a broken webhook must not break the request.
import { Connection } from "../models/Connection";
import { BRAND } from "../config/brand";
import { decrypt } from "../utils/crypto";
import { safeFetch } from "./http";
import { teamsCard } from "./providers";

type Event = { type: "ticket.completed" | "project.completed"; text: string; group?: unknown; projectId?: unknown; data?: Record<string, unknown> };

async function deliver(connection, event: Event) {
  const target = decrypt(connection.secret);
  const json = { "content-type": "application/json" };
  let body: unknown;
  const headers: Record<string, string> = { ...json };

  if (connection.provider === "slack") body = { text: event.text };
  else if (connection.provider === "teams") body = teamsCard(event.text);
  else {
    headers[`x-${BRAND.slug}-event`] = event.type;
    body = { event: event.type, text: event.text, ...event.data, at: new Date().toISOString() };
  }
  const res = await safeFetch(target, { method: "POST", headers, body: JSON.stringify(body) });
  if (res.status >= 400) throw new Error(`${connection.provider} answered ${res.status}`);
}

export async function emitEvent(event: Event) {
  try {
    const connections = await Connection.find({ ...(event.group ? { group: event.group } : {}), provider: { $in: ["slack", "teams", "webhook"] }, notifyEvents: true, status: "connected" }).select("+secret");
    const project = event.projectId ? String(event.projectId) : "";
    const matching = connections.filter((c) => c.projects.length === 0 || (project && c.projects.some((p) => String(p) === project)));
    const results = await Promise.allSettled(matching.map((c) => deliver(c, event)));
    results.forEach((r, i) => r.status === "rejected" && console.error(`event to "${matching[i].name}" failed:`, r.reason?.message));
  } catch (err) {
    console.error("emitEvent failed:", err.message);
  }
}
