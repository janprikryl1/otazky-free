import { withApi } from "@/server/api";

import { createSession } from "@/server/game-flow";
import { requireOwnQuiz } from "@/server/guard";
import { parseUuid } from "@/server/validate";

export async function POST(
  _request: Request,
  ctx: RouteContext<"/api/admin/quizzes/[quizId]/start">,
) {
  return withApi(async () => {
    const quizId = parseUuid((await ctx.params).quizId, "Identifikátor kvízu");
    await requireOwnQuiz(quizId);
    const session = await createSession(quizId);

    return { sessionId: session.id, pin: session.pin };
  });
}
