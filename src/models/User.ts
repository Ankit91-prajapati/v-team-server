import { model, Schema } from "mongoose";
import { hashPassword, verifyPassword as verify } from "../utils/password";
import { toJSON } from "./toJSON";

const schema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, match: [/^\S+@\S+\.\S+$/, "Invalid email"] },
    password: { type: String, required: true, minlength: 8, maxlength: 100, select: false }, // hidden unless asked for
    // Hierarchy (top to bottom):
    //   admin     = Super Admin: the ONE platform owner, complete control (no group)
    //   head      = Organization Admin: runs one company account (users, roles, settings)
    //   dept_head = Department Head: manages a department, e.g. Development or Marketing
    //   manager   = Team Leader: manages a team and assigns tasks
    //   member    = Team Member: performs assigned work
    //   viewer    = Viewer (optional): read-only, sees reports and information
    role: { type: String, enum: ["admin", "head", "dept_head", "manager", "member", "viewer"], default: "member" },
    department: { type: String, trim: true, maxlength: 80, default: "" },
    group: { type: Schema.Types.ObjectId, ref: "Group", default: null, index: true }, // null only for the system admin
    jobTitle: { type: String, trim: true, maxlength: 80, default: "" },
    status: { type: String, enum: ["active", "disabled"], default: "active" },
    lastLoginAt: Date,
        // Password reset by OTP: only a hash of the emailed 6-digit code is stored.
    resetOtpHash: { type: String, select: false },
    resetOtpExpires: { type: Date, select: false },
    resetOtpAttempts: { type: Number, default: 0, select: false },
    resetOtpSentAt: { type: Date, select: false },
    passwordChangedAt: Date, // tokens issued before this moment stop working
  },
  { timestamps: true, toJSON }
);

// Exactly one system admin can exist: the database itself refuses a second one.
schema.index({ role: 1 }, { unique: true, partialFilterExpression: { role: "admin" } });

// Hash the password whenever it is new or changed.
schema.pre("save", async function () {
  if (this.isModified("password")) this.password = await hashPassword(this.password);
});

export const User = model("User", schema);

export const verifyPassword = verify;
