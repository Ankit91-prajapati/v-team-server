import { env } from "../config/env";

// The UI shows ready-made strings like "Aug 12" or "10:34 AM", so we format dates here.
const zone = env.APP_TIMEZONE;
const make = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { ...options, timeZone: zone });

const shortDate = make({ month: "short", day: "numeric" });
const longDate = make({ month: "short", day: "numeric", year: "numeric" });
const time = make({ hour: "numeric", minute: "2-digit" });

export const fmtShortDate = (d: Date) => shortDate.format(d); // Aug 12
export const fmtLongDate = (d: Date) => longDate.format(d); // Aug 12, 2026
export const fmtTime = (d: Date) => time.format(d); // 10:34 AM
export const fmtDateTime = (d: Date) => `${shortDate.format(d)}, ${time.format(d)}`; // Aug 12, 10:34 AM

export function fmtWhen(d: Date) {
  const isToday = longDate.format(d) === longDate.format(new Date());
  return isToday ? `Today, ${fmtTime(d)}` : fmtDateTime(d); // "Today, 10:00 AM" or "Aug 13, 2:00 PM"
}

export function timeAgo(d: Date) {
  const minutes = Math.floor((Date.now() - d.getTime()) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return days < 7 ? `${days}d ago` : fmtShortDate(d);
}
// "2026-12-23": the calendar day in the app's time zone. Used to group daily check-ins (one per person per day).
const dayParts = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: zone });
export const dayKey = (d: Date = new Date()) => dayParts.format(d);
