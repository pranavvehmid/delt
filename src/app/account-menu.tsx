"use client";

// The avatar button and its menu. Esc or a click/tab outside closes it (#8).
import { useEffect, useRef, useState } from "react";
import { initials } from "@/lib/inbox";
import { mailboxUrl } from "./mailbox-selection";
import type { Mailbox } from "@/lib/mailboxes";
import { clearOffline } from "@/lib/offline";

type Props = { mailboxPath?: string; activeMailbox?: string; mailboxes?: Mailbox[]; linked?: boolean; name: string; email: string; signOutAction: () => Promise<void>; onSettings: (section?: "data" | "rules") => void; onCommands: () => void };

export default function AccountMenu({ mailboxPath = "/", activeMailbox, mailboxes, linked, name, email, signOutAction, onSettings, onCommands }: Props) {
  const [menu, setMenu] = useState(false);
  const acct = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    acct.current?.querySelector<HTMLElement>(".menu-item")?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setMenu(false);
      acct.current?.querySelector<HTMLElement>(".avatar")?.focus();
    };
    const out = (e: Event) => !acct.current?.contains(e.target as Node) && setMenu(false);
    document.addEventListener("keydown", key);
    document.addEventListener("pointerdown", out);
    document.addEventListener("focusin", out);
    return () => {
      document.removeEventListener("keydown", key);
      document.removeEventListener("pointerdown", out);
      document.removeEventListener("focusin", out);
    };
  }, [menu]);
  const settings = (section?: "data" | "rules") => {
    setMenu(false);
    onSettings(section);
  };

  return (
    <div className="acct" ref={acct}>
      <button className="avatar me" onClick={() => setMenu((m) => !m)} aria-label="Account" aria-expanded={menu} aria-controls="acct-menu">
        {initials(name)}
      </button>
      {menu && (
        <div className={mailboxes ? "menu mailbox-menu" : "menu"} id="acct-menu">
          <div className="menu-who">
            <b>{name}</b>
            {!mailboxes && <small>{email}</small>}
          </div>
          {mailboxes && (
            <>
              <div role="group" aria-label="Switch mailbox">
                {mailboxes.map((mailbox) => (
                  <a key={mailbox.id} href={mailboxUrl(mailboxPath, mailbox.id)} className="menu-item mailbox-choice"
                    aria-current={activeMailbox === mailbox.id ? "page" : undefined}>
                    <span>{mailbox.email}</span>
                    {activeMailbox === mailbox.id && <span aria-hidden="true">✓</span>}
                  </a>
                ))}
              </div>
              <form action="/api/mailboxes/connect" method="post">
                <button className="menu-item">Connect Gmail</button>
              </form>
              <hr className="menu-sep" />
            </>
          )}
          <button className="menu-item" onClick={() => settings()}>
            Settings
          </button>
          <button className="menu-item" onClick={() => settings("rules")}>
            Sorting rules
          </button>
          <button className="menu-item" aria-keyshortcuts="Control+K Meta+K" onClick={() => { setMenu(false); onCommands(); }}>
            Commands
          </button>
          <a className="menu-item" href={`https://mail.google.com/mail/?authuser=${encodeURIComponent(email)}`} target="_blank" rel="noreferrer">
            Open Gmail ↗
          </a>
          {/* #53: everyday items, then signing out, then the one that can't be undone, kept apart */}
          <hr className="menu-sep" />
          <form action={async () => {
            if (mailboxes) {
              try {
                const worker = await navigator.serviceWorker?.getRegistration("/");
                await (await worker?.pushManager.getSubscription())?.unsubscribe();
              } catch {}
            }
            await clearOffline();
            try { localStorage.setItem("delt-signed-out", String(Date.now())); } catch {}
            await signOutAction();
          }}>
            <button className="menu-item">Sign out</button>
          </form>
          <hr className="menu-sep" />
          <button className="menu-item danger" onClick={() => settings("data")}>
            {linked ? "Disconnect mailbox" : "Delete my data"}
          </button>
        </div>
      )}
    </div>
  );
}
