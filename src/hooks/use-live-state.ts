"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { apiGet, errorMessage } from "@/lib/fetcher";
import { GAME_CHANGED_EVENT, gameTopic } from "@/lib/game";
import { supabaseBrowser } from "@/lib/supabase/browser";

type Options = {
  /** `null` means do not fetch yet. */
  url: string | null;
  sessionId: string | null;
  /**
   * What Realtime reports. Phones take `phase`: one message when the game
   * moves on. `rows` reports every join and answer and is for the moderator
   * only; sent to all phones, the messages would grow with the square of the
   * number of players and exceed the Supabase limits.
   */
  listenTo?: "phase" | "rows";
  /** Fallback polling in case the Realtime socket drops. */
  pollMs?: number;
  /** Return true to say the error was handled and should not be shown. */
  onError?: (error: unknown) => boolean | undefined;
};

/** A state request slower than this is given up and retried later. */
const REQUEST_TIMEOUT_MS = 10_000;
/**
 * One lost request must not cost the player a question, so the first retry
 * comes soon. Further failures in a row double the wait, up to the maximum.
 */
const FIRST_RETRY_MS = 1500;
const MAX_RETRY_MS = 30_000;
/**
 * Realtime events come in bursts and reach all phones at once. Waiting a
 * moment folds a burst into one request, and the random part keeps the
 * phones from hitting the server in the same millisecond. The fixed part
 * must exceed SNAPSHOT_TTL_MS in `src/server/snapshot-cache.ts`.
 */
const EVENT_DELAY_MS = 300;
const EVENT_JITTER_MS = 600;

/**
 * Keeps game state current: Realtime for immediate updates, polling as a
 * fallback, and a refetch whenever the phone wakes or the tab returns.
 *
 * At most one request runs at a time. Triggers that arrive meanwhile are
 * folded into a single follow-up request, so a slow network never piles up
 * parallel requests.
 */
export function useLiveState<T>({
  url,
  sessionId,
  listenTo = "phase",
  pollMs = 6000,
  onError,
}: Options) {
  const [data, setDataState] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  // lets the caller tell whether the data matches what it asks for now
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);

  const urlRef = useRef(url);
  urlRef.current = url;

  const pollMsRef = useRef(pollMs);
  pollMsRef.current = pollMs;

  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const inFlightRef = useRef<Promise<void> | null>(null);
  const queuedRef = useRef(false);
  const failuresRef = useRef(0);
  const epochRef = useRef(0);
  const pollTimerRef = useRef<number | null>(null);
  const eventTimerRef = useRef<number | null>(null);
  // a request that ends after unmount must not start new timers
  const aliveRef = useRef(true);

  const schedulePoll = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }

    const base = pollMsRef.current;
    if (!aliveRef.current || !urlRef.current || base <= 0) return;

    const failures = failuresRef.current;
    const wait =
      failures === 0
        ? base
        : Math.min(FIRST_RETRY_MS * 2 ** (failures - 1), MAX_RETRY_MS);
    const delay = wait * (0.85 + Math.random() * 0.3);

    pollTimerRef.current = window.setTimeout(() => {
      pollTimerRef.current = null;
      // a hidden tab does not poll; the wake handler refetches on return
      if (document.visibilityState === "hidden") {
        schedulePoll();
        return;
      }
      void runRef.current();
    }, delay);
  }, []);

  const run = useCallback((): Promise<void> => {
    if (inFlightRef.current) {
      queuedRef.current = true;
      return inFlightRef.current;
    }

    const target = urlRef.current;
    if (!aliveRef.current || !target) return Promise.resolve();

    queuedRef.current = false;
    const epoch = epochRef.current;
    let failed = false;

    const task = (async () => {
      try {
        const next = await apiGet<T>(target, {
          timeoutMs: REQUEST_TIMEOUT_MS,
        });
        failuresRef.current = 0;
        // skip a reply for a URL we no longer ask for, or one older than
        // the state the caller has set meanwhile
        if (target === urlRef.current && epoch === epochRef.current) {
          setDataState(next);
          setLoadedUrl(target);
          setError(null);
        }
      } catch (caught) {
        failed = true;
        failuresRef.current += 1;
        if (
          target === urlRef.current &&
          onErrorRef.current?.(caught) !== true
        ) {
          setError(errorMessage(caught));
        }
      } finally {
        setIsLoading(false);
      }
    })();

    inFlightRef.current = task;

    void task.finally(() => {
      inFlightRef.current = null;
      // after a failure even a queued request waits, or an overloaded
      // server would be asked again straight away
      if (target !== urlRef.current || (queuedRef.current && !failed)) {
        void runRef.current();
      } else {
        schedulePoll();
      }
    });

    return task;
  }, [schedulePoll]);

  const runRef = useRef(run);
  runRef.current = run;

  /** Folds a burst of Realtime events into one delayed request. */
  const runSoon = useCallback(() => {
    if (eventTimerRef.current !== null) return;
    const delay = EVENT_DELAY_MS + Math.random() * EVENT_JITTER_MS;
    eventTimerRef.current = window.setTimeout(() => {
      eventTimerRef.current = null;
      void runRef.current();
    }, delay);
  }, []);

  const refresh = useCallback(() => runRef.current(), []);

  const setData = useCallback((next: T) => {
    epochRef.current += 1;
    setDataState(next);
    setError(null);
  }, []);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!url) {
      setIsLoading(false);
      return;
    }
    failuresRef.current = 0;
    setIsLoading(true);
    void runRef.current();
  }, [url]);

  // stop timers on unmount and when there is nothing to fetch
  useEffect(() => {
    if (!url) return;
    return () => {
      if (pollTimerRef.current !== null) {
        window.clearTimeout(pollTimerRef.current);
        pollTimerRef.current = null;
      }
      if (eventTimerRef.current !== null) {
        window.clearTimeout(eventTimerRef.current);
        eventTimerRef.current = null;
      }
    };
  }, [url]);

  // Realtime: immediate reaction to changes
  useEffect(() => {
    if (!sessionId) return;

    const supabase = supabaseBrowser();
    const channel = supabase.channel(gameTopic(sessionId));

    if (listenTo === "rows") {
      channel
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "game_sessions",
            filter: `id=eq.${sessionId}`,
          },
          runSoon,
        )
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "players",
            filter: `session_id=eq.${sessionId}`,
          },
          runSoon,
        );
    } else {
      channel.on("broadcast", { event: GAME_CHANGED_EVENT }, runSoon);
    }

    let wasSubscribed = false;

    channel.subscribe((status) => {
      if (status !== "SUBSCRIBED") return;
      // messages sent while the socket was down are gone, so catch up
      if (wasSubscribed) runSoon();
      wasSubscribed = true;
    });

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [sessionId, listenTo, runSoon]);

  // phone waking up, tab returning to the foreground, network back
  useEffect(() => {
    if (!url) return;

    const wake = () => {
      if (document.visibilityState === "visible") {
        // the network is back, so start again at the normal pace
        failuresRef.current = 0;
        void runRef.current();
      }
    };

    document.addEventListener("visibilitychange", wake);
    window.addEventListener("focus", wake);
    window.addEventListener("online", wake);

    return () => {
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("focus", wake);
      window.removeEventListener("online", wake);
    };
  }, [url]);

  return { data, error, isLoading, refresh, setData, loadedUrl };
}
