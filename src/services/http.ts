// Outbound HTTP for integrations. The URLs come from users, so we must stop them pointing the server at
// internal addresses (SSRF): https only, and the host must not resolve to a private / loopback IP.
// Set ALLOW_PRIVATE_INTEGRATION_HOSTS=true only for self-hosted setups (e.g. GitHub Enterprise on your LAN).
import { lookup } from "dns/promises";
import net from "net";
import { env } from "../config/env";
import { ApiError } from "../utils/helpers";

function isPrivate(ip: string) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  const v6 = ip.toLowerCase();
  if (v6.startsWith("::ffff:")) return isPrivate(v6.slice(7));
  return v6 === "::1" || v6 === "::" || v6.startsWith("fc") || v6.startsWith("fd") || v6.startsWith("fe80");
}

export async function assertSafeUrl(raw: string) {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ApiError(400, "That is not a valid URL");
  }
  if (url.protocol !== "https:") throw new ApiError(400, "Integration URLs must start with https://");
  if (!env.ALLOW_PRIVATE_INTEGRATION_HOSTS) {
    const addresses = net.isIP(url.hostname) ? [{ address: url.hostname }] : await lookup(url.hostname, { all: true }).catch(() => []);
    if (!addresses.length) throw new ApiError(400, `Cannot resolve ${url.hostname}`);
    if (addresses.some((a) => isPrivate(a.address))) throw new ApiError(400, "That address points to a private network and is not allowed");
  }
  return url;
}

// fetch() with the safety checks, a timeout, no redirects and JSON helpers.
export async function safeFetch(raw: string, init: RequestInit = {}) {
  const url = await assertSafeUrl(raw);
  try {
    return await fetch(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(15_000) });
  } catch (err) {
    const reason = err.name === "TimeoutError" ? "timed out" : err.cause?.code || err.message;
    throw new ApiError(502, `Could not reach ${url.hostname}: ${reason}`);
  }
}

export const basicAuth = (user: string, pass: string) => `Basic ${Buffer.from(`${user}:${pass}`).toString("base64")}`;
