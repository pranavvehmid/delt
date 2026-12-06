import { NextResponse, type NextRequest } from "next/server";
import { signOut } from "@/auth";
import { requestMailbox } from "@/lib/mailboxes";
import { serverError } from "@/lib/api-error";
import { db } from "@/lib/supabase";
import { deleteStudentData, removeGoogleAccess, STUDENT_TABLES, type AccountDb } from "@/lib/account";
import { getAccessToken, removeDeltLabels, revokeGoogleToken } from "@/lib/gmail";
import { limited } from "@/lib/rate-limit";
import { allRows } from "@/lib/all-rows";
import { RULES_MAX, senderRules } from "@/lib/inbox";

export async function GET(req: NextRequest) {
  const scope = await requestMailbox(req);
  if (scope.error) return scope.error;
  const { email } = scope.mailbox;
  const tooMany = limited(email, "accountExport");
  if (tooMany) return tooMany;

  try {
    const [profile, previews, devices] = await Promise.all([
      db.from("users").select("created_at, ai_consent").eq("email", email).maybeSingle(),
      allRows((from, to) => db.from("emails")
        .select("id, thread_id, from_name, from_address, subject, snippet, summary, received_at, priority, category, reason, deadline, deadline_choice, user_corrected, is_done, unread")
        .eq("user_email", email).order("received_at", { ascending: false }).order("id").range(from, to)),
      db.from("push_subscriptions").select("created_at", { count: "exact", head: true }).eq("user_email", email),
    ]);
    const error = profile.error ?? previews.error ?? devices.error;
    if (error) return serverError("account export", error);

    const metadata = {
      version: 1,
      exportedAt: new Date().toISOString(),
      account: email,
      settings: {
        createdAt: profile.data?.created_at ?? null,
        aiConsent: profile.data?.ai_consent ?? null,
        notificationDevices: devices.count ?? 0,
      },
      rules: senderRules(previews.data.filter((row) => row.user_corrected).slice(0, RULES_MAX)),
    };
    const encoder = new TextEncoder();
    let index = 0;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(JSON.stringify(metadata).slice(0, -1) + ',"previews":['));
      },
      pull(controller) {
        const rows = previews.data.slice(index, index + 100);
        if (!rows.length) {
          controller.enqueue(encoder.encode("]}"));
          controller.close();
          return;
        }
        controller.enqueue(encoder.encode((index ? "," : "") + rows.map((row) => JSON.stringify(row)).join(",")));
        index += rows.length;
      },
    });
    return new Response(body, { headers: {
      "Content-Type": "application/json",
      "Cache-Control": "private, no-store",
      "Content-Disposition": 'attachment; filename="delt-data.json"',
    } });
  } catch (e) {
    return serverError("account export", e);
  }
}

// DELETE /api/account  { removeLabels?: boolean }
// "Delete my data" (issue #9): the signed-in student's rows go from every table, DELT's Google
// access is revoked, and (if asked) the DELT labels are removed from their Gmail.
export async function DELETE(req: NextRequest) {
  const scope = await requestMailbox(req, true);
  if (scope.error) return scope.error;
  const { email } = scope.mailbox;
  const tooMany = limited(email, "account");
  if (tooMany) return tooMany;

  const body = await req.json().catch(() => ({}));
  const removeLabels = body?.removeLabels === true;
  const google = { accessToken: getAccessToken, removeLabels: removeDeltLabels, revoke: revokeGoogleToken };
  const { linked, id } = scope.mailbox;
  try {
    const claim = await db.rpc("begin_mailbox_removal", { p_owner: scope.owner, p_email: email, p_mailbox: linked ? id : null });
    // Campus accounts continue to work against a database that predates the optional pilot migration.
    if (claim.error && (linked || claim.error.code !== "PGRST202")) return serverError("begin mailbox removal", claim.error);
    if (!claim.error && !claim.data) {
      return NextResponse.json({ error: "Remove linked mailboxes before deleting your campus account." }, { status: 409 });
    }
    if (claim.error) {
      const report = await deleteStudentData(email, db as unknown as AccountDb, google, { removeLabels });
      await signOut({ redirect: false });
      return NextResponse.json({ ok: true, ...report });
    }

    let selected = db.from("users").select("refresh_token").eq("email", email).eq("mailbox_removing", true);
    selected = linked ? selected.eq("mailbox_id", id).eq("mailbox_owner", scope.owner) : selected.is("mailbox_id", null);
    const { data: grant, error } = await selected.maybeSingle();
    if (error) return serverError("look up mailbox for removal", error);
    const report = await removeGoogleAccess(grant?.refresh_token, google, removeLabels);
    if (linked && grant && !report.googleRevoked) {
      return NextResponse.json({ error: "Google access could not be revoked. Retry disconnecting this mailbox." }, { status: 502 });
    }
    // Foreign keys remove just this mailbox's data in the same transaction as the grant.
    let removing = db.from("users").delete().eq("email", email).eq("mailbox_removing", true);
    removing = linked ? removing.eq("mailbox_id", id).eq("mailbox_owner", scope.owner) : removing.is("mailbox_id", null);
    const { error: deleteError } = await removing;
    if (deleteError) return serverError("delete mailbox", deleteError);
    report.tables = STUDENT_TABLES.map(([table]) => table);
    if (!linked) await signOut({ redirect: false });
    return NextResponse.json({ ok: true, ...report });
  } catch (e) {
    return serverError("account delete", e);
  }
}
