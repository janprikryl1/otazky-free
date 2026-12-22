import { ApiError, asRecord, readJson, withApi } from "@/server/api";

import {
  finishGame,
  nextQuestion,
  revealQuestion,
  startGame,
} from "@/server/game-flow";
import { requireOwnSession } from "@/server/guard";
import { buildAdminState } from "@/server/state";
import { parseUuid } from "@/server/validate";

const ACTIONS = ["start", "reveal", "next", "finish"] as const;
type Action = (typeof ACTIONS)[number];

function parseAction(value: unknown): Action {
  if (
    typeof value === "string" &&
    (ACTIONS as readonly string[]).includes(value)
  ) {
    return value as Action;
  }
  throw new ApiError("Neznámá akce.", 400);
}

/** The question the moderator saw; absent in pages opened before it existed. */
function parseQuestionIndex(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value === "number" && Number.isInteger(value)) return value;
  throw new ApiError("Neplatné číslo otázky.", 400);
}

export async function POST(
  request: Request,
  ctx: RouteContext<"/api/admin/sessions/[sessionId]/advance">,
) {
  return withApi(async () => {
    const sessionId = parseUuid(
      (await ctx.params).sessionId,
      "Identifikátor hry",
    );
    const body = asRecord(await readJson(request));
    const action = parseAction(body.action);
    const questionIndex = parseQuestionIndex(body.questionIndex);
    await requireOwnSession(sessionId);

    switch (action) {
      case "start":
        await startGame(sessionId);
        break;
      case "reveal":
        await revealQuestion(sessionId, questionIndex);
        break;
      case "next":
        await nextQuestion(sessionId, questionIndex);
        break;
      case "finish":
        await finishGame(sessionId);
        break;
    }

    return buildAdminState(sessionId);
  });
}
