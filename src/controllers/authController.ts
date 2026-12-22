import { env } from "../config/env";
import { invalidateUser, signToken } from "../middleware/auth";
import { Group } from "../models/Group";
import { User } from "../models/User";
import { audit } from "../services/audit";
import { ensureGeneralChannel } from "../services/bootstrap";
import { profileView } from "../services/profile";
import { hashPassword, needsRehash, verifyPassword } from "../utils/password";
import { ApiError, asyncHandler, escapeRegex, found, pick } from "../utils/helpers";
import { sendMail } from "../services/mailer";
import { createHmac, randomInt, timingSafeEqual } from "crypto";

// Public sign-up: anyone can start their own team. This creates the group AND its head (group admin)
// from one email + password. No approval needed. The new head then adds their own members.
export const register = asyncHandler(async (req, res) => {
  if (!env.ALLOW_REGISTRATION) throw new ApiError(403, "Sign-up is turned off on this server.");
  const { name, email, password } = req.body;
  const groupName = String(req.body.groupName ?? "").trim();
  if (groupName.length < 2) throw new ApiError(400, "Give your team a name (at least 2 characters)");
  const [emailTaken, nameTaken] = await Promise.all([
    User.exists({ email: String(email ?? "").trim().toLowerCase() }),
    Group.exists({ name: new RegExp(`^${escapeRegex(groupName)}$`, "i") }),
  ]);
  if (emailTaken) throw new ApiError(409, "An account with this email already exists");
  if (nameTaken) throw new ApiError(409, "A team with this name already exists. Pick another name.");

  const group = await Group.create({ name: groupName, description: String(req.body.description ?? "").trim() });
  try {
    const user = await User.create({ name, email, password, role: "head", jobTitle: "Organization admin", group: group._id });
    group.head = user._id;
    group.createdBy = user._id;
    await group.save();
    await ensureGeneralChannel(group._id);
    req.user = user;
    audit(req, "Registered team", `${user.email} created ${group.name}`, "Success", group._id);
    res.status(201).json({ token: signToken(user), user: await profileView(user) });
  } catch (err) {
    await group.deleteOne(); // never leave a half-created team behind
    throw err;
  }
});

export const login = asyncHandler(async (req, res) => {
  const email = String(req.body.email ?? "").trim().toLowerCase();
  const user = await User.findOne({ email }).select("+password"); // password is hidden unless asked for
  const passwordOk = user && (await verifyPassword(String(req.body.password ?? ""), user.password));

  if (!user || !passwordOk) {
    audit(req, "Login failed", email, "Failed");
    throw new ApiError(401, "Invalid email or password");
  }
  if (user.status !== "active") throw new ApiError(403, "This account is disabled");

  req.user = user;
  audit(req, "Logged in", user.email);
  // Housekeeping that the person should not wait for: last-login time, and upgrading an old bcrypt hash to the faster scrypt.
  const housekeeping: Record<string, unknown> = { lastLoginAt: new Date() };
  const plain = String(req.body.password ?? "");
  const upgrade = needsRehash(user.password) ? hashPassword(plain).then((hash) => { housekeeping.password = hash; }) : Promise.resolve();
  upgrade.then(() => User.updateOne({ _id: user._id }, housekeeping)).catch((err) => console.error("login housekeeping failed:", err.message));
  res.json({ token: signToken(user), user: await profileView(user) });
});

export const me = asyncHandler(async (req, res) => {
  res.json(await profileView(req.user));
});

export const updateMe = asyncHandler(async (req, res) => {
  const user = found(await User.findById(req.user._id), "User"); // fresh copy: req.user may come from the short-lived cache
  Object.assign(user, pick(req.body, ["name", "jobTitle"]));
  await user.save();
  invalidateUser(user._id);
  res.json(await profileView(user));
});

export const changePassword = asyncHandler(async (req, res) => {
  const user = found(await User.findById(req.user._id).select("+password"), "User");
  if (!(await verifyPassword(String(req.body.currentPassword ?? ""), user.password))) {
    throw new ApiError(400, "Current password is incorrect");
  }
  user.password = String(req.body.newPassword ?? ""); // hashed automatically when saved
  await user.save();
  invalidateUser(user._id);
  audit(req, "Changed password", user.email);
  res.json({ message: "Password updated" });
});

// ---------- Forgot / reset password with a 6-digit OTP ----------
//   1. POST /auth/forgot-password  { email }                  -> emails a 6-digit code
//   2. POST /auth/verify-otp       { email, otp }             -> checks the code (optional step, for the UI)
//   3. POST /auth/reset-password   { email, otp, password }   -> sets the new password
const OTP_MINUTES = 10;
const OTP_MAX_ATTEMPTS = 5;
const OTP_RESEND_SECONDS = 60;

// Only a keyed hash of the code is stored, so a database leak does not reveal live codes.
const otpHash = (userId: unknown, otp: string) => createHmac("sha256", env.JWT_SECRET).update(`${userId}:${otp}`).digest("hex");
const safeEqual = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const escapeHtml = (v: string) => v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// Step 1. Always answers the same way, so this form cannot be used to find out which emails have an account.
export const forgotPassword = asyncHandler(async (req, res) => {
  const email = String(req.body.email ?? "").trim().toLowerCase();
  const generic = { message: `If an account exists for that email, a 6-digit code has been sent. It is valid for ${OTP_MINUTES} minutes.` };
  const user = email ? await User.findOne({ email, status: "active" }).select("+resetOtpSentAt") : null;
  if (!user) return res.json(generic);
  if (user.resetOtpSentAt && Date.now() - user.resetOtpSentAt.getTime() < OTP_RESEND_SECONDS * 1000) return res.json(generic); // resend cooldown

  const otp = String(randomInt(100000, 1000000)); // cryptographically random, always 6 digits
  await User.updateOne({ _id: user._id }, {
    resetOtpHash: otpHash(user._id, otp),
    resetOtpExpires: new Date(Date.now() + OTP_MINUTES * 60_000),
    resetOtpAttempts: 0,
    resetOtpSentAt: new Date(),
  });
  try {
    await sendMail(
      user.email,
      `${otp} is your password reset code`,
      `Hi ${user.name},\n\nYour password reset code is ${otp}\nIt is valid for ${OTP_MINUTES} minutes. Never share it with anyone.\n\nIf you did not ask for this, ignore this email. Your password stays the same.`,
      `<p>Hi ${escapeHtml(user.name)},</p><p>Your password reset code is</p><p style="font-size:28px;font-weight:700;letter-spacing:6px">${otp}</p><p>It is valid for ${OTP_MINUTES} minutes. Never share it with anyone.</p><p>If you did not ask for this, ignore this email. Your password stays the same.</p>`
    );
  } catch (err: any) {
    console.error("reset email failed:", err.message); // never tell the browser: that would reveal the account exists
  }
  req.user = user;
  audit(req, "Requested password reset", user.email);
  res.json(generic);
});

// Checks the code. Wrong guesses are counted: after 5 the code is thrown away and a new one must be requested.
async function checkOtp(emailRaw: unknown, otpRaw: unknown) {
  const email = String(emailRaw ?? "").trim().toLowerCase();
  const otp = String(otpRaw ?? "").trim();
  const bad = new ApiError(400, "That code is wrong or has expired.");
  if (!email || !/^\d{6}$/.test(otp)) throw bad;

  const user = await User.findOne({ email, status: "active" }).select("+resetOtpHash +resetOtpExpires +resetOtpAttempts");
  if (!user || !user.resetOtpHash || !user.resetOtpExpires || user.resetOtpExpires.getTime() < Date.now()) throw bad;

  if ((user.resetOtpAttempts ?? 0) >= OTP_MAX_ATTEMPTS) {
    await User.updateOne({ _id: user._id }, { $unset: { resetOtpHash: 1, resetOtpExpires: 1, resetOtpSentAt: 1 }, resetOtpAttempts: 0 });
    throw new ApiError(429, "Too many wrong attempts. Request a new code.");
  }
  if (!safeEqual(user.resetOtpHash, otpHash(user._id, otp))) {
    await User.updateOne({ _id: user._id }, { $inc: { resetOtpAttempts: 1 } });
    throw bad;
  }
  return user;
}

// Step 2 (optional): lets the screen confirm the code before asking for the new password.
export const verifyOtp = asyncHandler(async (req, res) => {
  await checkOtp(req.body.email, req.body.otp);
  res.json({ message: "Code verified." });
});

// Step 3: code + new password.
export const resetPassword = asyncHandler(async (req, res) => {
  const password = String(req.body.password ?? "");
  if (password.length < 8 || password.length > 128 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    throw new ApiError(400, "Use 8 to 128 characters, with at least one letter and one number.");
  }
  const user = await checkOtp(req.body.email, req.body.otp);

  user.password = password; // hashed automatically when saved
  user.passwordChangedAt = new Date(); // every older login token stops working
  await user.save();
  await User.updateOne({ _id: user._id }, { $unset: { resetOtpHash: 1, resetOtpExpires: 1, resetOtpSentAt: 1 }, resetOtpAttempts: 0 }); // a code works only once
  invalidateUser(user._id);
  req.user = user;
  audit(req, "Reset password", user.email);
  res.json({ message: "Password updated. You can sign in now." });
});
