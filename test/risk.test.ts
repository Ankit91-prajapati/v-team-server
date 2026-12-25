// Run: npm run test:risk   (pure functions, no database needed)
process.env.JWT_SECRET ||= "test-secret-test-secret-123456";
import assert from "node:assert/strict";
import type { RiskInput } from "../src/services/risk";
(async () => {
const { scoreProject } = await import("../src/services/risk");
const { loadOf } = await import("../src/services/team");

const DAY = 86400000;
const now = new Date("2026-12-23T10:00:00Z");
const base: RiskInput = { status: "On track", createdAt: new Date(now.getTime() - 20 * DAY), dueDate: new Date(now.getTime() + 20 * DAY), progress: 50, total: 10, open: 5, overdue: 0, unassigned: 0, peopleBlocked: 0, peopleAway: 0, now };
let n = 0;
const test = (name: string, fn: () => void) => { fn(); n++; console.log("  ok  " + name); };

test("healthy project is low risk", () => { const r = scoreProject(base); assert.equal(r.level, "low"); assert.ok(r.score < 25); });
test("finished project scores 0", () => { assert.equal(scoreProject({ ...base, open: 0, progress: 100 }).score, 0); });
test("past due date is high risk with a reason", () => {
  const r = scoreProject({ ...base, dueDate: new Date(now.getTime() - 3 * DAY), progress: 40 });
  assert.equal(r.level, "high"); assert.ok(r.reasons.some((x) => /passed 3 days ago/.test(x)));
});
test("behind schedule adds points", () => { assert.ok(scoreProject({ ...base, progress: 10 }).score > scoreProject(base).score); });
test("overdue + unassigned + blocked raise the score", () => {
  const r = scoreProject({ ...base, overdue: 4, unassigned: 3, peopleBlocked: 2 });
  assert.ok(r.score > scoreProject(base).score); assert.ok(r.reasons.length > 0);
});
test("score is always 0..100 and reasons max 4", () => {
  const r = scoreProject({ ...base, status: "Blocked", dueDate: new Date(now.getTime() - 9 * DAY), overdue: 50, unassigned: 50, peopleBlocked: 9, peopleAway: 9, progress: 0 });
  assert.ok(r.score >= 0 && r.score <= 100); assert.ok(r.reasons.length <= 4);
});
test("loadOf buckets", () => { assert.equal(loadOf(0, 0), "light"); assert.equal(loadOf(4, 0), "normal"); assert.equal(loadOf(9, 0), "heavy"); assert.equal(loadOf(2, 3), "heavy"); });
console.log(`\n${n} tests passed`);
})();