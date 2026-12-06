import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { requestMailbox } from "@/lib/mailboxes";
import { db } from "@/lib/supabase";
import { pushEnabled, sendToStudent } from "@/lib/notify";
import { limited } from "@/lib/rate-limit";

// Phone notifications: save or remove this device's push subscription.
// GET: the public key the browser needs to subscribe.
export async function GET(req: NextRequest) {
  const scope = await requestMailbox(req);
  if (scope.error) return scope.error;
  const { email } = scope.mailbox;
  const tooMany = limited(email, "push");
  if (tooMany) return tooMany;
  const endpoint = req.nextUrl.searchParams.get("endpoint");
  const { data, error } = endpoint
    ? await db.from("push_subscriptions").select("endpoint").eq("endpoint", endpoint).eq("user_email", email).maybeSingle()
    : { data: null, error: null };
  if (error) return NextResponse.json({ error: "Couldn't check this device" }, { status: 500 });
  return NextResponse.json({ subscribed: !!data, enabled: pushEnabled(), publicKey: process.env.VAPID_PUBLIC_KEY ?? null });
}

const Sub = z.object({
  endpoint: z.string().url().max(1000),
  keys: z.object({ p256dh: z.string().min(10).max(300), auth: z.string().min(5).max(100) }),
});

// POST: turn notifications on for this device, and send a test.
export async function POST(req: NextRequest) {
  const scope = await requestMailbox(req);
  if (scope.error) return scope.error;
  const { email } = scope.mailbox;
  const tooMany = limited(email, "push");
  if (tooMany) return tooMany;
  if (!pushEnabled()) return NextResponse.json({ error: "Notifications aren't set up on this server" }, { status: 503 });
  const parsed = Sub.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Bad request" }, { status: 400 });
  const { endpoint, keys } = parsed.data;
  // #132: the test message goes only to a device that wasn't already on for this student
  const { data: had } = await db.from("push_subscriptions").select("endpoint").eq("endpoint", endpoint).eq("user_email", email).maybeSingle();
  const saved = await db.rpc("subscribe_mailbox_push", {
    p_owner: scope.owner, p_email: email, p_endpoint: endpoint, p_p256dh: keys.p256dh, p_auth: keys.auth,
  });
  if (saved.error?.code === "PGRST202" && !scope.mailbox.linked) {
    const legacy = await db.from("push_subscriptions").upsert({ endpoint, user_email: email, p256dh: keys.p256dh, auth: keys.auth });
    if (legacy.error) return NextResponse.json({ error: "Couldn't save" }, { status: 500 });
  } else if (saved.error) {
    return NextResponse.json({ error: "Couldn't save" }, { status: 500 });
  } else if (!saved.data) {
    return NextResponse.json({ error: "This device is connected to a different account" }, { status: 409 });
  }
  if (!had) await sendToStudent(email, {
    title: "Notifications are on",
    body: "You'll hear about urgent mail and deadlines due within a day.",
    url: scope.mailbox.linked ? `/?mailbox=${scope.mailbox.id}#/inbox` : "/#/inbox",
    tag: `welcome-${scope.mailbox.id}`,
  });
  return NextResponse.json({ ok: true, new: !had });
}

// DELETE: turn notifications off for this device.
export async function DELETE(req: NextRequest) {
  const scope = await requestMailbox(req);
  if (scope.error) return scope.error;
  const { email } = scope.mailbox;
  const tooMany = limited(email, "push");
  if (tooMany) return tooMany;
  const endpoint = req.nextUrl.searchParams.get("endpoint");
  if (endpoint) {
    const { error } = await db.from("push_subscriptions").delete().eq("endpoint", endpoint).eq("user_email", email);
    if (error) return NextResponse.json({ error: "Couldn't remove this device" }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
