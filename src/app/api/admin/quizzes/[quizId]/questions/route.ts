import { asRecord, dbError, readJson, withApi } from "@/server/api";
import { requireOwnQuiz } from "@/server/guard";
import { getQuestions } from "@/server/queries";
import { supabaseAdmin } from "@/server/supabase";
import { parseQuestionPayload, parseUuid } from "@/server/validate";

export async function POST(
  request: Request,
  ctx: RouteContext<"/api/admin/quizzes/[quizId]/questions">,
) {
  return withApi(async () => {
    const quizId = parseUuid((await ctx.params).quizId, "Identifikátor kvízu");
    const payload = parseQuestionPayload(asRecord(await readJson(request)));
    await requireOwnQuiz(quizId);

    const existing = await getQuestions(quizId);
    const nextPosition =
      existing.reduce((max, question) => Math.max(max, question.position), 0) +
      1;

    const { data, error } = await supabaseAdmin()
      .from("questions")
      .insert({
        quiz_id: quizId,
        position: nextPosition,
        text: payload.text,
        time_limit: payload.timeLimit,
        options: payload.options,
        correct_index: payload.correctIndex,
      })
      .select("id")
      .single();

    if (error) throw dbError(error);

    return { questionId: data.id };
  });
}
