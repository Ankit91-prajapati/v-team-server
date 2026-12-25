// Run:  npx tsx test/scale.test.ts      (no Redis, no MongoDB needed: uses fakes)
process.env.JWT_SECRET ||= "test-secret-test-secret-123456";
delete process.env.REDIS_URL;

import assert from "node:assert/strict";
import http from "node:http";
import express from "express";
import RedisMock from "ioredis-mock";

let passed = 0;
async function test(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    passed++;
    console.log(`  ok  ${name}`);
  } catch (err) {
    console.error(`FAIL  ${name}\n`, err);
    process.exit(1);
  }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const { cached, invalidate, clearMemoryCache } = await import("../src/utils/cache");
  const { limiter } = await import("../src/middleware/rateLimit");
  const { isRedisEnabled, setRedisForTests } = await import("../src/services/redis");
  const sock = await import("../src/services/socket");
  const { env } = await import("../src/config/env");

  console.log("cache (no Redis)");
  await test("redis is off by default", () => assert.equal(isRedisEnabled(), false));

  await test("100 simultaneous callers run the loader once", async () => {
    clearMemoryCache();
    let runs = 0;
    const loader = async () => {
      runs++;
      await sleep(30);
      return { n: runs };
    };
    const results = await Promise.all(Array.from({ length: 100 }, () => cached("k1", 5, loader)));
    assert.equal(runs, 1);
    assert.ok(results.every((r) => r.n === 1));
  });

  await test("value is reused until the TTL ends, then reloaded", async () => {
    clearMemoryCache();
    let runs = 0;
    const loader = async () => ++runs;
    assert.equal(await cached("k2", 1, loader), 1);
    assert.equal(await cached("k2", 1, loader), 1);
    await sleep(1100);
    assert.equal(await cached("k2", 1, loader), 2);
  });

  await test("errors are not cached", async () => {
    clearMemoryCache();
    let runs = 0;
    const loader = async () => {
      if (++runs === 1) throw new Error("boom");
      return "ok";
    };
    await assert.rejects(cached("k3", 5, loader), /boom/);
    assert.equal(await cached("k3", 5, loader), "ok");
  });

  await test("different keys (different groups) never share data", async () => {
    clearMemoryCache();
    assert.equal(await cached("risks:groupA", 5, async () => "A"), "A");
    assert.equal(await cached("risks:groupB", 5, async () => "B"), "B");
  });

  await test("invalidate(prefix) forgets matching keys only", async () => {
    clearMemoryCache();
    await cached("risks:g1", 60, async () => 1);
    await cached("other:g1", 60, async () => 1);
    await invalidate("risks:g1");
    assert.equal(await cached("risks:g1", 60, async () => 2), 2);
    assert.equal(await cached("other:g1", 60, async () => 2), 1);
  });

  console.log("rate limiter");
  async function hit(port: number) {
    return (await fetch(`http://127.0.0.1:${port}/x`)).status;
  }
  await test("falls back to memory without Redis and blocks after the limit", async () => {
    const app = express();
    app.use(limiter(3, 1));
    app.get("/x", (_req, res) => res.json({ ok: true }));
    const server = http.createServer(app).listen(0);
    const port = (server.address() as any).port;
    const codes = [await hit(port), await hit(port), await hit(port), await hit(port)];
    server.close();
    assert.deepEqual(codes, [200, 200, 200, 429]);
  });

  console.log("websocket limits");
  await test("rate gate allows 20 per window then blocks, then recovers", () => {
    let t = 0;
    const gate = sock.makeRateGate(20, 10_000, () => t);
    for (let i = 0; i < 20; i++) assert.equal(gate(), true);
    assert.equal(gate(), false);
    t = 10_001;
    assert.equal(gate(), true);
  });

  console.log("websocket fan-out");
  const fake = (groupId = "g1") => {
    const got: any[] = [];
    return { readyState: 1, groupId, send: (s: string) => got.push(JSON.parse(s)), got };
  };

  await test("message from ANOTHER instance reaches local sockets", () => {
    const a = fake();
    const off = sock.addLocalSocket("userA", a);
    const handled = sock.handleRemoteMessage(JSON.stringify({ from: "other", kind: "user", userId: "userA", payload: { type: "notification" } }), "me");
    off();
    assert.equal(handled, true);
    assert.equal(a.got.length, 1);
  });

  await test("message published by MYSELF is ignored (no double delivery)", () => {
    const a = fake();
    const off = sock.addLocalSocket("userA", a);
    const handled = sock.handleRemoteMessage(JSON.stringify({ from: "me", kind: "user", userId: "userA", payload: { type: "x" } }), "me");
    off();
    assert.equal(handled, false);
    assert.equal(a.got.length, 0);
  });

  await test("group broadcast respects group + except-user", () => {
    const sender = fake("g1");
    const mate = fake("g1");
    const stranger = fake("g2");
    const offs = [sock.addLocalSocket("s", sender), sock.addLocalSocket("m", mate), sock.addLocalSocket("x", stranger)];
    sock.handleRemoteMessage(JSON.stringify({ from: "other", kind: "group", groupId: "g1", exceptUserId: "s", payload: { type: "chat" } }), "me");
    offs.forEach((o) => o());
    assert.equal(sender.got.length, 0);
    assert.equal(mate.got.length, 1);
    assert.equal(stranger.got.length, 0); // other group never sees it
  });

  await test("garbage from Redis does not crash", () => {
    assert.equal(sock.handleRemoteMessage("not json", "me"), false);
    assert.equal(sock.handleRemoteMessage(JSON.stringify({ from: "o", kind: "weird" }), "me"), false);
  });

  console.log("with a fake Redis (ioredis-mock)");
  const main = new (RedisMock as any)();
  const sub = main.duplicate();
  setRedisForTests(main, sub);

  await test("cache is stored in and read from Redis", async () => {
    clearMemoryCache();
    let runs = 0;
    await cached("shared", 30, async () => ++runs);
    clearMemoryCache(); // pretend: a DIFFERENT server with an empty memory
    assert.equal(await cached("shared", 30, async () => ++runs), 1);
    assert.equal(runs, 1);
    await invalidate("shared");
    clearMemoryCache();
    assert.equal(await cached("shared", 30, async () => ++runs), 2);
  });

  await test("pushToUser publishes to Redis and a message from another server is delivered once", async () => {
    sock.startFanOut();
    await sleep(20);
    const a = fake();
    const off = sock.addLocalSocket("userZ", a);
    // another server publishes:
    await main.publish("veloryn:events", JSON.stringify({ from: "server-B", kind: "user", userId: "userZ", payload: { type: "notification" } }));
    await sleep(30);
    assert.equal(a.got.length, 1);
    // this server publishes: delivered locally once, and its own Redis echo is ignored
    sock.pushToUser("userZ", { type: "notification", n: 2 });
    await sleep(30);
    off();
    assert.equal(a.got.length, 2);
    assert.ok(env.INSTANCE_ID.length > 8);
  });

  console.log(`\n${passed} tests passed`);
  process.exit(0);
}
main();