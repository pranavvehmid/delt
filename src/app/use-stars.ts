"use client";

import { useEffect, useRef, useState } from "react";
import type { EmailRow } from "@/lib/supabase";
import { useMailboxFetch } from "./mailbox-selection";

/** Kept separate from the inbox pages so an old pin never moves the paging cursor. */
export function useStars(enabled: boolean, savedAt: number | null, lostAccess: (status: number) => void) {
  const mailboxFetch = useMailboxFetch();
  const [stars, setStars] = useState<EmailRow[] | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const request = useRef<AbortController | null>(null);
  const retry = () => setAttempt((n) => n + 1);

  useEffect(() => {
    if (!enabled) return;
    const ctl = new AbortController();
    request.current = ctl;
    setError(false);
    void (async () => {
      try {
        const r = await mailboxFetch("/api/emails?focus=starred", { signal: ctl.signal });
        if (!ctl.signal.aborted && (r.status === 401 || r.status === 403)) lostAccess(r.status);
        if (!r.ok) throw new Error("Couldn't load stars");
        const { emails } = await r.json();
        if (!ctl.signal.aborted) setStars(emails.filter((m: EmailRow) => m.starred));
      } catch {
        if (!ctl.signal.aborted) { setStars(null); setError(true); }
      }
    })();
    return () => ctl.abort();
  }, [enabled, savedAt, attempt, mailboxFetch, lostAccess]);

  function saved(mail: EmailRow, starred: boolean) {
    request.current?.abort();
    setStars((rows) => {
      if (!rows) return rows;
      const others = rows.filter((m) => m.id !== mail.id);
      return starred ? [...others, { ...mail, starred }] : others;
    });
    retry();
  }

  return { stars, setStars, saved, retry, error };
}
