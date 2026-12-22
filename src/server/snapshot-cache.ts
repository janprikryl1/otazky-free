import "server-only";

/**
 * Phones ask for the state in waves: all of them right after a phase change.
 * Requests within this window share one load instead of each querying the
 * database.
 *
 * It must stay shorter than EVENT_DELAY_MS in `use-live-state.ts`. Phones
 * wait at least that long after a change is announced, so another server
 * instance cannot answer them with a snapshot from before the change.
 */
export const SNAPSHOT_TTL_MS = 200;
const MAX_ENTRIES = 100;

type Entry = { startedAt: number; promise: Promise<unknown> };

const entries = new Map<string, Entry>();

export function sharedSnapshot<T>(
  key: string,
  load: () => Promise<T>,
  options: { fresh?: boolean } = {},
): Promise<T> {
  // measured from the start of the load: that is how old the data may be
  const startedAt = Date.now();
  const hit = entries.get(key);

  if (!options.fresh && hit && startedAt - hit.startedAt < SNAPSHOT_TTL_MS) {
    return hit.promise as Promise<T>;
  }

  if (entries.size >= MAX_ENTRIES) {
    for (const [oldKey, entry] of entries) {
      if (startedAt - entry.startedAt >= SNAPSHOT_TTL_MS) {
        entries.delete(oldKey);
      }
    }
  }

  const promise = load();
  entries.set(key, { startedAt, promise });

  // a failure is reported to those already waiting, but never remembered
  promise.catch(() => {
    if (entries.get(key)?.promise === promise) entries.delete(key);
  });

  return promise;
}

export function clearSnapshots() {
  entries.clear();
}
