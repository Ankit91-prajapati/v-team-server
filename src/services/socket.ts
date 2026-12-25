import { WebSocket, WebSocketServer } from "ws";
import { env } from "../config/env";
import { getRedis, getRedisSubscriber } from "./redis";
import { userFromToken } from "../middleware/auth";
import { Channel } from "../models/Channel";
import { Message } from "../models/Message";
import { messageView } from "../views";

// Real-time chat + notifications.   Connect with: ws://host:5000/ws?token=<JWT>
//   client -> server: { type: "chat", message: { text, channel? } }
//   server -> client: { type: "chat", message } or { type: "notification", notification }

// ---- Limits so ONE client can never flood or hog the server ----
const MAX_MESSAGE_CHARS = 4000; // longest chat text
const MAX_PAYLOAD_BYTES = 16 * 1024; // biggest raw frame the server will even read
const MAX_MSGS_PER_WINDOW = 20; // at most 20 messages ...
const WINDOW_MS = 10_000; // ... every 10 seconds, per socket
const MAX_SOCKETS_PER_USER = 5; // 5 open tabs/devices per person

/** Tiny "sliding window" counter. Returns a function: call it per message, it says true = allowed. */
export function makeRateGate(max = MAX_MSGS_PER_WINDOW, windowMs = WINDOW_MS, now: () => number = Date.now) {
  let hits: number[] = [];
  return () => {
    const t = now();
    hits = hits.filter((h) => t - h < windowMs);
    if (hits.length >= max) return false;
    hits.push(t);
    return true;
  };
}

// userId -> that user's open sockets (one person can have several tabs open).
// NOTE: this map only knows sockets connected to THIS server. Other servers are reached through Redis (below).
const clients = new Map();

const send = (ws, payload) => {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
};

// ---------- Step 1: deliver to sockets on THIS server (this is the old behaviour) ----------
export function deliverToUser(userId, payload) {
  clients.get(String(userId))?.forEach((ws) => send(ws, payload));
}

export function deliverToGroup(payload, exceptUserId, groupId) {
  for (const [userId, sockets] of clients) {
    if (userId === exceptUserId) continue;
    sockets.forEach((ws) => String(ws.groupId) === String(groupId) && send(ws, payload));
  }
}

// ---------- Step 2: tell the OTHER servers through Redis pub/sub ----------
// Why? With 3 API servers, Ana may be connected to server A and Ben to server B.
// When Ana sends a chat, server A must tell server B so Ben sees it. Redis is the "radio" they all listen to.
const CHANNEL = "veloryn:events";

type Envelope = { from: string; kind: "user" | "group"; userId?: string; exceptUserId?: string; groupId?: string; payload: unknown };

function publish(envelope: Envelope) {
  const redis = getRedis();
  if (!redis) return; // no Redis = single server = nothing more to do
  redis.publish(CHANNEL, JSON.stringify(envelope)).catch(() => {}); // never break chat because Redis is down
}

/** Handles ONE raw message from Redis. Pure + exported so it can be tested without Redis. */
export function handleRemoteMessage(raw: string, myInstanceId = env.INSTANCE_ID) {
  let msg: Envelope;
  try {
    msg = JSON.parse(raw);
  } catch {
    return false;
  }
  if (!msg || msg.from === myInstanceId) return false; // I published this myself and already delivered it locally
  if (msg.kind === "user" && msg.userId) deliverToUser(msg.userId, msg.payload);
  else if (msg.kind === "group") deliverToGroup(msg.payload, msg.exceptUserId, msg.groupId);
  else return false;
  return true;
}

let listening = false;
export function startFanOut() {
  const sub = getRedisSubscriber();
  if (!sub || listening) return;
  listening = true;
  sub.on("message", (_channel, raw) => handleRemoteMessage(raw));
  // ioredis re-subscribes by itself after a reconnect.
  sub.subscribe(CHANNEL).catch((err) => console.error("[redis] subscribe failed:", err.message));
}

// ---------- Public API (same names as before, so no other file changes) ----------
export function pushToUser(userId, payload) {
  deliverToUser(userId, payload);
  publish({ from: env.INSTANCE_ID, kind: "user", userId: String(userId), payload });
}

// Chat is shared only inside one group: a message never reaches another group's sockets.
export function broadcast(payload, exceptUserId, groupId) {
  deliverToGroup(payload, exceptUserId, groupId);
  publish({ from: env.INSTANCE_ID, kind: "group", exceptUserId: exceptUserId ? String(exceptUserId) : undefined, groupId: String(groupId), payload });
}

/** Tests only: pretend a socket connected to this server. Returns a function that removes it. */
export function addLocalSocket(userId: string, ws: any) {
  if (!clients.has(userId)) clients.set(userId, new Set());
  clients.get(userId).add(ws);
  return () => clients.get(userId)?.delete(ws);
}

let wssRef: WebSocketServer | null = null;

/** Shutdown helper: tell every browser "I am going away" (code 1001) so it reconnects to another server. */
export function closeAllSockets() {
  wssRef?.clients.forEach((ws) => ws.close(1001, "Server restarting"));
}

export function attachWebSocket(server) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD_BYTES });
  wssRef = wss;
  startFanOut();

  // A browser asks to "upgrade" the HTTP connection to a WebSocket: check the token first.
  server.on("upgrade", async (req, socket, head) => {
    socket.on("error", () => {}); // a dropped connection must never crash the server
    try {
      const url = new URL(req.url || "", "http://localhost");
      if (url.pathname !== "/ws") return socket.destroy();
      const user = await userFromToken(url.searchParams.get("token") || "");
      wss.handleUpgrade(req, socket, head, (ws) => onConnect(ws, user));
    } catch {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
    }
  });

  // Every 30s ping everyone and drop sockets that stopped answering (closed laptops, lost wifi...).
  const heartbeat = setInterval(() => {
    wss.clients.forEach((ws: any) => {
      if (ws.isAlive === false) return ws.terminate();
      ws.isAlive = false;
      ws.ping();
    });
  }, 30_000);
  wss.on("close", () => clearInterval(heartbeat));
}

function onConnect(ws, user) {
  const userId = String(user._id);
  // One person may not open hundreds of connections.
  if ((clients.get(userId)?.size ?? 0) >= MAX_SOCKETS_PER_USER) return ws.close(1008, "Too many open connections");
  if (!clients.has(userId)) clients.set(userId, new Set());
  clients.get(userId).add(ws);

  ws.groupId = user.group ? String(user.group) : "";
  ws.isAlive = true;
  ws.on("pong", () => (ws.isAlive = true));
  ws.on("error", () => ws.terminate());

  const allowed = makeRateGate(); // this socket's own message counter

  ws.on("message", async (raw) => {
    if (!allowed()) return send(ws, { type: "error", message: "You are sending messages too fast. Slow down." });
    try {
      const data = JSON.parse(raw.toString());
      const text = String(data.message?.text ?? "").trim();
      if (data.type !== "chat" || !text) return;
      if (text.length > MAX_MESSAGE_CHARS) return send(ws, { type: "error", message: `Message is too long (max ${MAX_MESSAGE_CHARS} characters)` });

      if (!user.group) return send(ws, { type: "error", message: "Join a group to chat" });
      if (user.role === "viewer") return send(ws, { type: "error", message: "Viewers have read-only access" });
      const channel = String(data.message?.channel ?? "general").toLowerCase();
      if (!(await Channel.exists({ group: user.group, name: channel }))) return send(ws, { type: "error", message: "Channel not found" });

      const saved = await Message.create({ group: user.group, channel, user: user._id, authorName: user.name, text });
      broadcast({ type: "chat", message: messageView(saved) }, userId, user.group); // the sender already shows their own message
    } catch {
      send(ws, { type: "error", message: "Invalid message" });
    }
  });

  ws.on("close", () => {
    clients.get(userId)?.delete(ws);
    if (clients.get(userId)?.size === 0) clients.delete(userId);
  });
}