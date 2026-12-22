import { beforeEach, describe, expect, it, vi } from "vitest";

import { SESSION_COOKIE } from "@/server/auth";
import { cookieJar } from "@/test/cookie-jar";
import { FakeSupabase, resetTestUuids } from "@/test/fake-supabase";
import { seedQuiz as seedAnyQuiz, seedPlayer } from "@/test/fixtures";

let db: FakeSupabase;

vi.mock("@/server/supabase", () => ({
  supabaseAdmin: () => db,
}));

const { POST: login } = await import("@/app/api/admin/login/route");
const { POST: logout } = await import("@/app/api/admin/logout/route");
const { POST: register } = await import("@/app/api/admin/register/route");
const { GET: listQuizzes, POST: createQuiz } = await import(
  "@/app/api/admin/quizzes/route"
);
const {
  GET: quizDetail,
  PATCH: updateQuiz,
  DELETE: deleteQuiz,
} = await import("@/app/api/admin/quizzes/[quizId]/route");
const { POST: addQuestion } = await import(
  "@/app/api/admin/quizzes/[quizId]/questions/route"
);
const { PATCH: updateQuestion, DELETE: deleteQuestion } = await import(
  "@/app/api/admin/questions/[questionId]/route"
);
const { POST: reorder } = await import(
  "@/app/api/admin/questions/reorder/route"
);
const { POST: startSession } = await import(
  "@/app/api/admin/quizzes/[quizId]/start/route"
);
const { GET: listSessions } = await import("@/app/api/admin/sessions/route");
const { POST: advance } = await import(
  "@/app/api/admin/sessions/[sessionId]/advance/route"
);
const { GET: adminState } = await import(
  "@/app/api/admin/sessions/[sessionId]/state/route"
);
const { DELETE: removePlayer } = await import(
  "@/app/api/admin/sessions/[sessionId]/players/[playerId]/route"
);

const PASSWORD = "tajne-heslo-123";
const EMAIL = "moderator@example.com";
const UUID = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";

function post(body?: unknown): Request {
  return new Request("http://test.local/api", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function ctx<T extends Record<string, string>>(params: T) {
  return { params: Promise.resolve(params) } as never;
}

async function body<T = Record<string, unknown>>(
  response: Response,
): Promise<T> {
  return (await response.json()) as T;
}

/** The signed-in user; quizzes seeded by the tests belong to them. */
let me: string | null = null;

function seedQuiz(...args: Parameters<typeof seedAnyQuiz>) {
  const [database, questions] = args;
  return seedAnyQuiz(database, questions, me);
}

/** Registers an account and leaves it signed in, like a new browser. */
async function signUp(email = EMAIL, name = "Moderátor"): Promise<string> {
  cookieJar.clear();
  const response = await register(post({ name, email, password: PASSWORD }));
  expect(response.status).toBe(200);

  const user = db.tables.users.find((row) => row.email === email);
  me = user?.id as string;
  return me;
}

async function signIn() {
  await signUp();
}

beforeEach(() => {
  db = new FakeSupabase();
  resetTestUuids();
  cookieJar.clear();
  me = null;
});

describe("registrace", () => {
  it("založí účet a rovnou přihlásí", async () => {
    await signUp();

    expect(db.tables.users).toHaveLength(1);
    expect(cookieJar.has(SESSION_COOKIE)).toBe(true);
    expect((await listQuizzes()).status).toBe(200);
  });

  it("heslo uloží jen jako hash a v databázi nemá token z cookie", async () => {
    await signUp();

    const user = db.tables.users[0];
    expect(user.password_hash).toMatch(/^scrypt\$/);
    expect(String(user.password_hash)).not.toContain(PASSWORD);

    const token = cookieJar.get(SESSION_COOKIE) as string;
    const stored = db.tables.user_sessions[0].token_hash as string;
    expect(stored).not.toBe(token);
    expect(stored).toMatch(/^[0-9a-f]{64}$/);
  });

  it("e-mail normalizuje a podruhé ho nepustí", async () => {
    await signUp();
    cookieJar.clear();

    const response = await register(
      post({
        name: "Jiný",
        email: "  MODERATOR@example.com ",
        password: PASSWORD,
      }),
    );

    expect(response.status).toBe(409);
    expect(db.tables.users).toHaveLength(1);
    expect(cookieJar.has(SESSION_COOKIE)).toBe(false);
  });

  it("odmítne neúplné nebo slabé údaje", async () => {
    const invalid = [
      { name: "Anna", email: EMAIL, password: "kratke" },
      { name: "Anna", email: "neni-email", password: PASSWORD },
      { name: "   ", email: EMAIL, password: PASSWORD },
      { email: EMAIL, password: PASSWORD },
      { name: "Anna", email: EMAIL, password: 12345678 },
    ];

    for (const payload of invalid) {
      expect((await register(post(payload))).status).toBe(400);
    }

    expect(db.tables.users).toHaveLength(0);
    expect(cookieJar.has(SESSION_COOKIE)).toBe(false);
  });

  it("první účet převezme kvízy z doby před účty, další už ne", async () => {
    const orphan = seedAnyQuiz(db);
    const first = await signUp("prvni@example.com");

    seedAnyQuiz(db);
    await signUp("druhy@example.com");

    const quizzes = db.tables.quizzes;
    expect(quizzes.find((q) => q.id === orphan)?.owner_id).toBe(first);
    expect(quizzes.filter((q) => q.owner_id === null)).toHaveLength(1);
  });
});

describe("přihlášení", () => {
  beforeEach(async () => {
    await signUp();
    cookieJar.clear();
  });

  it("se správným heslem nastaví cookie", async () => {
    const response = await login(post({ email: EMAIL, password: PASSWORD }));

    expect(response.status).toBe(200);
    expect(cookieJar.has(SESSION_COOKIE)).toBe(true);
  });

  it("e-mail nerozlišuje velikost písmen", async () => {
    const response = await login(
      post({ email: "Moderator@Example.com", password: PASSWORD }),
    );
    expect(response.status).toBe(200);
  });

  it("špatné heslo i neznámý e-mail odmítne stejnou zprávou", async () => {
    const wrongPassword = await login(post({ email: EMAIL, password: "x" }));
    const unknownEmail = await login(
      post({ email: "nikdo@example.com", password: PASSWORD }),
    );

    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(await body(wrongPassword)).toEqual(await body(unknownEmail));
    expect(cookieJar.has(SESSION_COOKIE)).toBe(false);
  });

  it("odmítne nesprávně typované údaje", async () => {
    for (const password of ["", null, 42, { password: PASSWORD }]) {
      const response = await login(post({ email: EMAIL, password }));
      expect(response.status).toBe(400);
    }
    expect(cookieJar.has(SESSION_COOKIE)).toBe(false);
  });

  it("odhlášení zneplatní i ukradenou kopii cookie", async () => {
    await login(post({ email: EMAIL, password: PASSWORD }));
    const token = cookieJar.get(SESSION_COOKIE) as string;

    await logout();
    expect(cookieJar.has(SESSION_COOKIE)).toBe(false);
    expect(db.tables.user_sessions).toHaveLength(1); // jen ta z registrace

    cookieJar.set(SESSION_COOKIE, token);
    expect((await listQuizzes()).status).toBe(401);
  });

  it("propadlou relaci neuzná a smaže ji", async () => {
    await login(post({ email: EMAIL, password: PASSWORD }));
    for (const session of db.tables.user_sessions) {
      session.expires_at = new Date(Date.now() - 1000).toISOString();
    }

    expect((await listQuizzes()).status).toBe(401);
    expect(db.tables.user_sessions).toHaveLength(1);
  });
});

describe("ochrana admin endpointů", () => {
  it("bez přihlášení vrátí 401 a nic nezmění", async () => {
    const quizId = seedQuiz(db);
    const questionId = db.tables.questions[0].id as string;

    const responses = await Promise.all([
      listQuizzes(),
      createQuiz(post({ title: "Pokus" })),
      quizDetail(new Request("http://test.local"), ctx({ quizId })),
      updateQuiz(post({ title: "Jiný" }), ctx({ quizId })),
      deleteQuiz(new Request("http://test.local"), ctx({ quizId })),
      addQuestion(post({ text: "A?", options: ["1", "2"] }), ctx({ quizId })),
      updateQuestion(
        post({ text: "B?", options: ["1", "2"] }),
        ctx({ questionId }),
      ),
      deleteQuestion(new Request("http://test.local"), ctx({ questionId })),
      reorder(post({ quizId, orderedIds: [questionId] })),
      startSession(new Request("http://test.local"), ctx({ quizId })),
      listSessions(),
      adminState(new Request("http://test.local"), ctx({ sessionId: UUID })),
      advance(post({ action: "start" }), ctx({ sessionId: UUID })),
      removePlayer(
        new Request("http://test.local"),
        ctx({ sessionId: UUID, playerId: UUID }),
      ),
    ]);

    for (const response of responses) {
      expect(response.status).toBe(401);
    }

    // žádná z odmítnutých operací se nesměla promítnout do dat
    expect(db.tables.quizzes).toHaveLength(1);
    expect(db.tables.questions).toHaveLength(3);
    expect(db.tables.game_sessions).toHaveLength(0);
  });

  it("padělanou cookie neuzná", async () => {
    cookieJar.set(SESSION_COOKIE, "a".repeat(43));
    expect((await listQuizzes()).status).toBe(401);

    cookieJar.set(SESSION_COOKIE, "");
    expect((await listQuizzes()).status).toBe(401);
  });
});

describe("oddělení uživatelů", () => {
  it("cizí kvízy a hry jsou neviditelné a nedotknutelné", async () => {
    await signUp("anna@example.com", "Anna");
    const quizId = seedQuiz(db);
    const questionId = db.tables.questions[0].id as string;
    const { sessionId } = await body<{ sessionId: string }>(
      await startSession(new Request("http://test.local"), ctx({ quizId })),
    );
    const player = seedPlayer(db, sessionId, "Hráč");

    await signUp("bob@example.com", "Bob");

    const quizzes = await body<{ quizzes: unknown[] }>(await listQuizzes());
    const sessions = await body<{ sessions: unknown[] }>(await listSessions());
    expect(quizzes.quizzes).toEqual([]);
    expect(sessions.sessions).toEqual([]);

    const responses = await Promise.all([
      quizDetail(new Request("http://test.local"), ctx({ quizId })),
      updateQuiz(post({ title: "Ukradený" }), ctx({ quizId })),
      deleteQuiz(new Request("http://test.local"), ctx({ quizId })),
      addQuestion(post({ text: "A?", options: ["1", "2"] }), ctx({ quizId })),
      updateQuestion(
        post({ text: "B?", options: ["1", "2"] }),
        ctx({ questionId }),
      ),
      deleteQuestion(new Request("http://test.local"), ctx({ questionId })),
      reorder(post({ quizId, orderedIds: [questionId] })),
      startSession(new Request("http://test.local"), ctx({ quizId })),
      adminState(new Request("http://test.local"), ctx({ sessionId })),
      advance(post({ action: "start" }), ctx({ sessionId })),
      removePlayer(
        new Request("http://test.local"),
        ctx({ sessionId, playerId: player }),
      ),
    ]);

    for (const response of responses) {
      expect(response.status).toBe(404);
    }

    expect(db.tables.quizzes[0].title).toBe("Velký kvíz o Josefovi");
    expect(db.tables.questions).toHaveLength(3);
    expect(db.tables.game_sessions).toHaveLength(1);
    expect(db.tables.game_sessions[0].status).toBe("lobby");
    expect(db.tables.players).toHaveLength(1);
  });

  it("nový kvíz patří tomu, kdo ho vytvořil", async () => {
    const anna = await signUp("anna@example.com", "Anna");
    await createQuiz(post({ title: "Annin kvíz" }));

    await signUp("bob@example.com", "Bob");
    await createQuiz(post({ title: "Bobův kvíz" }));

    const titles = await body<{ quizzes: { title: string }[] }>(
      await listQuizzes(),
    );
    expect(titles.quizzes.map((quiz) => quiz.title)).toEqual(["Bobův kvíz"]);
    expect(
      db.tables.quizzes.find((quiz) => quiz.title === "Annin kvíz")?.owner_id,
    ).toBe(anna);
  });
});

describe("správa kvízů", () => {
  beforeEach(async () => {
    await signIn();
  });

  it("vypíše kvízy i počet otázek bez správné odpovědi", async () => {
    seedQuiz(db, [
      { text: "A?", options: ["1", "2"], correctIndex: 0 },
      { text: "B?", options: ["1", "2"], correctIndex: null },
    ]);

    const data = await body<{
      quizzes: { questionCount: number; unfinishedCount: number }[];
    }>(await listQuizzes());

    expect(data.quizzes).toHaveLength(1);
    expect(data.quizzes[0].questionCount).toBe(2);
    expect(data.quizzes[0].unfinishedCount).toBe(1);
  });

  it("vytvoří kvíz a vrátí jeho id", async () => {
    const data = await body<{ quizId: string }>(
      await createQuiz(post({ title: "  Nový   kvíz ", description: "Popis" })),
    );

    expect(data.quizId).toBeTruthy();
    expect(db.tables.quizzes[0].title).toBe("Nový kvíz");
  });

  it("odmítne kvíz bez názvu", async () => {
    expect((await createQuiz(post({ title: "   " }))).status).toBe(400);
    expect((await createQuiz(post({}))).status).toBe(400);
    expect(db.tables.quizzes).toHaveLength(0);
  });

  it("vrátí detail kvízu s otázkami v pořadí", async () => {
    const quizId = seedQuiz(db);

    const data = await body<{
      questions: { position: number; text: string }[];
    }>(await quizDetail(new Request("http://test.local"), ctx({ quizId })));

    expect(data.questions.map((q) => q.position)).toEqual([1, 2, 3]);
  });

  it("smaže kvíz i s otázkami", async () => {
    const quizId = seedQuiz(db);

    await deleteQuiz(new Request("http://test.local"), ctx({ quizId }));

    expect(db.tables.quizzes).toHaveLength(0);
    expect(db.tables.questions).toHaveLength(0);
  });

  it("odmítne neplatný identifikátor kvízu", async () => {
    const response = await quizDetail(
      new Request("http://test.local"),
      ctx({ quizId: "../../tajne" }),
    );

    expect(response.status).toBe(400);
    expect((await body<{ error: string }>(response)).error).toContain(
      "neplatný formát",
    );
  });

  it("vrátí 404 pro kvíz, který neexistuje", async () => {
    const response = await quizDetail(
      new Request("http://test.local"),
      ctx({ quizId: UUID }),
    );

    expect(response.status).toBe(404);
  });
});

describe("správa otázek", () => {
  beforeEach(async () => {
    await signIn();
  });

  it("přidá otázku na konec kvízu", async () => {
    const quizId = seedQuiz(db);

    await addQuestion(
      post({
        text: "Nová otázka?",
        timeLimit: 30,
        options: ["Ano", "Ne"],
        correctIndex: 1,
      }),
      ctx({ quizId }),
    );

    const added = db.tables.questions.at(-1) as Record<string, unknown>;
    expect(added.position).toBe(4);
    expect(added.time_limit).toBe(30);
    expect(added.correct_index).toBe(1);
  });

  it("uloží jen vyplněné možnosti a přepočítá správnou odpověď", async () => {
    const quizId = seedQuiz(db);

    await addQuestion(
      post({
        text: "Tři možnosti?",
        options: ["Ano", "Ne", "", "Možná"],
        correctIndex: 3,
      }),
      ctx({ quizId }),
    );

    const added = db.tables.questions.at(-1) as Record<string, unknown>;
    expect(added.options).toEqual(["Ano", "Ne", "Možná"]);
    expect(added.correct_index).toBe(2);
  });

  it("odmítne otázku s méně než dvěma možnostmi", async () => {
    const quizId = seedQuiz(db);
    const before = db.tables.questions.length;

    const response = await addQuestion(
      post({ text: "Jen jedna?", options: ["Ano", "  "] }),
      ctx({ quizId }),
    );

    expect(response.status).toBe(400);
    expect(db.tables.questions).toHaveLength(before);
  });

  it("upraví i smaže otázku", async () => {
    seedQuiz(db);
    const questionId = db.tables.questions[0].id as string;

    await updateQuestion(
      post({ text: "Upravená?", options: ["A", "B"], correctIndex: 0 }),
      ctx({ questionId }),
    );
    expect(db.tables.questions[0].text).toBe("Upravená?");

    await deleteQuestion(new Request("http://test.local"), ctx({ questionId }));
    expect(db.tables.questions).toHaveLength(2);
  });

  it("přerovná otázky podle zaslaného pořadí", async () => {
    const quizId = seedQuiz(db);
    const ids = db.tables.questions.map((q) => q.id as string);
    const reversed = [...ids].reverse();

    const response = await reorder(post({ quizId, orderedIds: reversed }));
    expect(response.status).toBe(200);

    for (const [index, id] of reversed.entries()) {
      const question = db.tables.questions.find((q) => q.id === id);
      expect(question?.position).toBe(index + 1);
    }
  });

  it("odmítne neúplný seznam při přerovnání", async () => {
    const quizId = seedQuiz(db);
    const ids = db.tables.questions.map((q) => q.id as string);

    const response = await reorder(post({ quizId, orderedIds: [ids[0]] }));

    expect(response.status).toBe(409);
    expect((await body<{ error: string }>(response)).error).toContain(
      "Načti prosím stránku znovu",
    );
  });

  it("odmítne přerovnání s cizí otázkou", async () => {
    const quizId = seedQuiz(db);
    const otherQuizId = seedQuiz(db);
    const mine = db.tables.questions
      .filter((q) => q.quiz_id === quizId)
      .map((q) => q.id as string);
    const foreign = db.tables.questions.find((q) => q.quiz_id === otherQuizId)
      ?.id as string;

    const response = await reorder(
      post({ quizId, orderedIds: [mine[0], mine[1], foreign] }),
    );

    expect(response.status).toBe(409);
  });
});

describe("řízení živé hry", () => {
  beforeEach(async () => {
    await signIn();
  });

  it("spustí hru a vrátí PIN", async () => {
    const quizId = seedQuiz(db);

    const data = await body<{ sessionId: string; pin: string }>(
      await startSession(new Request("http://test.local"), ctx({ quizId })),
    );

    expect(data.pin).toMatch(/^[0-9]{6}$/);
    expect(db.tables.game_sessions).toHaveLength(1);
  });

  it("nespustí kvíz, kde chybí správná odpověď", async () => {
    const quizId = seedQuiz(db, [
      { text: "A?", options: ["1", "2"], correctIndex: null },
    ]);

    const response = await startSession(
      new Request("http://test.local"),
      ctx({ quizId }),
    );

    expect(response.status).toBe(400);
    expect((await body<{ error: string }>(response)).error).toContain("#1");
  });

  it("panel moderátora vidí správnou odpověď už během otázky", async () => {
    const quizId = seedQuiz(db);
    const { sessionId } = await body<{ sessionId: string }>(
      await startSession(new Request("http://test.local"), ctx({ quizId })),
    );
    seedPlayer(db, sessionId, "Anna");

    await advance(post({ action: "start" }), ctx({ sessionId }));

    const data = await body<{
      question: { correctIndex: number };
      session: { status: string };
    }>(await adminState(new Request("http://test.local"), ctx({ sessionId })));

    expect(data.session.status).toBe("question");
    expect(data.question.correctIndex).toBe(0);
  });

  it("posouvá hru akcemi start → reveal → next", async () => {
    const quizId = seedQuiz(db);
    const { sessionId } = await body<{ sessionId: string }>(
      await startSession(new Request("http://test.local"), ctx({ quizId })),
    );
    seedPlayer(db, sessionId, "Anna");

    const started = await body<{ session: { status: string } }>(
      await advance(post({ action: "start" }), ctx({ sessionId })),
    );
    expect(started.session.status).toBe("question");

    const revealed = await body<{ session: { status: string } }>(
      await advance(post({ action: "reveal" }), ctx({ sessionId })),
    );
    expect(revealed.session.status).toBe("reveal");

    const next = await body<{ session: { currentQuestionIndex: number } }>(
      await advance(post({ action: "next" }), ctx({ sessionId })),
    );
    expect(next.session.currentQuestionIndex).toBe(1);

    const finished = await body<{ session: { status: string } }>(
      await advance(post({ action: "finish" }), ctx({ sessionId })),
    );
    expect(finished.session.status).toBe("finished");
  });

  it("odmítne neznámou akci", async () => {
    const quizId = seedQuiz(db);
    const { sessionId } = await body<{ sessionId: string }>(
      await startSession(new Request("http://test.local"), ctx({ quizId })),
    );

    for (const action of ["smazat", "", null, 1, ["start"]]) {
      const response = await advance(post({ action }), ctx({ sessionId }));
      expect(response.status).toBe(400);
    }
  });

  it("odebere hráče z čekárny a sníží počítadlo", async () => {
    const quizId = seedQuiz(db);
    const { sessionId } = await body<{ sessionId: string }>(
      await startSession(new Request("http://test.local"), ctx({ quizId })),
    );
    const anna = seedPlayer(db, sessionId, "Anna");
    seedPlayer(db, sessionId, "Bob");

    const data = await body<{
      players: { nickname: string }[];
      session: { playerCount: number };
    }>(
      await removePlayer(
        new Request("http://test.local"),
        ctx({ sessionId, playerId: anna }),
      ),
    );

    expect(data.players.map((p) => p.nickname)).toEqual(["Bob"]);
    expect(data.session.playerCount).toBe(1);
    expect(db.tables.players).toHaveLength(1);
  });

  it("smaže i odpovědi odebraného hráče", async () => {
    const quizId = seedQuiz(db);
    const { sessionId } = await body<{ sessionId: string }>(
      await startSession(new Request("http://test.local"), ctx({ quizId })),
    );
    const anna = seedPlayer(db, sessionId, "Anna");

    db.tables.answers.push({
      id: "a1",
      session_id: sessionId,
      question_id: db.tables.questions[0].id,
      player_id: anna,
      option_index: 0,
      is_correct: true,
      points: 900,
      answered_at: new Date().toISOString(),
    });

    await removePlayer(
      new Request("http://test.local"),
      ctx({ sessionId, playerId: anna }),
    );

    expect(db.tables.answers).toHaveLength(0);
  });

  it("neodebere hráče z cizí hry", async () => {
    const quizId = seedQuiz(db);
    const { sessionId } = await body<{ sessionId: string }>(
      await startSession(new Request("http://test.local"), ctx({ quizId })),
    );
    const other = await body<{ sessionId: string }>(
      await startSession(
        new Request("http://test.local"),
        ctx({ quizId: seedQuiz(db) }),
      ),
    );
    const cizi = seedPlayer(db, other.sessionId, "Cizinec");

    const response = await removePlayer(
      new Request("http://test.local"),
      ctx({ sessionId, playerId: cizi }),
    );

    expect(response.status).toBe(404);
    expect(db.tables.players).toHaveLength(1);
  });

  it("odmítne neplatný identifikátor hráče", async () => {
    const quizId = seedQuiz(db);
    const { sessionId } = await body<{ sessionId: string }>(
      await startSession(new Request("http://test.local"), ctx({ quizId })),
    );

    const response = await removePlayer(
      new Request("http://test.local"),
      ctx({ sessionId, playerId: "neco" }),
    );

    expect(response.status).toBe(400);
  });

  it("v dohrané hře už hráče odebrat nejde", async () => {
    const quizId = seedQuiz(db);
    const { sessionId } = await body<{ sessionId: string }>(
      await startSession(new Request("http://test.local"), ctx({ quizId })),
    );
    const anna = seedPlayer(db, sessionId, "Anna");
    await advance(post({ action: "finish" }), ctx({ sessionId }));

    const response = await removePlayer(
      new Request("http://test.local"),
      ctx({ sessionId, playerId: anna }),
    );

    expect(response.status).toBe(409);
    expect(db.tables.players).toHaveLength(1);
  });

  it("vypíše rozehrané hry i s názvem kvízu", async () => {
    const quizId = seedQuiz(db);
    await startSession(new Request("http://test.local"), ctx({ quizId }));

    const data = await body<{
      sessions: { pin: string; status: string; quizTitle: string }[];
    }>(await listSessions());

    expect(data.sessions).toHaveLength(1);
    expect(data.sessions[0].status).toBe("lobby");
    expect(data.sessions[0].quizTitle).toBe("Velký kvíz o Josefovi");
  });
});
