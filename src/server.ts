import http from "http";
import { createApp, startDraining } from "./app";
import { connectDb, disconnectDb } from "./config/db";
import { env } from "./config/env";
import { ensureDefaults } from "./services/bootstrap";
import { closeRedis } from "./services/redis";
import { attachWebSocket, closeAllSockets } from "./services/socket";

// This file is for a long-running server (Docker, a VM). Vercel uses api/index.ts instead,
// so the shutdown code below never runs there.

async function main() {
  await connectDb();
  await ensureDefaults();

  const server = http.createServer(createApp());
  // A load balancer (nginx, AWS ALB) closes idle connections after ~60 s.
  // Node must keep them open LONGER, or it may close a connection at the same moment the balancer sends a request -> random 502 errors.
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000; // must be bigger than keepAliveTimeout
  attachWebSocket(server);

  server.listen(env.PORT, () => {
    console.log(`API    http://localhost:${env.PORT}/api   (instance ${env.INSTANCE_ID.slice(0, 8)}, db pool ${env.MONGO_MAX_POOL})`);
    console.log(`Socket ws://localhost:${env.PORT}/ws?token=<JWT>`);
  });

  // ---- Graceful shutdown ----
  // When we deploy a new version, Docker/Kubernetes sends SIGTERM. A rude server would drop everyone mid-request.
  // A polite one: 1) stop taking NEW connections  2) finish running requests  3) say goodbye to websockets  4) close DB/Redis  5) exit.
  let stopping = false;
  const shutdown = (signal: string) => {
    if (stopping) return;
    stopping = true;
    startDraining(); // /api/ready now says 503 -> the load balancer stops sending new requests to us
    console.log(`${signal} received: shutting down gracefully...`);

    // Safety net: if something hangs, quit anyway after SHUTDOWN_TIMEOUT_MS.
    const force = setTimeout(() => {
      console.error("Shutdown took too long, forcing exit");
      process.exit(1);
    }, env.SHUTDOWN_TIMEOUT_MS);
    force.unref();

    server.close(async () => {
      // server.close calls back when all HTTP connections are finished
      try {
        await Promise.all([disconnectDb(), closeRedis()]);
      } catch (err) {
        console.error("Error while closing:", err);
      }
      console.log("Bye.");
      process.exit(0);
    });
    server.closeIdleConnections(); // idle keep-alive connections would otherwise keep us waiting
    closeAllSockets(); // websockets are "busy" forever, so ask them to leave (code 1001) and reconnect to another server
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

process.on("unhandledRejection", (err) => console.error("Unhandled rejection:", err));

main().catch((err) => {
  console.error("Failed to start:", err);
  process.exit(1);
});