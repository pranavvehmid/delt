"use client";

// Settings sheet: phone notifications (#6), AI sorting key (#3), help links (#1),
// and deleting everything DELT keeps about you (#9).
import { useMailboxFetch } from "./mailbox-selection";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useDialog } from "./use-dialog";
import PushSetting from "./settings-push";
import AiSetting from "./settings-ai";
import { clearOffline, clearMailboxOffline } from "@/lib/offline";
import { pileLabel, type SenderRule } from "@/lib/inbox";
import { KEY, parsePrefs } from "@/lib/prefs";

const REPO = "https://github.com/pranavvehmid/delt";

export default function Settings({ open, onClose, onToast, section, email, linked = false }: { email: string; linked?: boolean; open: boolean; onClose: () => void; onToast: (t: string) => void; section?: "data" | "rules" }) {
  const mailboxFetch = useMailboxFetch();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [dropLabels, setDropLabels] = useState(true);
  const [deleting, setDeleting] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const box = useRef<HTMLElement>(null);
  const dataBlock = useRef<HTMLDivElement>(null);
  const rulesBlock = useRef<HTMLDivElement>(null);
  const [rules, setRules] = useState<SenderRule[] | null>(null);
  useDialog(box, open, onClose);

  const loadRules = useCallback(async () => {
    const r = await mailboxFetch("/api/rules");
    setRules(r.ok ? (await r.json()).rules ?? [] : []);
  }, [mailboxFetch]);
  async function forget(rule: SenderRule) {
    setRules((l) => l?.filter((x) => x.from !== rule.from) ?? null);
    const r = await mailboxFetch(`/api/rules?from=${encodeURIComponent(rule.from)}`, { method: "DELETE" });
    if (!r.ok) {
      onToast("Couldn't remove that rule");
      return loadRules();
    }
    onToast(`DELT will sort mail from ${rule.name} by itself again`);
  }

  useEffect(() => {
    if (!open) return;
    loadRules();
    setConfirmDelete(false);
    if (section) requestAnimationFrame(() => (section === "data" ? dataBlock : rulesBlock).current?.scrollIntoView({ block: "center" }));
  }, [open, loadRules, section]);

  async function downloadData() {
    setDownloading(true);
    try {
      const response = await mailboxFetch("/api/account", { cache: "no-store" });
      if (!response.ok) throw new Error("Export failed");
      const data = await response.json();
      try {
        data.thisDevice = parsePrefs(localStorage.getItem(KEY), {
          look: localStorage.getItem("delt-look"), theme: localStorage.getItem("delt-theme"),
        });
      } catch {}
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = "delt-data.json";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch {
      onToast("Couldn't download your data. Try again in a minute.");
    } finally {
      setDownloading(false);
    }
  }

  async function deleteEverything() {
    setDeleting(true);
    const r = await mailboxFetch("/api/account", { method: "DELETE", body: JSON.stringify({ removeLabels: dropLabels }) });
    if (!r.ok) {
      setDeleting(false);
      const result = await r.json().catch(() => null);
      return onToast(result?.error ?? "Couldn't delete. Try again in a minute.");
    }
    if (linked) {
      clearMailboxOffline(email);
      location.href = "/";
    } else {
      await clearOffline();
      location.href = "/?deleted=1";
    }
  }

  if (!open) return null;
  return createPortal(
    <>
      <div className="veil" onClick={onClose} />
      <section className="sheet settings" role="dialog" aria-modal="true" aria-labelledby="set-title" ref={box}>
        <div className="sheet-grip" aria-hidden="true" />
        <header className="sheet-head">
          <h2 id="set-title" tabIndex={-1} data-autofocus>
            Settings
          </h2>
          <button className="link" onClick={onClose}>
            Done
          </button>
        </header>

        <PushSetting onToast={onToast} />
        {linked ? <p className="set-block muted">This mailbox uses rules-only sorting.</p> : <AiSetting onToast={onToast} />}

        <div className="set-block" ref={rulesBlock}>
          <b>Your sorting rules</b>
          <small className="muted">When you move a mail to another pile, DELT sends that sender&apos;s new mail there too.</small>
          {rules === null ? (
            <small className="muted">…</small>
          ) : rules.length === 0 ? (
            <small className="muted">None yet.</small>
          ) : (
            <ul className="rules">
              {rules.map((r) => (
                <li key={r.from}>
                  <span className="ell">
                    <b className="ell">{r.name}</b>
                    <small className="muted ell">{r.from}</small>
                  </span>
                  <span className={`rule-pile p-${r.priority}`}>{pileLabel(r.priority)}</span>
                  <button className="pillbtn" onClick={() => forget(r)} aria-label={`Remove rule: mail from ${r.name} goes to ${pileLabel(r.priority)}`}>
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="set-block">
          <b>Help</b>
          <a className="set-link" href={`${REPO}/issues/new?template=bug.md&labels=bug`} target="_blank" rel="noreferrer">
            Report a problem ↗
          </a>
          <a className="set-link" href={`${REPO}/issues/1`} target="_blank" rel="noreferrer">
            Help test DELT ↗
          </a>
          <a className="set-link" href={REPO} target="_blank" rel="noreferrer">
            Source code ↗
          </a>
          <a className="set-link" href="/privacy">
            Privacy ↗
          </a>
        </div>

        <div className="set-block danger" ref={dataBlock}>
          <b>Your data</b>
          <small className="muted">
            {linked
              ? `Disconnect ${email} to remove its saved previews, settings and Google access. Mail stays in Gmail.`
              : "Deleting your DELT data removes your saved previews and Google access, and signs you out. Mail stays in Gmail."}
          </small>
          <button className="pillbtn" onClick={downloadData} disabled={downloading}>
            {downloading ? "Preparing download…" : linked ? "Download mailbox data" : "Download my data"}
          </button>
          {!confirmDelete ? (
            <button className="pillbtn" onClick={() => setConfirmDelete(true)}>
              {linked ? "Disconnect mailbox" : "Delete my data"}
            </button>
          ) : (
            <div className="confirm" role="group" aria-label="Confirm delete">
              <label className="check">
                <input type="checkbox" checked={dropLabels} onChange={(e) => setDropLabels(e.target.checked)} />
                Also remove the DELT labels from Gmail
              </label>
              <p>This can&apos;t be undone.</p>
              <div>
                <button className="pillbtn on" onClick={deleteEverything} disabled={deleting}>
                  {deleting ? "Removing…" : linked ? "Disconnect and delete data" : "Delete everything"}
                </button>
                <button className="pillbtn" onClick={() => setConfirmDelete(false)} disabled={deleting}>
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      </section>
    </>,
    document.body,
  );
}
