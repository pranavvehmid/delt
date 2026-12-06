"use client";

// DELT v2: one inbox with every mail (colour tag = pile), and a Deadlines tab.
// Tap a mail to read it full screen. Swipe right = read/unread, left = done.
// See docs/DESIGN.md for why it works this way. The parts live in their own files:
// use-mail (loading), use-sync (checking Gmail), use-mail-actions (changes + undo),
// use-screen (route, screen size, gestures), inbox-list / deadlines-list (the two tabs).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { EmailRow } from "@/lib/supabase";
import { BUCKETS, cleanSubject, ago, deadlineBuckets, filterMail, groupByDay, mergeMore, needsYou, openDeadlines, pileCounts } from "@/lib/inbox";
import MailView from "./mail-view";
import Appearance from "./appearance";
import { useCanHover, useLook } from "./use-look";
import Settings from "./settings";
import Welcome from "./welcome";
import { transition } from "./motion";
import AccountMenu from "./account-menu";
import CommandPalette from "./command-palette";
import Banners from "./banners";
import DeadlinesList from "./deadlines-list";
import Overview from "./overview";
import { LoadError } from "./list-states";
import InboxList, { SearchBox, SearchIcon, type Filters } from "./inbox-list";
import type { RowActions } from "./mail-row";
import { TabBar, TopTabs } from "./tabs";
import { Toast, useToast } from "./toast";
import { useStars } from "./use-stars";
import { useMail, useSearch } from "./use-mail";
import { useMailActions, type Patch } from "./use-mail-actions";
import { PULL_AT, goTab, restoreScroll, usePullToRefresh, useRoute, useSwipeHint, useWide } from "./use-screen";
import { useNow, useSync } from "./use-sync";
import { MailboxSelection } from "./mailbox-selection";
import type { Mailbox } from "@/lib/mailboxes";

type Props = {
  email: string;
  name: string;
  mailboxId?: string;
  mailboxes?: Mailbox[];
  linked?: boolean;
  linkFailed?: boolean;
  mailboxPath?: string;
  signOutAction: () => Promise<void>;
  signInAction?: () => Promise<void>;
};

export default function InboxApp(props: Props) {
  return <MailboxSelection.Provider value={props.mailboxId}><MailboxInbox key={props.mailboxId ?? props.email} {...props} /></MailboxSelection.Provider>;
}

function MailboxInbox({ email, name, mailboxId, mailboxes, linked = false, linkFailed, mailboxPath, signOutAction, signInAction }: Props) {
  const pilot = !!mailboxes;
  const storageMailbox = pilot ? mailboxId : undefined;
  const [toast, setToast] = useToast();
  const data = useMail(email, !mailboxes);
  const { mails, due, offline, load, setReauth, setOffline, loadError } = data;
  const accessLost = data.mailboxUnavailable || (pilot && data.signedOut);
  const starData = useStars(mails !== null && !offline && !accessLost && !data.signedOut, data.savedAt, data.lostAccess);
  const stars = accessLost ? null : starData.stars;
  const starFilterKey = `delt-starred:${mailboxId ?? email.toLowerCase()}`;
  const [filters, setFiltersState] = useState<Filters>({ pile: "all", unreadOnly: false, starredOnly: false, query: "" });
  const setFilters = useCallback((f: Partial<Filters>) => setFiltersState((s) => ({ ...s, ...f })), []);
  const { pile, unreadOnly, starredOnly, query } = filters;
  const { hits, setHits, searching } = useSearch(starredOnly ? "" : query);
  const { sync, syncing, syncedAt, backlog } = useSync({ load, setReauth, setOffline, say: setToast, storageMailbox });
  const now = useNow();
  const route = useRoute(storageMailbox);
  useEffect(() => {
    if (!pilot) return;
    const restored = (e: PageTransitionEvent) => { if (e.persisted) location.reload(); };
    const signedOut = (e: StorageEvent) => { if (e.key === "delt-signed-out") location.replace("/"); };
    window.addEventListener("pageshow", restored);
    window.addEventListener("storage", signedOut);
    return () => {
      window.removeEventListener("pageshow", restored);
      window.removeEventListener("storage", signedOut);
    };
  }, [pilot]);
  const wide = useWide();
  const [swipeHint, dismissSwipeHint] = useSwipeHint();
  const look = useLook();
  const canHover = useCanHover();
  const [settingsSection, setSettingsSection] = useState<"data" | "rules" | undefined>();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [commandsOpen, setCommandsOpen] = useState(false);
  const openCommands = useCallback(() => setCommandsOpen(true), []);
  const [searchOpen, setSearchOpen] = useState(false); // #102: phones only
  const { findMail, patch, toggleStar, markAllRead, answerAi } = useMailActions({ ...data, ...starData, stars, hits: accessLost ? null : hits, setHits, say: setToast });

  const loudSync = useCallback(() => sync(true), [sync]);
  const pull = usePullToRefresh(!route.mailId && route.tab === "inbox", loudSync);

  // ---------- opening and closing a mail ----------
  const openedFrom = useRef<string | null>(null);
  const openMail = (m: EmailRow, step = false) => {
    openedFrom.current = m.id;
    sessionStorage.setItem(storageMailbox ? `delt-tab:${storageMailbox}` : "delt-tab", route.tab);
    // stepping to the next/previous mail replaces the entry, so Back still returns to the list (#49)
    // #196: in the laptop pane, switching from one open mail to another replaces the entry too,
    // so Back leaves the mail instead of walking through every one you opened
    if (step || (wide && route.mailId)) location.replace(`#/mail/${encodeURIComponent(m.id)}`);
    else location.hash = `#/mail/${encodeURIComponent(m.id)}`;
    if (m.unread) patch(m.id, { read: true }, true);
  };
  // On a phone, closing goes Back (so the phone's Back button and ours agree). In the wide-screen
  // pane you may have clicked through several mails, so closing goes straight to the list (#48).
  const closeMail = () => (!wide && history.length > 1 && route.mailId ? history.back() : (location.hash = `#/${route.tab}`));

  // Row handlers that never change identity, so a tap re-renders only the row that changed (#20)
  const act = useRef<{ openMail: (m: EmailRow) => void; patch: (id: string, p: Patch) => void; toggleStar: (m: EmailRow) => Promise<void>; learned: () => void } | null>(null);
  act.current = { openMail, toggleStar, patch: (id, p) => patch(id, p), learned: () => swipeHint && dismissSwipeHint() };
  const rowActions = useMemo<RowActions>(
    () => ({
      star: (m) => act.current?.toggleStar(m),
      open: (m) => act.current?.openMail(m),
      read: (m) => (act.current?.patch(m.id, { read: m.unread }), act.current?.learned()),
      done: (m) => (act.current?.patch(m.id, { is_done: !m.is_done }), act.current?.learned()),
    }),
    [],
  );

  // ---------- what's shown ----------
  const all = useMemo(() => mails ?? [], [mails]);
  const counts = useMemo(() => pileCounts(all), [all]);
  // #211: the badge says something needs you: unread Urgent and Priority only, not promotions
  const badge = counts.very_important.unread + counts.priority.unread;
  const visibleHits = accessLost ? null : hits;
  const matches = useMemo(() => visibleHits ? mergeMore(all, visibleHits) : all, [all, visibleHits]);
  const savedStars = useMemo(() => stars ?? matches.filter((m) => m.starred), [stars, matches]);
  const showPins = pile === "all" && !starredOnly && !query.trim();
  const references = useMemo(() => showPins
    ? filterMail(savedStars, filters).slice(0, 3) : [], [showPins, savedStars, filters]);
  const shown = useMemo(() => {
    if (starredOnly) return filterMail(savedStars, filters);
    // Search and paged inbox responses can predate a confirmed star change.
    const ids = stars && new Set(stars.map((m) => m.id));
    const rows = ids ? matches.map((m) => !!m.starred === ids.has(m.id) ? m : { ...m, starred: ids.has(m.id) }) : matches;
    return filterMail(mergeMore(references, rows), filters);
  }, [matches, stars, savedStars, starredOnly, filters, references]);
  const filterCounts = useMemo(() => starredOnly ? pileCounts(savedStars) : counts, [counts, starredOnly, savedStars]);
  const belowPins = useMemo(() => {
    const ids = new Set(references.map((m) => m.id));
    return references.length ? shown.filter((m) => !ids.has(m.id)) : shown;
  }, [references, shown]);
  const pinned = useMemo(() => showPins ? needsYou(belowPins, now) : [], [showPins, belowPins, now]);
  const rest = useMemo(() => {
    const ids = new Set(pinned.map((m) => m.id));
    return pinned.length ? belowPins.filter((m) => !ids.has(m.id)) : belowPins;
  }, [belowPins, pinned]);
  const days = useMemo(() => groupByDay(rest, now), [rest, now]);
  // #230: the pile and "Unread only" are kept on this device, the search for this visit
  const filtersLoaded = useRef(false);
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(`delt-filters${storageMailbox ? ":" + storageMailbox : ""}`) || "{}");
      const query = sessionStorage.getItem(`delt-query${storageMailbox ? ":" + storageMailbox : ""}`) || "";
      setFilters({ ...(["all", "very_important", "priority", "later", "noise"].includes(saved.pile) ? { pile: saved.pile } : {}), unreadOnly: saved.unreadOnly === true, starredOnly: localStorage.getItem(starFilterKey) === "1", query });
    } catch {}
    filtersLoaded.current = true;
  }, [setFilters, storageMailbox, starFilterKey]);
  useEffect(() => {
    if (!filtersLoaded.current) return;
    try {
      localStorage.setItem(starFilterKey, filters.starredOnly ? "1" : "0");
      localStorage.setItem(`delt-filters${storageMailbox ? ":" + storageMailbox : ""}`, JSON.stringify({ pile: filters.pile, unreadOnly: filters.unreadOnly }));
      sessionStorage.setItem(`delt-query${storageMailbox ? ":" + storageMailbox : ""}`, filters.query);
    } catch {}
  }, [filters, storageMailbox, starFilterKey]);
  // #197: coming back to a tab returns to where you were on it
  const firstTab = useRef(true);
  useEffect(() => {
    if (firstTab.current) return void (firstTab.current = false);
    restoreScroll(route.tab, storageMailbox);
  }, [route.tab, storageMailbox]);
  // #221: play the Grid entrance once per local day, when there is mail to show.
  const gridIntroPlayed = useRef(false);
  const hasMail = shown.length > 0;
  useEffect(() => {
    if (look !== "grid" || route.tab !== "inbox" || !hasMail || gridIntroPlayed.current ||
        window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const day = new Date().toDateString();
    try {
      if (localStorage.getItem("delt-grid-intro-day") === day) return;
      localStorage.setItem("delt-grid-intro-day", day);
    } catch {}
    gridIntroPlayed.current = true;
    const root = document.documentElement;
    root.classList.add("grid-intro");
    const stop = () => root.classList.remove("grid-intro");
    const timer = setTimeout(stop, 850);
    return () => {
      clearTimeout(timer);
      stop();
    };
  }, [hasMail, look, route.tab]);
  // Grid look: each row's place in the list (P1 is the leader)
  const posOf = useMemo(() => new Map([...references, ...pinned, ...rest].map((m, i) => [m.id, i + 1])), [references, pinned, rest]);
  const buckets = useMemo(() => deadlineBuckets(mergeMore(all, due), now), [all, due, now]);
  const dueCount = openDeadlines(buckets);
  // the overview counts what needs you across all mail, whatever filter the list has
  const needsAll = useMemo(() => needsYou(all, now), [all, now]);
  const open = route.mailId ? findMail(route.mailId) : null;
  const order = route.tab === "deadlines" ? BUCKETS.flatMap((b) => buckets[b]) : [...references, ...pinned, ...rest];
  const at = route.mailId ? order.findIndex((m) => m.id === route.mailId) : -1;
  const openSettings = (section?: "data" | "rules") => {
    setSettingsSection(section);
    transition(() => setSettingsOpen(true));
  };
  // #223: the browser tab says what's waiting, or which mail is open
  useEffect(() => {
    const waiting = needsAll.filter((m) => m.unread).length;
    document.title = open ? `${cleanSubject(open.subject)} · DELT` : waiting ? `(${waiting}) DELT` : "DELT";
  }, [open, needsAll]);
  // #102: on a phone search waits behind this button, so the list starts higher
  const searchButton = (
    <button
      className="iconbtn searchbtn"
      aria-label="Search mail"
      aria-expanded={searchOpen || !!query}
      onClick={() => {
        if (route.tab !== "inbox") goTab("inbox", storageMailbox);
        setSearchOpen(true);
        document.getElementById("search")?.focus();
      }}
    >
      <SearchIcon />
    </button>
  );
  function searchFromCommands(q?: string) {
    if (q !== undefined) setFilters({ query: q, pile: "all", unreadOnly: false });
    if (route.tab !== "inbox" || route.mailId) goTab("inbox", storageMailbox);
    setSearchOpen(true);
    requestAnimationFrame(() => requestAnimationFrame(() => document.querySelector<HTMLInputElement>('input[aria-label="Search mail"]')?.focus()));
  }
  // #236: keyboard users reach the list or the open mail without tabbing through everything before it
  const focusList = () => {
    const rows = document.querySelector("main.page");
    const current = route.mailId ? rows?.querySelector<HTMLElement>(`[data-mail="${CSS.escape(route.mailId)}"] .row-main`) : null;
    (current ?? rows?.querySelector<HTMLElement>(".row-main") ?? rows?.querySelector<HTMLElement>("button, a[href], input"))?.focus();
  };
  const focusMail = () => document.getElementById("mv-title")?.focus();
  // F6 moves between the list and the open mail in the laptop's split view, as in desktop mail apps
  useEffect(() => {
    if (!wide || !route.mailId) return;
    const k = (e: KeyboardEvent) => {
      if (e.key !== "F6" || e.defaultPrevented || document.querySelector('[aria-modal="true"]')) return;
      e.preventDefault();
      if (document.activeElement?.closest(".mailview")) focusList();
      else focusMail();
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  });
  const gmailHome = `https://mail.google.com/mail/?authuser=${encodeURIComponent(email)}`;
  const { syncProblem } = data;

  return (
    <div className={`shell ${wide ? "reading" : ""} ${swipeHint ? "hinting" : ""}`}>
      {/* #236: the first Tab stops; hidden until focused */}
      <div className="skips">
        <button onClick={focusList}>Skip to {route.tab === "deadlines" ? "deadlines" : "mail list"}</button>
        {wide && route.mailId && <button onClick={focusMail}>Skip to open mail</button>}
      </div>
      <header className="appbar">
        <a href="#/inbox" className="logo" onClick={() => goTab("inbox", storageMailbox)} aria-label="DELT inbox">
          <span>DELT</span>
          <i />
        </a>
        {/* #76: on wide screens the bar spans the window and holds the sections and search */}
        {wide && <TopTabs mailbox={storageMailbox} tab={route.tab} unread={badge} dueCount={dueCount} />}
        {wide && (
          <SearchBox
            query={query}
            onChange={(q) => {
              setFilters({ query: q });
              if (route.tab !== "inbox") goTab("inbox", storageMailbox);
            }}
          />
        )}
        <button className={`sync ${syncProblem && !syncing ? "warn" : ""}`} onClick={() => sync(true)} disabled={syncing} title={syncProblem ? `${syncProblem}. Tap to try again.` : "Check for new mail"}>
          <span className={syncing ? "spin" : ""} aria-hidden="true">↻</span>
          <span className="lights" aria-hidden="true">
            <i />
            <i />
            <i />
            <i />
            <i />
          </span>
          <span>{backlog > 0 ? "Bringing in older mail…" : syncing ? "Checking…" : syncProblem ? "Last check had a problem" : syncedAt ? `Updated ${ago(syncedAt, now)}` : "Check for mail"}</span>
        </button>
        <div className="appbar-r">
          {!wide && look !== "minimal" && searchButton}
          <Appearance />
          <AccountMenu mailboxPath={mailboxPath} activeMailbox={mailboxId} mailboxes={mailboxes} linked={linked} name={name} email={email} signOutAction={signOutAction} onSettings={openSettings} onCommands={openCommands} />
        </div>
      </header>

      {linkFailed && <p className="note" role="alert">Gmail couldn&apos;t be connected. Use an approved account and allow mailbox access.</p>}
      {pilot && <p className="mailbox-active">Mailbox <strong>{email}</strong></p>}
      <Banners mailboxUnavailable={data.mailboxUnavailable} reconnect={linked ? `/api/mailboxes/connect?reauth=${mailboxId}` : undefined} aiConsent={data.aiConsent} onAnswerAi={answerAi} offline={offline} savedAt={data.savedAt} now={now} reauth={data.reauth} signedOut={data.signedOut} signInAction={signInAction} />

      {pull > 0 && (
        <div className="pull" style={{ height: pull }} aria-hidden="true">
          <span>{pull >= PULL_AT ? "Release to check for mail" : "Pull to check for mail"}</span>
        </div>
      )}
      {/* #102: Minimal's top bar is full (its status text is in spaced capitals), but its section titles leave room
          for search; Glyph (no titles on a phone) and Grid (titles fill the row) keep it in the top bar */}
      {!wide && (look !== "minimal" ? (
        <TopTabs mailbox={storageMailbox} tab={route.tab} unread={badge} dueCount={dueCount} />
      ) : (
        <div className="mastrow">
          <TopTabs mailbox={storageMailbox} tab={route.tab} unread={badge} dueCount={dueCount} />
          {searchButton}
        </div>
      ))}

      {mails === null && loadError && (
        <main className="page">
          <LoadError onRetry={() => void load()} />
        </main>
      )}
      {route.tab === "inbox" && !(mails === null && loadError) && (
        <InboxList
          key="inbox"
          filters={filters}
          setFilters={setFilters}
          loaded={mails !== null && (!starredOnly || stars !== null || offline || data.signedOut || accessLost)}
          retryFocus={!offline && !accessLost && starData.error ? starData.retry : null}
          offline={offline}
          references={references}
          total={all.length}
          shown={shown}
          pinned={pinned}
          days={days}
          counts={filterCounts}
          posOf={posOf}
          searching={searching}
          more={!starredOnly && data.more}
          loadingOlder={data.loadingOlder}
          loadOlder={data.loadOlder}
          onMarkAllRead={markAllRead}
          swipeHint={swipeHint}
          dismissSwipeHint={dismissSwipeHint}
          rowActions={rowActions}
          currentId={route.mailId}
          now={now}
          look={look}
          hover={canHover}
          searchInBar={wide}
          searchOpen={searchOpen}
          onCloseSearch={() => setSearchOpen(false)}
        />
      )}
      {route.tab === "deadlines" && !(mails === null && loadError) && <DeadlinesList key="deadlines" loaded={mails !== null} buckets={buckets} now={now} onOpen={(m) => openMail(m)} onPatch={(id, p) => patch(id, p)} />}

      <TabBar mailbox={storageMailbox} tab={route.tab} unread={badge} dueCount={dueCount} />

      {/* #68: on a wide screen the list keeps its column and the space beside it waits for a mail */}
      {wide && !route.mailId && (
        <Overview
          unread={counts.all.unread}
          needs={needsAll}
          dueThisWeek={dueCount}
          next={BUCKETS.flatMap((b) => (b === "Done" ? [] : buckets[b]))[0] ?? null}
          now={now}
          onOpen={(m) => openMail(m)}
        />
      )}
      {route.mailId && !accessLost && (
        <MailView
          pane={wide}
          onStep={(dir) => {
            const to = at < 0 ? null : order[at + dir];
            if (to) openMail(to, true);
            return !!to;
          }}
          position={at < 0 ? null : { index: at, total: order.length }}
          id={route.mailId}
          row={open}
          now={now}
          gmailLink={open ? `${gmailHome}#all/${open.thread_id ?? open.id}` : gmailHome}
          onClose={closeMail}
          onPatch={(p) => patch(route.mailId!, p)}
          onReauth={() => setReauth(true)}
          onSessionLost={load}
          restoreFocus={() => (openedFrom.current ? document.querySelector<HTMLElement>(`[data-mail="${CSS.escape(openedFrom.current)}"] .row-main`) : null)}
        />
      )}

      <Welcome ready={mails !== null && mails.length > 0} />
      <Settings key={accessLost ? "no-access" : "active"} email={email} linked={linked} open={settingsOpen} section={settingsSection} onClose={() => transition(() => setSettingsOpen(false))} onToast={(text) => setToast({ text })} />
      <CommandPalette
        open={commandsOpen && !accessLost} onOpen={openCommands} onClose={() => setCommandsOpen(false)}
        mails={all} current={open} unreadOnly={unreadOnly} go={(tab) => goTab(tab, storageMailbox)} search={searchFromCommands}
        move={(priority) => { if (open) patch(open.id, { priority }); }}
        settings={openSettings}
        toggleUnread={() => { setFilters({ unreadOnly: !unreadOnly }); goTab("inbox", storageMailbox); }}
      />
      <Toast toast={toast} onClose={() => setToast(null)} />
    </div>
  );
}
