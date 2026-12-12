import { Approval } from "../models/Approval";
import { audit } from "../services/audit";
import { notify } from "../services/notify";
import { ApiError, asyncHandler, found, pick } from "../utils/helpers";
import { groupForCreate, scope, scopeOne } from "../utils/scope";
import { approvalView } from "../views";

// GET /approvals?status=pending (default) | approved | rejected | all
export const list = asyncHandler(async (req, res) => {
  const status = String(req.query.status ?? "pending");
  const rows = await Approval.find({ ...scope(req), ...(status === "all" ? {} : { status }) }).sort({ createdAt: -1 }).limit(200);
  res.json(rows.map(approvalView));
});

// Anyone (or an AI agent acting for them) can ask for an approval.
export const create = asyncHandler(async (req, res) => {
  const approval = await Approval.create({ ...pick(req.body, ["title", "agent", "details"]), group: await groupForCreate(req), requestedBy: req.user._id });
  audit(req, "Requested approval", approval.title);
  res.status(201).json(approvalView(approval));
});

// Group head / manager (or the system admin) says yes or no, for their own group only.
export const decide = asyncHandler(async (req, res) => {
  const { decision } = req.body;
  if (decision !== "approved" && decision !== "rejected") throw new ApiError(400, 'decision must be "approved" or "rejected"');

  const approval = found(await Approval.findOne({ _id: req.params.id, ...scopeOne(req) }), "Approval");
  if (approval.status !== "pending") throw new ApiError(409, `Already ${approval.status}`);

  approval.status = decision;
  approval.decidedBy = req.user._id;
  approval.decidedAt = new Date();
  await approval.save();
  audit(req, decision === "approved" ? "Approved action" : "Rejected action", approval.title);

  if (approval.requestedBy && String(approval.requestedBy) !== String(req.user._id)) {
    await notify([approval.requestedBy], `Approval ${decision}`, `${req.user.name} ${decision} "${approval.title}".`);
  }
  res.json(approvalView(approval));
});
