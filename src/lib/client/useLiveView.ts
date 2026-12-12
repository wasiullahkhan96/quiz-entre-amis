"use client";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useRef, useState } from "react";
import { publishableKey, supabaseUrl } from "@/lib/supabase/env";
import { ApiError } from "./api";

let realtime: SupabaseClient | undefined;
export function realtimeClient() {
  realtime ??= createClient(supabaseUrl()!, publishableKey()!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return realtime;
}

type Versioned = { version: number; serverNow: number };

type Options<V extends Versioned> = {
  /** Fetches this viewer's view of the game. */
  load: () => Promise<V>;
  /** Realtime topics that mean "something changed, fetch again". */
  topics: string[];
  /** Safety net in case a poke is lost (e.g. Realtime restarting). */
  pollMs: number;
  /** Extra fetch times (ms since epoch, server clock), e.g. when a timer ends. */
  wakeAt?: (view: V) => number | null;
  enabled?: boolean;
};

/**
 * Keeps a game view fresh: fetches on mount, on every poke, on reconnect, when
 * the tab becomes visible, on a slow poll, and at `wakeAt`. Overlapping
 * triggers collapse into at most one fetch in flight plus one queued.
 */
export function useLiveView<V extends Versioned>({ load, topics, pollMs, wakeAt, enabled = true }: Options<V>) {
  const [view, setViewState] = useState<V | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [offline, setOffline] = useState(false);
  /** Server clock minus local clock, in ms. */
  const offset = useRef(0);
  const inFlight = useRef(false);
  const queued = useRef(false);
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  }, [load]);

  const version = useRef(-1);
  const setView = useCallback((v: V) => {
    // A slow response can arrive after a newer one; never step back in time.
    if (v.version < version.current) return;
    version.current = v.version;
    offset.current = v.serverNow - Date.now();
    setViewState(v);
    setError(null);
    setOffline(false);
  }, []);

  const refresh = useCallback(async () => {
    if (inFlight.current) {
      queued.current = true;
      return;
    }
    inFlight.current = true;
    try {
      do {
        queued.current = false;
        try {
          setView(await loadRef.current());
        } catch (e) {
          const err = e instanceof ApiError ? e : new ApiError(0, "network");
          if (err.code === "network" || err.status >= 500) setOffline(true);
          else setError(err);
        }
      } while (queued.current);
    } finally {
      inFlight.current = false;
    }
  }, [setView]);

  const topicKey = topics.join("|");
  useEffect(() => {
    if (!enabled) return;
    void refresh();
    const client = realtimeClient();
    const channels = topicKey.split("|").map((topic) =>
      client
        .channel(topic)
        .on("broadcast", { event: "poke" }, () => void refresh())
        .subscribe((status) => {
          // Catch up on anything missed while (re)connecting.
          if (status === "SUBSCRIBED") void refresh();
        }),
    );
    const poll = setInterval(() => void refresh(), pollMs);
    const onVisible = () => document.visibilityState === "visible" && void refresh();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onVisible);
    return () => {
      clearInterval(poll);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onVisible);
      channels.forEach((c) => void client.removeChannel(c));
    };
  }, [enabled, topicKey, pollMs, refresh]);

  const wake = view && wakeAt ? wakeAt(view) : null;
  useEffect(() => {
    if (wake == null) return;
    const ms = wake - (Date.now() + offset.current);
    const timer = setTimeout(() => void refresh(), Math.max(0, ms));
    return () => clearTimeout(timer);
  }, [wake, refresh]);

  /** Current time on the server clock. */
  const serverNow = useCallback(() => Date.now() + offset.current, []);

  return { view, setView, error, offline, refresh, serverNow };
}

/** Seconds left until `deadline` (server clock), updated a few times a second. */
export function useCountdown(deadline: number | null, serverNow: () => number) {
  const compute = useCallback(
    () => (deadline == null ? 0 : Math.max(0, Math.ceil((deadline - serverNow()) / 1000))),
    [deadline, serverNow],
  );
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (deadline == null) return;
    const tick = () => setLeft(compute());
    const first = setTimeout(tick, 0);
    const timer = setInterval(tick, 250);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [deadline, compute]);
  return deadline == null ? 0 : left;
}
