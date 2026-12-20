import { WebSocket, WebSocketServer } from "ws";
import { userFromToken } from "../middleware/auth";
import { Channel } from "../models/Channel";
import { Message } from "../models/Message";
import { messageView } from "../views";

// Real-time chat + notifications.   Connect with: ws://host:5000/ws?token=<JWT>
//   client -> server: { type: "chat", message: { text, channel? } }
//   server -> client: { type: "chat", message } or { type: "notification", notification }

// userId -> that user's open sockets (one person can have several tabs open)
const clients = new Map();

const send = (ws, payload) => {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
};

export function pushToUser(userId, payload) {
  clients.get(userId)?.forEach((ws) => send(ws, payload));
}

// Chat is shared only inside one group: a message never reaches another group's sockets.
export function broadcast(payload, exceptUserId, groupId) {
  for (const [userId, sockets] of clients) {
    if (userId === exceptUserId) continue;
    sockets.forEach((ws) => String(ws.groupId) === String(groupId) && send(ws, payload));
  }
}

export function attachWebSocket(server) {
  const wss = new WebSocketServer({ noServer: true });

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
  if (!clients.has(userId)) clients.set(userId, new Set());
  clients.get(userId).add(ws);

  ws.groupId = user.group ? String(user.group) : "";
  ws.isAlive = true;
  ws.on("pong", () => (ws.isAlive = true));
  ws.on("error", () => ws.terminate());

  ws.on("message", async (raw) => {
    try {
      const data = JSON.parse(raw.toString());
      const text = String(data.message?.text ?? "").trim();
      if (data.type !== "chat" || !text) return;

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
