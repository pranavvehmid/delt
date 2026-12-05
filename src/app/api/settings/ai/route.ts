import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { requestMailbox } from "@/lib/mailboxes";
import { db } from "@/lib/supabase";
import { looksLikeGeminiKey, open, seal } from "@/lib/secret";
import { SHARED_DAILY_PER_STUDENT, planAI } from "@/lib/ai-quota";
import { mailboxPolicy } from "@/lib/mailbox-policy";
import { limited } from "@/lib/rate-limit";

// The student's AI sorting settings: use the shared free key, or add their own free Gemini key.
// GET: how AI sorting works for this student right now.
export async function GET(req: NextRequest) {
  const scope = await requestMailbox(req);
  if (scope.error) return scope.error;
  const { email } = scope.mailbox;
  if (mailboxPolicy(email) === "personal") {
    return NextResponse.json({ consent: false, ownKey: false, sharedAvailable: false, leftToday: 0, perDay: 0, status: "Rules only for personal mail" });
  }
  const tooMany = limited(email, "settings");
  if (tooMany) return tooMany;
  const { data: user } = await db.from("users").select("gemini_key_enc, ai_day, ai_calls, ai_consent").eq("email", email).maybeSingle();
  const { data: state } = await db.from("app_state").select("value").eq("key", "gemini_cooldown_until").maybeSingle();
  const plan = planAI({
    consent: user?.ai_consent ?? null,
    ownKey: open(user?.gemini_key_enc),
    sharedKey: process.env.GEMINI_API_KEY,
    sharedCooldownUntil: Number((state?.value as { until?: number } | undefined)?.until) || null,
    usedDay: user?.ai_day ?? null,
    usedToday: user?.ai_calls ?? 0,
    now: Date.now(),
  });
  return NextResponse.json({
    consent: user?.ai_consent ?? null,
    ownKey: !!open(user?.gemini_key_enc),
    sharedAvailable: !!process.env.GEMINI_API_KEY,
    leftToday: plan.own ? null : plan.allowance,
    perDay: SHARED_DAILY_PER_STUDENT,
    status: plan.why,
  });
}

const Body = z.object({ key: z.string().trim().min(1).max(200) });
const Consent = z.object({ consent: z.boolean() });

// POST { consent }: the student's answer to "Let AI check unclear mail?" (#31).
// POST { key }: save the student's own key, after checking it works (adding one is a yes).
export async function POST(req: NextRequest) {
  const scope = await requestMailbox(req);
  if (scope.error) return scope.error;
  const { email } = scope.mailbox;
  if (mailboxPolicy(email) === "personal") {
    return NextResponse.json({ error: "Personal mail uses rules-only sorting" }, { status: 403 });
  }
  const tooMany = limited(email, "ai");
  if (tooMany) return tooMany;
  const body = await req.json().catch(() => null);
  const choice = Consent.safeParse(body);
  if (choice.success) {
    const { error } = await db.from("users").update({ ai_consent: choice.data.consent }).eq("email", email);
    if (error) return NextResponse.json({ error: "Couldn't save that" }, { status: 500 });
    return NextResponse.json({ ok: true, consent: choice.data.consent });
  }
  const parsed = Body.safeParse(body);
  if (!parsed.success || !looksLikeGeminiKey(parsed.data.key)) return NextResponse.json({ error: "That doesn't look like a Gemini API key" }, { status: 400 });

  const check = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1", {
    headers: { "x-goog-api-key": parsed.data.key },
  }).catch(() => null);
  if (!check || !check.ok) return NextResponse.json({ error: "Google didn't accept that key" }, { status: 400 });

  const { error } = await db.from("users").update({ gemini_key_enc: seal(parsed.data.key), ai_consent: true }).eq("email", email);
  if (error) return NextResponse.json({ error: "Couldn't save the key" }, { status: 500 });
  return NextResponse.json({ ok: true });
}

// DELETE: go back to the shared key.
export async function DELETE(req: NextRequest) {
  const scope = await requestMailbox(req);
  if (scope.error) return scope.error;
  const { email } = scope.mailbox;
  const tooMany = limited(email, "ai");
  if (tooMany) return tooMany;
  await db.from("users").update({ gemini_key_enc: null }).eq("email", email);
  return NextResponse.json({ ok: true });
}
