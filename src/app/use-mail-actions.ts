"use client";

// Changes to mail: shown on screen at once, then saved and mirrored to Gmail, with Undo.
import { useMailboxFetch } from "./mailbox-selection";
import { useRef, type Dispatch, type SetStateAction } from "react";
import type { EmailRow, Priority } from "@/lib/supabase";
import { cleanSender, pileLabel } from "@/lib/inbox";
import type { ToastMsg } from "./toast";

export type Patch = { read?: boolean; is_done?: boolean; priority?: Priority; teach?: boolean; deadline?: null };

type Lists = {
  mails: EmailRow[] | null;
  hits: EmailRow[] | null;
  stars: EmailRow[] | null;
  setStars: Dispatch<SetStateAction<EmailRow[] | null>>;
  saved: (mail: EmailRow, starred: boolean) => void;
  due: EmailRow[];
  setMails: Dispatch<SetStateAction<EmailRow[] | null>>;
  setHits: Dispatch<SetStateAction<EmailRow[] | null>>;
  setDue: Dispatch<SetStateAction<EmailRow[]>>;
  offline: boolean;
  load: () => Promise<boolean>;
  lostAccess: (status: number) => void;
  setAiConsent: (c: boolean | null) => void;
  say: (t: ToastMsg) => void;
};

export function apply(m: EmailRow, p: Patch): EmailRow {
  return {
    ...m,
    ...(p.read !== undefined ? { unread: !p.read } : {}),
    ...(p.is_done !== undefined ? { is_done: p.is_done } : {}),
    ...(p.priority ? { priority: p.priority, user_corrected: p.teach !== false } : {}),
    ...(p.deadline === null ? { deadline: null } : {}),
  };
}

export function useMailActions({ mails, hits, due, stars, setStars, saved, load, lostAccess, setMails, setHits, setDue, offline, setAiConsent, say }: Lists) {
  const mailboxFetch = useMailboxFetch();
  const savingStars = useRef(new Set<string>());
  const findMail = (id: string) => mails?.find((m) => m.id === id) ?? hits?.find((m) => m.id === id) ?? stars?.find((m) => m.id === id) ?? due.find((m) => m.id === id) ?? null;
  const updateAll = (fn: (m: EmailRow) => EmailRow) => {
    setMails((l) => l?.map(fn) ?? null);
    setHits((l) => l?.map(fn) ?? null);
    setDue((l) => l.map(fn));
    setStars((l) => l?.map(fn) ?? null);
  };
  const blockedOffline = () => {
    if (!offline) return false;
    say({ text: "You're offline. Changes are paused until you're back online." });
    return true;
  };

  async function toggleStar(mail: EmailRow) {
    if (blockedOffline() || savingStars.current.has(mail.id)) return;
    const starred = !mail.starred;
    savingStars.current.add(mail.id);
    try {
      const r = await mailboxFetch("/api/emails", {
        method: "PATCH", body: JSON.stringify({ id: mail.id, starred }),
      });
      if (r.status === 401 || r.status === 403) lostAccess(r.status);
      if (r.status === 404) {
        const remaining = (rows: EmailRow[]) => rows.filter((m) => m.id !== mail.id);
        setMails((rows) => rows && remaining(rows));
        setHits((rows) => rows && remaining(rows));
        setDue(remaining);
        saved(mail, false);
        void load();
        say({ text: "That email is no longer available." });
        return;
      }
      if (!r.ok) throw new Error("Star was not saved");
      updateAll((m) => m.id === mail.id ? { ...m, starred } : m);
      saved(mail, starred);
      say({ text: starred ? "Email starred" : "Star removed" });
    } catch {
      say({ text: "Couldn't save that star. Try again." });
    } finally {
      savingStars.current.delete(mail.id);
    }
  }

  function patch(id: string, p: Patch, quiet = false) {
    if (blockedOffline()) return;
    const before = findMail(id);
    updateAll((m) => (m.id === id ? apply(m, p) : m));
    // #231: if the server doesn't take it, put the mail back the way it was and say so
    const failed = () => {
      if (before) updateAll((m) => (m.id === id ? { ...m, unread: before.unread, is_done: before.is_done, priority: before.priority, user_corrected: before.user_corrected, deadline: before.deadline } : m));
      say({ text: "Couldn't save that change. It's back as it was." });
    };
    mailboxFetch("/api/emails", { method: "PATCH", body: JSON.stringify({ id, ...p }) })
      .then(async (r) => {
        if (!r.ok) return failed();
        // #111: saved in DELT but not in Gmail. Piles are retried by sync; a read change would be
        // undone by the next sync, so that one is worth saying
        if (p.read !== undefined && (await r.json().catch(() => ({})))?.gmail === false) say({ text: "Gmail didn't update. Try again in a moment." });
      })
      .catch(failed);
    if (quiet || !before) return;
    const undo = () => {
      if (p.deadline === null) {
        // put the removed deadline back
        updateAll((m) => (m.id === id ? { ...m, deadline: before.deadline } : m));
        void mailboxFetch("/api/emails", { method: "PATCH", body: JSON.stringify({ id, deadline: before.deadline }) });
        return;
      }
      patch(id, { read: p.read !== undefined ? !before.unread : undefined, is_done: p.is_done !== undefined ? before.is_done : undefined, priority: p.priority ? before.priority : undefined }, true);
    };
    // Moving a mail also teaches DELT where that sender's mail goes: say so, and offer a one-off move (#46).
    if (p.priority && p.teach !== false) {
      const sender = cleanSender(before.from_name);
      const to = pileLabel(p.priority);
      return say({
        text: `Moved to ${to}. New mail from ${sender} will go there too.`,
        undo,
        alt: { label: "Just this one", run: () => {
          patch(id, { priority: p.priority, teach: false }, true);
          say({ text: `Moved to ${to}, no rule for ${sender}` });
        } },
      });
    }
    const text =
      p.deadline === null ? "Deadline removed" : p.priority ? `Moved to ${pileLabel(p.priority)}` : p.is_done !== undefined ? (p.is_done ? "Marked done" : "Not done") : p.read ? "Marked read" : "Marked unread";
    say({ text, undo });
  }

  async function markAllRead(ids: string[]) {
    if (blockedOffline()) return;
    const set = new Set(ids);
    updateAll((m) => (set.has(m.id) ? { ...m, unread: false } : m));
    // Undo puts back exactly these, in DELT and in Gmail (#47)
    const undo = () => {
      updateAll((m) => (set.has(m.id) ? { ...m, unread: true } : m));
      mailboxFetch("/api/emails/bulk", { method: "POST", body: JSON.stringify({ ids, read: false }) }).then((r) => !r.ok && say({ text: "Couldn't update Gmail" }));
    };
    say({ text: `${ids.length} marked read`, undo });
    const r = await mailboxFetch("/api/emails/bulk", { method: "POST", body: JSON.stringify({ ids, read: true }) }).catch(() => null);
    if (!r?.ok) {
      // #231: nothing was saved: show them unread again
      updateAll((m) => (set.has(m.id) ? { ...m, unread: true } : m));
      say({ text: "Couldn't mark them read. Try again." });
    }
  }

  async function answerAi(consent: boolean) {
    setAiConsent(consent);
    say({ text: consent ? "AI sorting on. Change it in Settings." : "Rules only. Change it in Settings." });
    const r = await mailboxFetch("/api/settings/ai", { method: "POST", body: JSON.stringify({ consent }) });
    if (!r.ok) setAiConsent(null);
  }

  return { findMail, patch, toggleStar, markAllRead, answerAi };
}
