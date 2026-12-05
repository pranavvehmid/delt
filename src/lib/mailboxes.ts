import "server-only";
import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/auth";
import { pilotConfig } from "./google-config";
import { db } from "./supabase";

export const MAILBOX_PARAM = "mailbox";
export type Mailbox = { id: string; email: string; linked: boolean };
type LinkedRow = { mailbox_id: string; email: string; mailbox_removing: boolean };

export const primaryMailbox = (email: string): Mailbox => ({
  id: createHash("sha256").update(email).digest("base64url"),
  email,
  linked: false,
});

export const campusSession = async () => (await auth())?.user?.email?.toLowerCase() ?? null;
const linkedId = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export async function linkedMailboxes(owner: string, approved: Set<string>): Promise<Mailbox[]> {
  const { data, error } = await db.from("users").select("email, mailbox_id, mailbox_removing")
    .eq("mailbox_owner", owner).order("email");
  if (error) throw new Error("Could not load linked mailboxes");
  return (data as LinkedRow[]).filter((row) => approved.has(row.email))
    .map((row) => ({ id: row.mailbox_id, email: row.email, linked: true }));
}

export async function resolveMailbox(owner: string, choice: string | null, removing = false): Promise<Mailbox | null> {
  const primary = primaryMailbox(owner);
  if (choice === null || choice === primary.id) return primary;
  if (!linkedId.test(choice)) return null;
  const approved = pilotConfig()?.accounts.get(owner);
  if (!approved) return null;
  const { data, error } = await db.from("users").select("email, mailbox_id, mailbox_removing")
    .eq("mailbox_id", choice).eq("mailbox_owner", owner).maybeSingle<LinkedRow>();
  if (error) throw new Error("Could not verify mailbox access");
  if (!data || !approved.has(data.email) || (data.mailbox_removing && !removing)) return null;
  return { id: data.mailbox_id, email: data.email, linked: true };
}

/** Check the tab's mailbox choice before using any mail, credentials, settings or device subscriptions. */
export async function requestMailbox(req: NextRequest, removing = false) {
  const owner = await campusSession();
  if (!owner) return { error: NextResponse.json({ error: "Not signed in" }, { status: 401 }) };
  try {
    const choices = req.nextUrl.searchParams.getAll(MAILBOX_PARAM);
    const mailbox = choices.length > 1 ? null : await resolveMailbox(owner, choices[0] ?? null, removing);
    if (mailbox) return { owner, mailbox };
    return { error: NextResponse.json({ error: "Mailbox unavailable" }, { status: 403 }) };
  } catch {
    return { error: NextResponse.json({ error: "Could not verify mailbox access" }, { status: 503 }) };
  }
}
