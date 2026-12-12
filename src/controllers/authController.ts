import { env } from "../config/env";
import { signToken } from "../middleware/auth";
import { Group } from "../models/Group";
import { User, verifyPassword } from "../models/User";
import { audit } from "../services/audit";
import { ensureGeneralChannel } from "../services/bootstrap";
import { profileView } from "../services/profile";
import { ApiError, asyncHandler, escapeRegex, found, pick } from "../utils/helpers";

// Public sign-up: anyone can start their own team. This creates the group AND its head (group admin)
// from one email + password. No approval needed. The new head then adds their own members.
export const register = asyncHandler(async (req, res) => {
  if (!env.ALLOW_REGISTRATION) throw new ApiError(403, "Sign-up is turned off on this server.");
  const { name, email, password } = req.body;
  const groupName = String(req.body.groupName ?? "").trim();
  if (groupName.length < 2) throw new ApiError(400, "Give your team a name (at least 2 characters)");
  if (await User.exists({ email: String(email ?? "").trim().toLowerCase() })) throw new ApiError(409, "An account with this email already exists");
  if (await Group.exists({ name: new RegExp(`^${escapeRegex(groupName)}$`, "i") })) throw new ApiError(409, "A team with this name already exists. Pick another name.");

  const group = await Group.create({ name: groupName, description: String(req.body.description ?? "").trim() });
  try {
    const user = await User.create({ name, email, password, role: "head", jobTitle: "Group head", group: group._id });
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

  user.lastLoginAt = new Date();
  await user.save();
  req.user = user;
  audit(req, "Logged in", user.email);
  res.json({ token: signToken(user), user: await profileView(user) });
});

export const me = asyncHandler(async (req, res) => {
  res.json(await profileView(req.user));
});

export const updateMe = asyncHandler(async (req, res) => {
  Object.assign(req.user, pick(req.body, ["name", "jobTitle"]));
  await req.user.save();
  res.json(await profileView(req.user));
});

export const changePassword = asyncHandler(async (req, res) => {
  const user = found(await User.findById(req.user._id).select("+password"), "User");
  if (!(await verifyPassword(String(req.body.currentPassword ?? ""), user.password))) {
    throw new ApiError(400, "Current password is incorrect");
  }
  user.password = String(req.body.newPassword ?? ""); // hashed automatically when saved
  await user.save();
  audit(req, "Changed password", user.email);
  res.json({ message: "Password updated" });
});
