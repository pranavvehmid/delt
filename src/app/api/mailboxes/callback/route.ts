import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/lib/supabase";
import { campusSession, MAILBOX_PARAM } from "@/lib/mailboxes";
import { pilotConfig, PILOT_CALLBACK } from "@/lib/google-config";
import { finishPilotOAuth, flowCookie, validState } from "@/lib/pilot-oauth";
import { limited } from "@/lib/rate-limit";
import { sealExternalGrant } from "@/lib/google-grant";

export async function GET(req: NextRequest) {
  const config = pilotConfig();
  if (!config || req.nextUrl.origin !== config.redirect.origin) return new NextResponse(null, { status: 404 });
  const owner = await campusSession();
  const tooMany = owner && limited(owner, "mailboxCallback");
  if (tooMany) return tooMany;
  const params = req.nextUrl.searchParams;
  const state = params.get("state");
  const cookieName = validState(state) ? flowCookie(state) : null;
  const target = new URL("/", config.redirect);
  target.searchParams.set("link", "failed");

  try {
    if (owner && cookieName && config.accounts.has(owner)) {
      const linked = await finishPilotOAuth(config, owner, params, req.cookies.get(cookieName)?.value);
      if (linked) {
        const { data, error } = await db.rpc("save_linked_mailbox", {
          p_owner: owner, p_email: linked.email, p_subject: linked.subject, p_name: linked.name,
          p_refresh: sealExternalGrant({ clientId: config.clientId, owner, email: linked.email, refreshToken: linked.refreshToken }),
        });
        if (!error && typeof data === "string") {
          target.searchParams.delete("link");
          target.searchParams.set(MAILBOX_PARAM, data);
        }
      }
    }
  } catch {
    // OAuth failures are shown without returning codes, tokens or the provider response.
  }

  const res = NextResponse.redirect(target, 303);
  res.headers.set("Cache-Control", "no-store");
  res.headers.set("Referrer-Policy", "no-referrer");
  if (cookieName) res.cookies.set(cookieName, "", {
    path: PILOT_CALLBACK, maxAge: 0, httpOnly: true, sameSite: "lax", secure: config.redirect.protocol === "https:",
  });
  return res;
}
