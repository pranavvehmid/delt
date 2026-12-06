"use client";

import { createContext, useCallback, useContext } from "react";

export const MailboxSelection = createContext<string | undefined>(undefined);

export function mailboxUrl(path: string, id?: string) {
  if (!id) return path;
  const [route, hash] = path.split("#", 2);
  return route + (route.includes("?") ? "&" : "?") + "mailbox=" + encodeURIComponent(id) + (hash === undefined ? "" : "#" + hash);
}

export function useMailboxFetch() {
  const id = useContext(MailboxSelection);
  return useCallback((path: string, init?: RequestInit) => fetch(mailboxUrl(path, id), init), [id]);
}
