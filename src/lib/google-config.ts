import "server-only";
import { z } from "zod";
import { mailboxPolicy } from "./mailbox-policy";

export const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.modify";
export const GOOGLE_SCOPES = ["openid", "email", "profile", GMAIL_SCOPE].join(" ");
export const PILOT_CALLBACK = "/api/mailboxes/callback";
const email = z.email();

export function campusDomains() {
  return (process.env.ALLOWED_DOMAINS ?? "vitstudent.ac.in,vit.ac.in")
    .split(",").map((domain) => domain.trim().toLowerCase()).filter(Boolean);
}

export function pilotConfig() {
  const clientId = process.env.DELT_GMAIL_PILOT_CLIENT_ID?.trim();
  const clientSecret = process.env.DELT_GMAIL_PILOT_CLIENT_SECRET?.trim();
  if (process.env.DELT_GMAIL_PILOT !== "1" || !clientId || !clientSecret ||
      clientId === process.env.AUTH_GOOGLE_ID?.trim() || !process.env.AUTH_SECRET) return null;

  try {
    const redirect = new URL(process.env.DELT_GMAIL_PILOT_REDIRECT ?? "");
    if ((redirect.protocol !== "https:" && !(redirect.protocol === "http:" && redirect.hostname === "localhost")) ||
        redirect.username || redirect.password || redirect.search || redirect.hash || redirect.pathname !== PILOT_CALLBACK) return null;
    const entries = z.record(email, z.array(email).min(1)).parse(JSON.parse(process.env.DELT_GMAIL_PILOT_ACCOUNTS ?? ""));
    const accounts = new Map<string, Set<string>>();
    const assigned = new Set<string>();
    const domains = campusDomains();
    for (const [rawOwner, addresses] of Object.entries(entries)) {
      const owner = rawOwner.toLowerCase();
      const approved = new Set(addresses.map((address) => address.toLowerCase()));
      if (accounts.has(owner) || mailboxPolicy(owner) !== "vit" || !domains.includes(owner.split("@")[1])) return null;
      for (const address of approved) {
        if (mailboxPolicy(address) !== "personal" || domains.includes(address.split("@")[1]) || assigned.has(address)) return null;
        assigned.add(address);
      }
      accounts.set(owner, approved);
    }
    if (!accounts.size) return null;
    return { clientId, clientSecret, redirect, accounts };
  } catch {
    return null;
  }
}

export type PilotConfig = NonNullable<ReturnType<typeof pilotConfig>>;
