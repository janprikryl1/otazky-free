import type { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { PlayerGameState } from "@/lib/types";
import { FakeSupabase, resetTestUuids } from "@/test/fake-supabase";
import { playerRow, seedPlayer, seedQuiz, sessionRow } from "@/test/fixtures";

let db: FakeSupabase;

vi.mock("@/server/supabase", () => ({
  supabaseAdmin: () => db,
}));

const { POST: join } = await import("@/app/api/game/join/route");
const { POST: answer } = await import("@/app/api/game/answer/route");
const { GET: state } = await import("@/app/api/game/state/route");
const { createSession, startGame, nextQuestion, revealQuestion } = await import(
  "@/server/game-flow"
);

const PHONE_ID = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";

function post(body: unknown): Request {
  return new Request("http://test.local/api", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

async function fetchState(pin: string, playerId?: string) {
  const url = new URL("http://test.local/api/game/state");
  url.searchParams.set("pin", pin);
  if (playerId) url.searchParams.set("playerId", playerId);

  const response = await state({ nextUrl: url } as unknown as NextRequest);
  return (await response.json()) as PlayerGameState;
}

beforeEach(() => {
  db = new FakeSupabase();
  resetTestUuids();
});

describe("mnoho telefonů najednou", () => {
  it("50 souběžných dotazů na stav stojí jediné načtení z databáze", async () => {
    const session = await createSession(seedQuiz(db));
    const players = Array.from({ length: 50 }, (_, i) =>
      seedPlayer(db, session.id, `Hráč ${i}`),
    );
    await startGame(session.id);
    db.queryCount = 0;

    const states = await Promise.all(
      players.map((id) => fetchState(session.pin, id)),
    );

    expect(db.queryCount).toBeLessThanOrEqual(5);
    // sdílí se načtení, ne odpověď: každý dostane svá data
    expect(states.map((item) => item.me?.id)).toEqual(players);
  });

  it("právě připojeného hráče najde, i když ve sdíleném stavu chybí", async () => {
    const session = await createSession(seedQuiz(db));
    await fetchState(session.pin);

    const id = seedPlayer(db, session.id, "Verunka");

    expect((await fetchState(session.pin, id)).me?.id).toBe(id);
  });

  it("po změně fáze nevrátí starý stav", async () => {
    const session = await createSession(seedQuiz(db));
    const id = seedPlayer(db, session.id, "Verunka");
    await fetchState(session.pin, id);

    await startGame(session.id);

    expect((await fetchState(session.pin, id)).session.status).toBe("question");
  });
});

describe("opakování po ztracené odpovědi serveru", () => {
  it("opakované připojení vrátí téhož hráče", async () => {
    const session = await createSession(seedQuiz(db));
    const request = {
      pin: session.pin,
      nickname: "Verunka",
      playerId: PHONE_ID,
    };

    await join(post(request));
    const repeated = await join(post(request));

    expect(repeated.status).toBe(200);
    expect((await repeated.json()).playerId).toBe(PHONE_ID);
    expect(db.tables.players).toHaveLength(1);
  });

  it("cizí telefon obsazenou přezdívku nezíská", async () => {
    const session = await createSession(seedQuiz(db));
    seedPlayer(db, session.id, "Verunka");

    const response = await join(
      post({ pin: session.pin, nickname: "Verunka", playerId: PHONE_ID }),
    );

    expect(response.status).toBe(409);
  });

  it("opakovaná stejná odpověď je přijatá a počítá se jednou", async () => {
    const session = await createSession(seedQuiz(db));
    const playerId = seedPlayer(db, session.id, "Verunka");
    await startGame(session.id);
    const request = { sessionId: session.id, playerId, optionIndex: 0 };

    await answer(post(request));
    expect((await answer(post(request))).status).toBe(200);

    expect(db.tables.answers).toHaveLength(1);
    const points = db.tables.answers[0].points;
    await revealQuestion(session.id);
    expect(playerRow(db, playerId).score).toBe(points);
  });

  it("zpožděná odpověď se nezapočítá k další otázce", async () => {
    const session = await createSession(seedQuiz(db));
    const playerId = seedPlayer(db, session.id, "Verunka");
    await startGame(session.id);
    const questionId = db.tables.questions[0].id;
    await nextQuestion(session.id);

    const response = await answer(
      post({ sessionId: session.id, playerId, questionId, optionIndex: 0 }),
    );

    expect(response.status).toBe(409);
    expect(db.tables.answers).toHaveLength(0);
  });

  it("opakované „další“ nepřeskočí otázku ani neuzavře novou", async () => {
    const session = await createSession(seedQuiz(db));
    seedPlayer(db, session.id, "Verunka");
    await startGame(session.id);

    await nextQuestion(session.id, 0);
    await nextQuestion(session.id, 0);
    await revealQuestion(session.id, 0);

    expect(sessionRow(db, session.id)).toMatchObject({
      current_question_index: 1,
      status: "question",
    });
  });
});
