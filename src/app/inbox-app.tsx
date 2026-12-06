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
import InboxList, { SearchBox, type Filters } from "./inbox-list";
import type { RowActions } from "./mail-row";
import { TabBar, TopTabs } from "./tabs";
import { Toast, useToast } from "./toast";
import { useStars } from "./use-stars";
import { useMail, useSearch } from "./use-mail";
import { useMailActions, type Patch } from "./use-mail-actions";
import { PULL_AT, goTab, restoreScroll, usePullToRefresh, useRoute, useSwipeHint, useWide } from "./use-screen";
import { useNow, useSync } from "./use-sync";

type Props = { email: string; name: string; signOutAction: () => Promise<void>; signInAction?: () => Promise<void> };

export default function InboxApp(props: Props) {
  return <MailboxInbox key={props.email} {...props} />;
}

function MailboxInbox({ email, name, signOutAction, signInAction }: Props) {
  const [toast, setToast] = useToast();
  const data = useMail(email);
  const { mails, due, offline, load, setReauth, setOffline, loadError } = data;
  const lostAccess = useCallback(() => location.reload(), []);
  const starData = useStars(mails !== null && !offline, data.savedAt, lostAccess);
  const { stars } = starData;
  const starFilterKey = `delt-starred:${email.toLowerCase()}`;
  const [filters, setFiltersState] = useState<Filters>({ pile: "all", unreadOnly: false, starredOnly: false, query: "" });
  const setFilters = useCallback((f: Partial<Filters>) => setFiltersState((s) => ({ ...s, ...f })), []);
  const { pile, unreadOnly, starredOnly, query } = filters;
  const { hits, setHits, searching } = useSearch(starredOnly ? "" : query);
  const { sync, syncing, syncedAt, backlog } = useSync({ load, setReauth, setOffline, say: setToast });
  const now = useNow();
  const route = useRoute();
  const wide = useWide();
  const [swipeHint, dismissSwipeHint] = useSwipeHint();
  const look = useLook();
  const canHover = useCanHover();
  const [settingsSection, setSettingsSection] = useState<"data" | "rules" | undefined>();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [commandsOpen, setCommandsOpen] = useState(false);
  const openCommands = useCallback(() => setCommandsOpen(true), []);
  const { findMail, patch, toggleStar, markAllRead, answerAi } = useMailActions({ ...data, ...starData, lostAccess, hits, setHits, say: setToast });

  const loudSync = useCallback(() => sync(true), [sync]);
  const pull = usePullToRefresh(!route.mailId && route.tab === "inbox", loudSync);

  // ---------- opening and closing a mail ----------
  const openedFrom = useRef<string | null>(null);
  const openMail = (m: EmailRow, step = false) => {
    openedFrom.current = m.id;
    sessionStorage.setItem("delt-tab", route.tab);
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
  const matches = useMemo(() => hits ? mergeMore(all, hits) : all, [all, hits]);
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
      const saved = JSON.parse(localStorage.getItem("delt-filters") || "{}");
      const query = sessionStorage.getItem("delt-query") || "";
      setFilters({ ...(["all", "very_important", "priority", "later", "noise"].includes(saved.pile) ? { pile: saved.pile } : {}), unreadOnly: saved.unreadOnly === true, starredOnly: localStorage.getItem(starFilterKey) === "1", query });
    } catch {}
    filtersLoaded.current = true;
  }, [setFilters, starFilterKey]);
  useEffect(() => {
    if (!filtersLoaded.current) return;
    try {
      localStorage.setItem(starFilterKey, filters.starredOnly ? "1" : "0");
      localStorage.setItem("delt-filters", JSON.stringify({ pile: filters.pile, unreadOnly: filters.unreadOnly }));
      sessionStorage.setItem("delt-query", filters.query);
    } catch {}
  }, [filters, starFilterKey]);
  // #197: coming back to a tab returns to where you were on it
  const firstTab = useRef(true);
  useEffect(() => {
    if (firstTab.current) return void (firstTab.current = false);
    restoreScroll(route.tab);
  }, [route.tab]);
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
  function searchFromCommands(q?: string) {
    if (q !== undefined) setFilters({ query: q, pile: "all", unreadOnly: false });
    if (route.tab !== "inbox" || route.mailId) goTab("inbox");
    requestAnimationFrame(() => requestAnimationFrame(() => document.querySelector<HTMLInputElement>('input[aria-label="Search mail"]')?.focus()));
  }
  const gmailHome = `https://mail.google.com/mail/?authuser=${encodeURIComponent(email)}`;
  const { syncProblem } = data;

  return (
    <div className={`shell ${wide ? "reading" : ""} ${swipeHint ? "hinting" : ""}`}>
      <header className="appbar">
        <a href="#/inbox" className="logo" onClick={() => goTab("inbox")} aria-label="DELT inbox">
          <span>DELT</span>
          <i />
        </a>
        {/* #76: on wide screens the bar spans the window and holds the sections and search */}
        {wide && <TopTabs tab={route.tab} unread={badge} dueCount={dueCount} />}
        {wide && (
          <SearchBox
            query={query}
            onChange={(q) => {
              setFilters({ query: q });
              if (route.tab !== "inbox") goTab("inbox");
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
          <Appearance />
          <AccountMenu name={name} email={email} signOutAction={signOutAction} onSettings={openSettings} onCommands={openCommands} />
        </div>
      </header>

      <Banners aiConsent={data.aiConsent} onAnswerAi={answerAi} offline={offline} savedAt={data.savedAt} now={now} reauth={data.reauth} signInAction={signInAction} />

      {pull > 0 && (
        <div className="pull" style={{ height: pull }} aria-hidden="true">
          <span>{pull >= PULL_AT ? "Release to check for mail" : "Pull to check for mail"}</span>
        </div>
      )}
      {!wide && <TopTabs tab={route.tab} unread={badge} dueCount={dueCount} />}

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
          loaded={mails !== null && (!starredOnly || stars !== null || offline)}
          retryFocus={!offline && starData.error ? starData.retry : null}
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
        />
      )}
      {route.tab === "deadlines" && !(mails === null && loadError) && <DeadlinesList key="deadlines" loaded={mails !== null} buckets={buckets} now={now} onOpen={(m) => openMail(m)} onPatch={(id, p) => patch(id, p)} />}

      <TabBar tab={route.tab} unread={badge} dueCount={dueCount} />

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
      {route.mailId && (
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
          restoreFocus={() => (openedFrom.current ? document.querySelector<HTMLElement>(`[data-mail="${CSS.escape(openedFrom.current)}"] .row-main`) : null)}
        />
      )}

      <Welcome ready={mails !== null && mails.length > 0} />
      <Settings open={settingsOpen} section={settingsSection} onClose={() => transition(() => setSettingsOpen(false))} onToast={(text) => setToast({ text })} />
      <CommandPalette
        open={commandsOpen} onOpen={openCommands} onClose={() => setCommandsOpen(false)}
        mails={all} current={open} unreadOnly={unreadOnly} go={goTab} search={searchFromCommands}
        move={(priority) => { if (open) patch(open.id, { priority }); }}
        settings={openSettings}
        toggleUnread={() => { setFilters({ unreadOnly: !unreadOnly }); goTab("inbox"); }}
      />
      <Toast toast={toast} onClose={() => setToast(null)} />
    </div>
  );
}
