import "server-only";

import type {
  GameSessionRow,
  QuestionRow,
  QuizRow,
  SessionUser,
} from "@/lib/types";
import { ApiError } from "@/server/api";
import { currentUser } from "@/server/auth";
import { getQuestion, getQuiz, getSessionById } from "@/server/queries";

export async function requireUser(): Promise<SessionUser> {
  const user = await currentUser();

  if (!user) {
    throw new ApiError("Nejsi přihlášený.", 401);
  }

  return user;
}

/**
 * Someone else's quiz answers exactly like a missing one, so ids cannot be
 * probed for existence.
 */
function assertOwner(quiz: QuizRow, user: SessionUser) {
  if (quiz.owner_id !== user.id) {
    throw new ApiError("Kvíz nebyl nalezen.", 404);
  }
}

export async function requireOwnQuiz(quizId: string) {
  const user = await requireUser();
  const quiz = await getQuiz(quizId);
  assertOwner(quiz, user);

  return { user, quiz };
}

export async function requireOwnQuestion(
  questionId: string,
): Promise<QuestionRow> {
  const user = await requireUser();
  const question = await getQuestion(questionId);
  assertOwner(await getQuiz(question.quiz_id), user);

  return question;
}

export async function requireOwnSession(
  sessionId: string,
): Promise<GameSessionRow> {
  const user = await requireUser();
  const session = await getSessionById(sessionId);
  // sessions cascade with their quiz, so the quiz is always there
  const quiz = await getQuiz(session.quiz_id);

  if (quiz.owner_id !== user.id) {
    throw new ApiError("Hra nebyla nalezena.", 404);
  }

  return session;
}
