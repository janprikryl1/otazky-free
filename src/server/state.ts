import "server-only";

import { buildLeaderboard, countVotes } from "@/lib/game";
import type {
  AdminGameState,
  AnswerRow,
  GameSessionRow,
  PlayerGameState,
  PlayerRow,
  PublicQuestion,
  QuestionRow,
  RevealInfo,
  SessionSummary,
} from "@/lib/types";
import { ApiError } from "@/server/api";

import { autoRevealIfExpired } from "@/server/game-flow";
import {
  getAnswersForQuestion,
  getPlayers,
  getQuestions,
  getQuiz,
  getSessionById,
  getSessionByPin,
} from "@/server/queries";
import { sharedSnapshot } from "@/server/snapshot-cache";

function toPublicQuestion(
  question: QuestionRow,
  index: number,
): PublicQuestion {
  return {
    id: question.id,
    index,
    number: index + 1,
    text: question.text,
    timeLimit: question.time_limit,
    options: question.options,
  };
}

function toSummary(
  session: GameSessionRow,
  totalQuestions: number,
  quizTitle: string,
): SessionSummary {
  return {
    id: session.id,
    pin: session.pin,
    status: session.status,
    currentQuestionIndex: session.current_question_index,
    totalQuestions,
    questionStartedAt: session.question_started_at,
    questionEndsAt: session.question_ends_at,
    playerCount: session.player_count,
    answersReceived: session.answers_received,
    quizTitle,
  };
}

function toReveal(question: QuestionRow, answers: AnswerRow[]): RevealInfo {
  const correctIndex = question.correct_index ?? 0;

  return {
    correctIndex,
    correctOption: question.options[correctIndex] ?? "",
    counts: countVotes(answers, question.options.length),
    totalAnswers: answers.length,
  };
}

type Loaded = {
  session: GameSessionRow;
  questions: QuestionRow[];
  question: QuestionRow | null;
  answers: AnswerRow[];
  players: PlayerRow[];
  quizTitle: string;
};

async function load(session: GameSessionRow): Promise<Loaded> {
  const fresh = await autoRevealIfExpired(session);

  const [quiz, questions] = await Promise.all([
    getQuiz(fresh.quiz_id),
    getQuestions(fresh.quiz_id),
  ]);

  const question =
    fresh.current_question_index >= 0
      ? (questions[fresh.current_question_index] ?? null)
      : null;

  const [players, answers] = await Promise.all([
    getPlayers(fresh.id),
    question ? getAnswersForQuestion(fresh.id, question.id) : [],
  ]);

  return {
    session: fresh,
    questions,
    question,
    answers,
    players,
    quizTitle: quiz.title,
  };
}

type GameRef = { pin: string } | { sessionId: string };

function loadShared(ref: GameRef, fresh = false): Promise<Loaded> {
  const key = "pin" in ref ? `pin:${ref.pin}` : `id:${ref.sessionId}`;

  return sharedSnapshot(
    key,
    async () =>
      load(
        "pin" in ref
          ? await getSessionByPin(ref.pin)
          : await getSessionById(ref.sessionId),
      ),
    { fresh },
  );
}

/** Never carries the correct answer before the reveal. */
export async function buildPlayerState(
  ref: GameRef,
  playerId: string | null,
): Promise<PlayerGameState> {
  const isMe = (player: PlayerRow) => player.id === playerId;
  let loaded = await loadShared(ref);

  // Someone who has just joined may be missing from a shared snapshot. The
  // phone would take that as being removed, so make sure first.
  if (playerId && !loaded.players.some(isMe)) {
    loaded = await loadShared(ref, true);
  }

  const { session, questions, question, answers, players, quizTitle } = loaded;
  const me = players.find(isMe) ?? null;

  const lastPoints = new Map(
    answers.map((answer) => [answer.player_id, answer.points]),
  );
  const leaderboard = buildLeaderboard(players, lastPoints);
  const myEntry = me
    ? (leaderboard.find((row) => row.playerId === me.id) ?? null)
    : null;

  const myAnswer = me
    ? (answers.find((answer) => answer.player_id === me.id) ?? null)
    : null;

  const showQuestion =
    session.status === "question" || session.status === "reveal";
  const isReveal = session.status === "reveal";

  return {
    session: toSummary(session, questions.length, quizTitle),
    me:
      me && myEntry
        ? {
            id: me.id,
            nickname: me.nickname,
            // the running question is scored only at reveal, so this
            // never gives away whether the answer was right
            score: me.score,
            rank: myEntry.rank,
          }
        : null,
    question:
      showQuestion && question
        ? toPublicQuestion(question, session.current_question_index)
        : null,
    myAnswerIndex: myAnswer?.option_index ?? null,
    reveal:
      isReveal && question
        ? {
            ...toReveal(question, answers),
            myPoints: myAnswer?.points ?? 0,
            wasCorrect: myAnswer?.is_correct ?? false,
            didAnswer: myAnswer !== null,
          }
        : null,
    leaderboard: isReveal || session.status === "finished" ? leaderboard : [],
  };
}

export async function buildAdminState(
  sessionId: string,
): Promise<AdminGameState> {
  // never shared: the moderator must see the result of their own action
  const { session, questions, question, answers, players, quizTitle } =
    await load(await getSessionById(sessionId));

  const lastPoints = new Map(
    answers.map((answer) => [answer.player_id, answer.points]),
  );

  return {
    session: toSummary(session, questions.length, quizTitle),
    players: players.map((player) => ({
      id: player.id,
      nickname: player.nickname,
      score: player.score,
    })),
    question: question
      ? {
          ...toPublicQuestion(question, session.current_question_index),
          correctIndex: question.correct_index,
        }
      : null,
    reveal:
      session.status === "reveal" && question
        ? toReveal(question, answers)
        : null,
    leaderboard: buildLeaderboard(players, lastPoints),
    isLastQuestion: session.current_question_index >= questions.length - 1,
  };
}

export function assertPlayerBelongs(
  session: GameSessionRow,
  playerSessionId: string,
) {
  if (session.id !== playerSessionId) {
    throw new ApiError("Hráč nepatří do této hry.", 403);
  }
}
