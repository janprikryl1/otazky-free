import "server-only";

import { GAME_CHANGED_EVENT, gameTopic } from "@/lib/game";
import { serverSupabaseConfig } from "@/server/env";

const TIMEOUT_MS = 2000;

/**
 * Tells the phones to refetch. Carries no data, so nothing can leak, and a
 * lost message only means waiting for the next poll; the game goes on.
 */
export async function announceChange(sessionId: string): Promise<void> {
  try {
    const { url, serviceRoleKey } = serverSupabaseConfig();

    const response = await fetch(
      `${url.replace(/\/+$/, "")}/realtime/v1/api/broadcast`,
      {
        method: "POST",
        headers: {
          apikey: serviceRoleKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messages: [
            {
              topic: gameTopic(sessionId),
              event: GAME_CHANGED_EVENT,
              payload: {},
            },
          ],
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
    );

    if (!response.ok) {
      console.error("[broadcast] rejected", response.status);
    }
  } catch (error) {
    console.error("[broadcast] failed", error);
  }
}
