import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  gameRecap,
  intermission,
  hostAction,
  hostView,
  joinGame,
  playerView,
  startGame,
  submitAnswer,
} from "@/lib/game/service";
import type { Question } from "@/lib/quiz";
import { createQuiz, getQuiz, quizResults, saveQuiz } from "@/lib/quizzes";
import { db } from "@/lib/supabase/server";

// Small quiz: correct answers are B, A, B.
const QUESTIONS: Question[] = [
  { q: "Q1", a: ["no", "yes"], c: 1, t: 20 },
  { q: "Q2", a: ["yes", "no", "maybe"], c: 0, t: 20 },
  { q: "Q3", a: ["no", "yes"], c: 1, t: 10 },
];

const quizIds: string[] = [];
afterAll(async () => {
  await db().from("quizzes").delete().in("id", quizIds);
});

async function newQuiz() {
  const quiz = await createQuiz("en");
  quizIds.push(quiz.id);
  await saveQuiz(quiz.id, quiz.editToken, { title: "Flow", locale: "en", questions: QUESTIONS });
  return quiz;
}

const code = (p: Promise<unknown>) =>
  p.then(
    () => "resolved",
    (e) => e.code as string,
  );

describe("quizzes", () => {
  it("creates a quiz with sample questions that only the edit token opens", async () => {
    const quiz = await createQuiz("fr");
    quizIds.push(quiz.id);
    expect((await getQuiz(quiz.id, quiz.editToken)).questions.length).toBe(8);
    expect(await code(getQuiz(quiz.id, "x".repeat(43)))).toBe("quiz_not_found");
    expect(await code(getQuiz("not-a-uuid", quiz.editToken))).toBe("quiz_not_found");
  });

  it("rejects invalid quizzes and images from another quiz", async () => {
    const quiz = await createQuiz("fr");
    quizIds.push(quiz.id);
    const bad = { title: "", locale: "fr", questions: [{ q: "Q", a: ["only one"], c: 0, t: 20 }] };
    expect(await code(saveQuiz(quiz.id, quiz.editToken, bad))).toBe("invalid_quiz");

    const foreign = { ...QUESTIONS[0], img: `${crypto.randomUUID()}/abcdefgh12.jpg` };
    expect(await code(saveQuiz(quiz.id, quiz.editToken, { title: "", locale: "fr", questions: [foreign] }))).toBe(
      "foreign_image",
    );
  });
});

describe("a full game", () => {
  let quiz: Awaited<ReturnType<typeof newQuiz>>;
  let game: Awaited<ReturnType<typeof startGame>>;
  let alice: Awaited<ReturnType<typeof joinGame>>;
  let bob: Awaited<ReturnType<typeof joinGame>>;
  let carol: Awaited<ReturnType<typeof joinGame>>;
  const host = (action: Parameters<typeof hostAction>[2], index: number) =>
    hostAction(game.gameId, game.hostToken, action, index);

  beforeAll(async () => {
    quiz = await newQuiz();
    game = await startGame(quiz.id, quiz.editToken);
  });

  it("only lets the quiz's editor host it", async () => {
    expect(await code(startGame(quiz.id, "y".repeat(43)))).toBe("quiz_not_found");
    expect(game.pin).toMatch(/^\d{6}$/);
  });

  it("can't start without players", async () => {
    expect(await code(host("start", -1))).toBe("no_players");
  });

  it("lets players join by PIN and shows them in the lobby", async () => {
    expect(await code(joinGame("000000", "Nobody"))).toBe("game_not_found");
    expect(await code(joinGame(game.pin, "   "))).toBe("invalid_name");
    alice = await joinGame(game.pin, " Alice ");
    bob = await joinGame(game.pin, "Bob");
    carol = await joinGame(game.pin, "Carol");

    const view = await hostView(game.gameId, game.hostToken);
    expect(view.status).toBe("lobby");
    expect(view.players.map((p) => p.name).sort()).toEqual(["Alice", "Bob", "Carol"]);
  });

  it("rejects wrong or cross-game tokens", async () => {
    expect(await code(hostView(game.gameId, alice.playerToken))).toBe("game_not_found");
    expect(await code(playerView(game.gameId, game.hostToken))).toBe("player_not_found");
  });

  it("starts the first question and never sends players the answer", async () => {
    const view = await host("start", -1);
    expect(view.status).toBe("question");
    expect(view.question).toMatchObject({ index: 0, q: "Q1", correct: null, counts: null });

    const pv = await playerView(game.gameId, alice.playerToken);
    expect(pv.question).toMatchObject({ index: 0, a: ["no", "yes"], myChoice: null });
    expect(pv.result).toBeNull();
    expect(JSON.stringify(pv)).not.toMatch(/"c":|"correct(Choice)?":\s*\d/);
    expect(pv.question!.deadline - pv.serverNow).toBeGreaterThan(15_000);
  });

  it("ignores a double click on start", async () => {
    expect(await code(host("start", -1))).toBe("stale_state");
  });

  it("accepts one answer per player and counts them for the host", async () => {
    expect((await submitAnswer(game.gameId, alice.playerToken, 0, 1)).outcome).toBe("ok");
    expect((await submitAnswer(game.gameId, alice.playerToken, 0, 0)).outcome).toBe("duplicate");
    expect((await submitAnswer(game.gameId, bob.playerToken, 1, 0)).outcome).toBe("closed"); // wrong question
    expect((await submitAnswer(game.gameId, bob.playerToken, 0, 3)).outcome).toBe("invalid"); // no answer D
    expect((await submitAnswer(game.gameId, bob.playerToken, 0, 0)).outcome).toBe("ok");

    const view = await hostView(game.gameId, game.hostToken);
    expect(view.answeredCount).toBe(2);
    expect(view.status).toBe("question"); // Carol hasn't answered
  });

  it("scores on reveal: speed points for right answers, zero otherwise", async () => {
    const view = await host("reveal", 0);
    expect(view.status).toBe("reveal");
    expect(view.question).toMatchObject({ correct: 1, counts: [1, 1] });

    const a = await playerView(game.gameId, alice.playerToken);
    expect(a.result).toMatchObject({ answered: true, correct: true, correctChoice: 1 });
    expect(a.me.score).toBeGreaterThanOrEqual(900); // answered within the first seconds
    expect(a.me.rank).toBe(1);

    const b = await playerView(game.gameId, bob.playerToken);
    expect(b.result).toMatchObject({ answered: true, correct: false, points: 0 });
    const c = await playerView(game.gameId, carol.playerToken);
    expect(c.result).toMatchObject({ answered: false, correct: false, points: 0 });
    expect(b.me.rank).toBe(2);
    expect(c.me.rank).toBe(2);

    expect((await submitAnswer(game.gameId, carol.playerToken, 0, 1)).outcome).toBe("closed");
  });

  it("reveals straight away when everyone has answered, with a streak bonus", async () => {
    await host("board", 0);
    expect((await host("next", 0)).question?.index).toBe(1);
    expect(await code(host("next", 0))).toBe("stale_state"); // double click

    const before = (await playerView(game.gameId, alice.playerToken)).me.score;
    await submitAnswer(game.gameId, alice.playerToken, 1, 0);
    await submitAnswer(game.gameId, bob.playerToken, 1, 0);
    const last = await submitAnswer(game.gameId, carol.playerToken, 1, 2);
    expect(last.view.status).toBe("reveal");

    const a = await playerView(game.gameId, alice.playerToken);
    expect(a.me.lastPoints).toBeGreaterThanOrEqual(1000); // ≥900 speed + 100 streak
    expect(a.me.streak).toBe(2);
    expect(a.me.score).toBe(before + a.me.lastPoints);
    const b = await playerView(game.gameId, bob.playerToken);
    expect(b.me.streak).toBe(1);
    expect(b.me.lastPoints).toBeLessThan(1001); // first correct answer: no bonus
  });

  it("refuses late answers and reveals expired questions on the next view", async () => {
    await host("next", 1);
    // Pretend the 10-second question started a minute ago.
    await db()
      .from("games")
      .update({ question_started_at: new Date(Date.now() - 60_000).toISOString() })
      .eq("id", game.gameId);
    expect((await submitAnswer(game.gameId, alice.playerToken, 2, 1)).outcome).toBe("late");
    expect((await hostView(game.gameId, game.hostToken)).status).toBe("reveal");
    expect((await playerView(game.gameId, alice.playerToken)).me.streak).toBe(0);
  });

  it("ends after the last question and records the result", async () => {
    const view = await host("next", 2);
    expect(view.status).toBe("ended");
    expect(view.question).toBeNull();

    const results = await quizResults(quiz.id, quiz.editToken);
    expect(results).toHaveLength(1);
    expect(results[0].players[0]).toMatchObject({ name: "Alice", rank: 1 });
  });

  it("starts a rematch with the same players and keeps the old result", async () => {
    const rematch = await host("replay", 3);
    expect(rematch.gameId).not.toBe(game.gameId);
    expect(rematch.status).toBe("lobby");
    expect(rematch.pin).not.toBe(game.pin);
    expect(rematch.players.every((p) => p.score === 0)).toBe(true);
    expect(rematch.players).toHaveLength(3);

    // Old game points players to the rematch, and their tokens still work there.
    const old = await playerView(game.gameId, bob.playerToken);
    expect(old.nextGameId).toBe(rematch.gameId);
    expect((await playerView(rematch.gameId, bob.playerToken)).me.name).toBe("Bob");

    expect(await code(host("replay", 3))).toBe("already_replayed");
    expect(await quizResults(quiz.id, quiz.editToken)).toHaveLength(1);
  });
});

it("keeps wagers private, settles final stakes once, and isolates the next game", async () => {
  const quiz = await newQuiz();
  const { gameId: id, hostToken: h, pin } = await startGame(quiz.id, quiz.editToken);
  const [a, b, c] = await Promise.all(["Ana", "Ben", "Cam"].map(async (n) => (await joinGame(pin, n)).playerToken));
  const act = (action: Parameters<typeof hostAction>[2], i: number) => hostAction(id, h, action, i);
  await act("start", -1);
  for (const token of [a, b, c]) await submitAnswer(id, token, 0, 1);
  await act("board", 0);
  await expect(intermission(id, h, 0, "risk", -1)).rejects.toThrow();
  await act("next", 0);
  for (const token of [a, b, c]) await submitAnswer(id, token, 1, 0);
  const board = await act("board", 1);
  await intermission(id, h, 1, "risk", -1);
  for (const t of [a, b]) await intermission(id, t, 1, "pick", 2);
  expect((await playerView(id, b)).interlude).toMatchObject({ count: 2, mine: 2, closed: false });
  expect((await hostView(id, h)).interlude?.totals).toBeUndefined();
  await expect(intermission(id, b, 1, "pick", 0)).rejects.toThrow();
  await expect(act("next", 1)).rejects.toThrow();
  await intermission(id, h, 1, "close", -1);
  await act("next", 1);
  await submitAnswer(id, a, 2, 1);
  await submitAnswer(id, b, 2, 0);
  await submitAnswer(id, c, 2, 1);
  const score = (n: string) => board.players.find((p) => p.name === n)!.score;
  expect((await playerView(id, a)).me.score).toBe(score("Ana") * 2);
  expect((await playerView(id, b)).me.score).toBe(0);
  expect((await playerView(id, c)).me.score).toBeGreaterThan(score("Cam"));
  const end = await act("next", 2);
  expect((await quizResults(quiz.id, quiz.editToken))[0].players).toEqual(
    end.players.map(({ name, score, rank }) => ({ name, score, rank })),
  );
  await expect(gameRecap(id, b, true)).rejects.toThrow();
  expect(await gameRecap(id, a, false)).toEqual({ correct: 3, best: 3 });
  const replay = await act("replay", 3);
  expect(replay.players.every((p) => !p.score)).toBe(true);
  expect(replay.interlude).toBeUndefined();
});

describe("player avatars", () => {
  const seg = (m: number, p: number[]) => [0xff, m, (p.length + 2) >> 8, (p.length + 2) & 255, ...p];
  const selfie = () =>
    new File(
      [
        new Uint8Array([
          0xff, 0xd8, ...seg(0xe0, [74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]),
          ...seg(0xc0, [8, 1, 0, 1, 0, 1, 1, 0x11, 0]), ...seg(0xda, [1, 1, 0, 0, 63, 0]), 1, 2, 0xff, 0xd9,
        ]),
      ],
      "selfie.jpg",
      { type: "image/jpeg" },
    );

  it("stores selfies privately, keeps names apart, and carries avatars into a rematch", async () => {
    const quiz = await newQuiz();
    const game = await startGame(quiz.id, quiz.editToken);
    const pin = game.pin;
    const mira = await joinGame(pin, "Mira", { photo: selfie() });
    await joinGame(pin, "Ben", { emoji: "🐸" });
    await joinGame(pin, "Old");
    expect(await code(joinGame(pin, "Eve", { emoji: "🍕" }))).toBe("invalid_avatar");

    const view = await hostView(game.gameId, game.hostToken);
    const byName = Object.fromEntries(view.players.map((p) => [p.name, p.avatar]));
    expect(byName.Mira?.url).toMatch(new RegExp(`^/api/games/${game.gameId}/avatars/${mira.playerId}\\?`));
    expect(byName.Ben).toEqual({ emoji: "🐸" });
    expect(byName.Old).toBeUndefined();

    // Private bucket: no public URL works, only the server can read it.
    const { data: row } = await db().from("players").select("avatar_path").eq("id", mira.playerId).single();
    const pub = db().storage.from("player-avatars").getPublicUrl(row!.avatar_path!).data.publicUrl;
    expect((await fetch(pub)).ok).toBe(false);
    expect((await db().storage.from("player-avatars").download(row!.avatar_path!)).data?.size).toBeGreaterThan(0);

    // Play to the end and rematch.
    await hostAction(game.gameId, game.hostToken, "start", -1);
    for (let i = 0; i < 3; i++) {
      await hostAction(game.gameId, game.hostToken, "reveal", i);
      await hostAction(game.gameId, game.hostToken, "next", i);
    }
    const rematch = await hostAction(game.gameId, game.hostToken, "replay", 3);
    const again = Object.fromEntries(rematch.players.map((p) => [p.name, p.avatar]));
    expect(again.Mira?.url).toMatch(new RegExp(`^/api/games/${rematch.gameId}/avatars/`));
    expect(again.Ben).toEqual({ emoji: "🐸" });
    expect((await playerView(rematch.gameId, mira.playerToken)).me.avatar?.url).toBeTruthy();
  });

  it("only offers selfies for deletion once no recent game uses them", async () => {
    const { data } = await db().rpc("expired_player_avatars", { p_keep_hours: 12, p_limit: 1000 });
    const { data: recent } = await db().from("players").select("avatar_path").not("avatar_path", "is", null);
    const inUse = new Set((recent ?? []).map((r) => r.avatar_path));
    // Everything uploaded by this test run is recent, so none of it is offered.
    expect((data as string[]).filter((p) => inUse.has(p))).toEqual([]);
  });
});
