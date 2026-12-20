// Production setup. Run once after deploying:  npm run seed
//
// Creates ONLY what the app needs to start, and no demo data:
//   - the one Super Admin, from ADMIN_NAME / ADMIN_EMAIL / ADMIN_PASSWORD in .env
//   - the database indexes
// Everything else (organizations, departments, teams, people) is created from inside the app:
//   Super Admin -> Organization Admin -> Department Head -> Team Leader -> Team Members / Viewers.
// Safe to run again: it never changes or deletes existing data.
import mongoose from "mongoose";
import { connectDb } from "./config/db";
import { env } from "./config/env";
import { User } from "./models/User";
import { ensureDefaults } from "./services/bootstrap";

async function main() {
  await connectDb();
  if (!(await User.exists({ role: "admin" })) && env.ADMIN_PASSWORD.length < 8) {
    throw new Error("Set ADMIN_EMAIL and a strong ADMIN_PASSWORD (at least 8 characters) in .env, then run again.");
  }
  await User.init(); // make sure the unique indexes (one email each, only one Super Admin) exist
  await ensureDefaults();

  const admin = await User.findOne({ role: "admin" }).select("email").lean();
  console.log(admin ? `Ready. Super Admin: ${admin.email}. Sign in, then create your first organization.` : "No Super Admin was created. Check ADMIN_PASSWORD in .env.");
  await mongoose.disconnect();
}

main().catch(async (e) => {
  console.error(e.message || e);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});