"use client";

// Where you are in the app and what kind of screen it's on.
import { startTransition, useEffect, useRef, useState } from "react";
import { transition } from "./motion";

export type Route = { tab: "inbox" | "deadlines"; mailId: string | null };

const key = (name: string, mailbox?: string) => mailbox ? `${name}:${mailbox}` : name;

function readRoute(mailbox?: string): Route {
  const h = typeof location === "undefined" ? "" : location.hash;
  const m = h.match(/^#\/mail\/(.+)$/);
  if (m) return { tab: (sessionStorage.getItem(key("delt-tab", mailbox)) as Route["tab"]) || "inbox", mailId: decodeURIComponent(m[1]) };
  return { tab: h.startsWith("#/deadlines") ? "deadlines" : "inbox", mailId: null };
}

/** The route lives in the URL hash, so the phone's Back button closes a mail. */
export function useRoute(mailbox?: string) {
  const [route, setRoute] = useState<Route>({ tab: "inbox", mailId: null });
  const current = useRef(route);
  useEffect(() => {
    // #77: each change takes the cheapest smooth path. A page-wide view transition makes React
    // render synchronously before anything moves (90–170ms on a mid-range phone), so:
    // - opening a mail or switching tabs: render in small chunks React can pause, so frames keep
    //   coming; the mail panel then animates itself in (one GPU layer)
    // - closing a mail: the snapshot slide-out, which is cheap
    let first = true;
    const on = () => {
      const next = readRoute(mailbox), prev = current.current;
      current.current = next;
      if (first) return (first = false), setRoute(next);
      if (prev.mailId && !next.mailId) return transition(() => setRoute(next));
      startTransition(() => setRoute(next));
    };
    on();
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, [mailbox]);
  return route;
}

const currentTab = (): Route["tab"] => (location.hash.startsWith("#/deadlines") ? "deadlines" : "inbox");

export function goTab(tab: Route["tab"], mailbox?: string) {
  // #216: tapping the tab you're on takes you back to the top
  if (tab === currentTab() && !location.hash.startsWith("#/mail/")) return window.scrollTo({ top: 0, behavior: "smooth" });
  // #197: each tab keeps its own place; restoreScroll() puts it back once the tab has drawn
  try {
    sessionStorage.setItem(key(`delt-scroll-${currentTab()}`, mailbox), String(Math.round(window.scrollY)));
    sessionStorage.setItem(key("delt-tab", mailbox), tab);
  } catch {}
  location.hash = `#/${tab}`;
}

/** #197: return to where the student was on this tab, waiting a few frames for the rows to draw. */
export function restoreScroll(tab: Route["tab"], mailbox?: string) {
  let y = 0;
  try {
    y = Number(sessionStorage.getItem(key(`delt-scroll-${tab}`, mailbox)) || 0);
  } catch {}
  let tries = 0;
  const step = () => {
    const room = document.documentElement.scrollHeight - window.innerHeight;
    if (room >= y || tries++ > 120) return window.scrollTo({ top: Math.min(y, Math.max(0, room)) });
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/** #48: wide screens read mail in a pane beside the list. */
export function useWide() {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1000px), (min-width: 768px) and (orientation: landscape)");
    const on = () => setWide(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return wide;
}

/** #50: tell touch users once that rows can be swiped. */
export function useSwipeHint() {
  const [hint, setHint] = useState(false);
  useEffect(() => {
    try {
      setHint(window.matchMedia("(pointer: coarse)").matches && !localStorage.getItem("delt-swipe-hint"));
    } catch {}
  }, []);
  const dismiss = () => {
    setHint(false);
    try {
      localStorage.setItem("delt-swipe-hint", "1");
    } catch {}
  };
  return [hint, dismiss] as const;
}

export const PULL_AT = 72;

/** #51: pull down at the top of the list to check for mail (touch screens). */
export function usePullToRefresh(enabled: boolean, onPull: () => void) {
  const [pull, setPull] = useState(0);
  useEffect(() => {
    if (!window.matchMedia("(pointer: coarse)").matches) return;
    let startY: number | null = null, dist = 0;
    const down = (e: TouchEvent) => {
      startY = window.scrollY <= 0 && enabled ? e.touches[0].clientY : null;
      dist = 0;
    };
    const move = (e: TouchEvent) => {
      if (startY === null) return;
      dist = Math.max(0, Math.min(120, (e.touches[0].clientY - startY) * 0.5));
      setPull(dist);
    };
    const up = () => {
      if (startY !== null && dist >= PULL_AT) onPull();
      startY = null;
      dist = 0;
      setPull(0);
    };
    window.addEventListener("touchstart", down, { passive: true });
    window.addEventListener("touchmove", move, { passive: true });
    window.addEventListener("touchend", up);
    window.addEventListener("touchcancel", up);
    return () => {
      window.removeEventListener("touchstart", down);
      window.removeEventListener("touchmove", move);
      window.removeEventListener("touchend", up);
      window.removeEventListener("touchcancel", up);
    };
  }, [enabled, onPull]);
  return pull;
}
