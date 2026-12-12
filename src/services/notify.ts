import { Notification } from "../models/Notification";
import { notificationView } from "../views";
import { pushToUser } from "./socket";

// Saves a notification for each user and pushes it live if they are online.
// A failed notification is only logged: it must never make the main request fail.
export async function notify(userIds, title, text, link = undefined) {
  try {
    const users = [...new Set(userIds.map(String))]; // remove duplicates
    if (!users.length) return;
    const saved = await Notification.insertMany(users.map((user) => ({ user, title, text, link })));
    saved.forEach((n) => pushToUser(String(n.user), { type: "notification", notification: notificationView(n) }));
  } catch (err) {
    console.error("notify failed:", err.message);
  }
}
