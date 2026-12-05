import { NextResponse, type NextRequest } from "next/server";
import { campusSession, resolveMailbox } from "@/lib/mailboxes";
import { pilotConfig, PILOT_CALLBACK } from "@/lib/google-config";
import { FLOW_SECONDS, flowCookie, startPilotOAuth } from "@/lib/pilot-oauth";
import { limited } from "@/lib/rate-limit";

export async function POST(req: NextRequest) {
  const config = pilotConfig();
  const owner = await campusSession();
  if (!owner) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  if (!config?.accounts.has(owner)) return NextResponse.json({ error: "Mail linking is unavailable" }, { status: 403 });
  if (req.headers.get("origin") !== config.redirect.origin || req.nextUrl.origin !== config.redirect.origin) {
    return NextResponse.json({ error: "Invalid connection request" }, { status: 403 });
  }
  const tooMany = limited(owner, "mailboxConnect");
  if (tooMany) return tooMany;

  const reauthId = req.nextUrl.searchParams.get("reauth");
  const mailbox = reauthId ? await resolveMailbox(owner, reauthId) : null;
  if (reauthId && !mailbox?.linked) {
    return NextResponse.json({ error: "Mailbox unavailable" }, { status: 403 });
  }
  const { state, target, cookie } = await startPilotOAuth(config, owner, mailbox?.email ?? null);
  const res = NextResponse.redirect(target, 303);
  res.headers.set("Cache-Control", "no-store");
  res.cookies.set(flowCookie(state), cookie, {
    path: PILOT_CALLBACK, maxAge: FLOW_SECONDS, httpOnly: true, sameSite: "lax", secure: config.redirect.protocol === "https:",
  });
  return res;
}
