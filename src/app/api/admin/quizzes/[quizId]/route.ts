import { connection } from "next/server";
import type { AdminQuizDetail } from "@/lib/types";
import { asRecord, dbError, readJson, withApi } from "@/server/api";
import { requireOwnQuiz } from "@/server/guard";
import { getQuestions } from "@/server/queries";
import { supabaseAdmin } from "@/server/supabase";
import { parseQuizPayload, parseUuid } from "@/server/validate";

export async function GET(
  _request: Request,
  ctx: RouteContext<"/api/admin/quizzes/[quizId]">,
) {
  return withApi(async () => {
    await connection();

    const quizId = parseUuid((await ctx.params).quizId, "Identifikátor kvízu");
    const { quiz } = await requireOwnQuiz(quizId);
    const questions = await getQuestions(quiz.id);

    const detail: AdminQuizDetail = {
      id: quiz.id,
      title: quiz.title,
      description: quiz.description,
      questions: questions.map((question) => ({
        id: question.id,
        position: question.position,
        text: question.text,
        timeLimit: question.time_limit,
        options: question.options,
        correctIndex: question.correct_index,
      })),
    };

    return detail;
  });
}

export async function PATCH(
  request: Request,
  ctx: RouteContext<"/api/admin/quizzes/[quizId]">,
) {
  return withApi(async () => {
    const quizId = parseUuid((await ctx.params).quizId, "Identifikátor kvízu");
    const payload = parseQuizPayload(asRecord(await readJson(request)));
    const { user } = await requireOwnQuiz(quizId);

    const { error } = await supabaseAdmin()
      .from("quizzes")
      .update(payload)
      .eq("id", quizId)
      .eq("owner_id", user.id);

    if (error) throw dbError(error);

    return { ok: true };
  });
}

export async function DELETE(
  _request: Request,
  ctx: RouteContext<"/api/admin/quizzes/[quizId]">,
) {
  return withApi(async () => {
    const quizId = parseUuid((await ctx.params).quizId, "Identifikátor kvízu");
    const { user } = await requireOwnQuiz(quizId);

    const { error } = await supabaseAdmin()
      .from("quizzes")
      .delete()
      .eq("id", quizId)
      .eq("owner_id", user.id);

    if (error) throw dbError(error);

    return { ok: true };
  });
}
