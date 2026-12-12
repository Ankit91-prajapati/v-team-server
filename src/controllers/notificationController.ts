import { Notification } from "../models/Notification";
import { asyncHandler, found } from "../utils/helpers";
import { notificationView } from "../views";

// Every query below is limited to the signed-in user's own notifications.

export const list = asyncHandler(async (req, res) => {
  const rows = await Notification.find({ user: req.user._id }).sort({ createdAt: -1 }).limit(100);
  res.json(rows.map(notificationView));
});

export const unreadCount = asyncHandler(async (req, res) => {
  res.json({ count: await Notification.countDocuments({ user: req.user._id, read: false }) });
});

export const markAllRead = asyncHandler(async (req, res) => {
  await Notification.updateMany({ user: req.user._id, read: false }, { read: true });
  res.json({ message: "All notifications marked as read" });
});

export const markRead = asyncHandler(async (req, res) => {
  const note = await Notification.findOneAndUpdate({ _id: req.params.id, user: req.user._id }, { read: true }, { new: true });
  res.json(notificationView(found(note, "Notification")));
});

export const remove = asyncHandler(async (req, res) => {
  found(await Notification.findOneAndDelete({ _id: req.params.id, user: req.user._id }), "Notification");
  res.status(204).end();
});
