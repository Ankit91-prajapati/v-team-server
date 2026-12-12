import http from "http";
import { createApp } from "./app";
import { connectDb } from "./config/db";
import { env } from "./config/env";
import { ensureDefaults } from "./services/bootstrap";
import { attachWebSocket } from "./services/socket";

async function main() {
  await connectDb();
  await ensureDefaults();

  const server = http.createServer(createApp());
  attachWebSocket(server);
  server.listen(env.PORT, () => {
    console.log(`API    http://localhost:${env.PORT}/api`);
    console.log(`Socket ws://localhost:${env.PORT}/ws?token=<JWT>`);
  });
}

process.on("unhandledRejection", (err) => console.error("Unhandled rejection:", err));

main().catch((err) => {
  console.error("Failed to start:", err);
  process.exit(1);
});
