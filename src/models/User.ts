import bcrypt from "bcryptjs";
import { model, Schema } from "mongoose";
import { toJSON } from "./toJSON";

const schema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, match: [/^\S+@\S+\.\S+$/, "Invalid email"] },
    password: { type: String, required: true, minlength: 8, maxlength: 100, select: false }, // hidden unless asked for
    // admin = the ONE system admin (no group). head = group admin. The rest work inside their group.
    role: { type: String, enum: ["admin", "head", "manager", "designer", "developer", "member"], default: "member" },
    group: { type: Schema.Types.ObjectId, ref: "Group", default: null, index: true }, // null only for the system admin
    jobTitle: { type: String, trim: true, maxlength: 80, default: "" },
    status: { type: String, enum: ["active", "disabled"], default: "active" },
    lastLoginAt: Date,
  },
  { timestamps: true, toJSON }
);

// Exactly one system admin can exist: the database itself refuses a second one.
schema.index({ role: 1 }, { unique: true, partialFilterExpression: { role: "admin" } });

// Hash the password whenever it is new or changed.
schema.pre("save", async function () {
  if (this.isModified("password")) this.password = await bcrypt.hash(this.password, 10);
});

export const User = model("User", schema);

export const verifyPassword = (plain, hash) => bcrypt.compare(plain, hash);
