import "server-only";
import { AppError, badRequest, conflict, notFound, UNIQUE_VIOLATION } from "@/lib/errors";
import { type Question, quizSchema } from "@/lib/quiz";
import { authorizeQuiz, imageUrl, isUuid } from "@/lib/quizzes";
import { rankPlayers } from "@/lib/rank";
import { db } from "@/lib/supabase/server";
import { hashToken, newPin, newToken, tokenMatches } from "@/lib/tokens";
import type { Database } from "@/lib/database.types";
import type { AnswerOutcome, GameStatus, HostAction, HostView, PlayerView, RankedPlayer } from "./types";

type GameRow = Database["public"]["Tables"]["games"]["Row"];
type PlayerRow = Database["public"]["Tables"]["players"]["Row"];

export const MAX_PLAYERS = 100;
/** Games left running longer than this are treated as abandoned, freeing their PIN. */
const STALE_AFTER_HOURS = 12;
const LIVE: GameStatus[] = ["lobby", "question", "reveal", "board"];

// ---------------------------------------------------------------- creation

/** Opens a lobby for a quiz. Only someone with the quiz's edit link can host it. */
export async function startGame(quizId: string, editToken: string) {
  const quiz = await authorizeQuiz(quizId, editToken);
  const parsed = quizSchema.shape.questions.safeParse(quiz.questions);
  if (!parsed.success) throw new AppError(422, "quiz_not_playable");

  await abandonStaleGames();
  const hostToken = newToken();
  const game = await withFreshPin<{ id: string; pin: string }>((pin) =>
    db()
      .from("games")
      .insert({
        quiz_id: quiz.id,
        pin,
        host_token_hash: hashToken(hostToken),
        locale: quiz.locale,
        questions: parsed.data,
      })
      .select("id, pin")
      .single(),
  );
  return { gameId: game.id, pin: game.pin, hostToken };
}

export async function joinGame(pin: string, rawName: string) {
  const name = rawName.trim();
  if (!/^[0-9]{6}$/.test(pin)) throw badRequest("invalid_pin");
  if (name.length < 1 || name.length > 16) throw badRequest("invalid_name");

  const { data: game, error } = await db().from("games").select("id").eq("pin", pin).in("status", LIVE).maybeSingle();
  if (error) throw error;
  if (!game) throw notFound("game");

  const { count } = await db().from("players").select("id", { count: "exact", head: true }).eq("game_id", game.id);
  if ((count ?? 0) >= MAX_PLAYERS) throw conflict("game_full");

  const playerToken = newToken();
  const { data: player, error: insertError } = await db()
    .from("players")
    .insert({ game_id: game.id, name, token_hash: hashToken(playerToken) })
    .select("id")
    .single();
  if (insertError) throw insertError;
  return { gameId: game.id, playerId: player.id, playerToken };
}

// ---------------------------------------------------------------- host

/**
 * Runs a host button. `index` is the question the host's screen is showing,
 * so a double click or a stale tab can't skip ahead twice.
 */
export async function hostAction(gameId: string, hostToken: string, action: HostAction, index: number) {
  const game = await authorizeHost(gameId, hostToken);
  if (game.question_index !== index) throw conflict("stale_state");

  switch (action) {
    case "start": {
      if (game.status !== "lobby") throw conflict("stale_state");
      const { count } = await db().from("players").select("id", { count: "exact", head: true }).eq("game_id", gameId);
      if (!count) throw conflict("no_players");
      await rpc("advance_game", { p_game: gameId, p_from_qi: index });
      break;
    }
    case "next": {
      const status = await rpc("advance_game", { p_game: gameId, p_from_qi: index });
      if (!status) throw conflict("stale_state");
      break;
    }
    case "reveal":
      await rpc("reveal_question", { p_game: gameId, p_qi: index });
      break;
    case "board": {
      const { error } = await db()
        .from("games")
        .update({ status: "board" })
        .eq("id", gameId)
        .eq("status", "reveal")
        .eq("question_index", index);
      if (error) throw error;
      break;
    }
    case "replay": {
      if (game.status !== "ended") throw conflict("stale_state");
      const newId = await withFreshPin<{ id: string }>(async (pin) => {
        const { data, error } = await db().rpc("replay_game", { p_game: gameId, p_pin: pin });
        return { data: data ? { id: data } : null, error };
      }).catch((e) => {
        if (e instanceof AppError && e.code === "rpc_failed") throw conflict("already_replayed");
        throw e;
      });
      return hostView(newId.id, hostToken);
    }
  }
  return hostView(gameId, hostToken);
}

export async function hostView(gameId: string, hostToken: string): Promise<HostView> {
  await authorizeHost(gameId, hostToken);
  const serverNow = await sync(gameId);
  const game = await loadGame(gameId);
  const [players, answers] = await Promise.all([
    loadPlayers(gameId),
    loadAnswers(gameId, game.question_index),
  ]);

  const q = currentQuestion(game);
  const revealed = game.status === "reveal" || game.status === "board";
  return {
    role: "host",
    gameId,
    pin: game.pin,
    locale: game.locale as HostView["locale"],
    status: game.status as GameStatus,
    version: game.version,
    serverNow,
    total: questionsOf(game).length,
    players,
    answeredCount: answers.length,
    question: q && {
      index: game.question_index,
      q: q.q,
      a: q.a,
      t: q.t,
      imageUrl: q.img ? imageUrl(q.img) : null,
      deadline: deadlineOf(game, q),
      correct: revealed ? q.c : null,
      counts: revealed ? q.a.map((_, j) => answers.filter((a) => a.choice === j).length) : null,
    },
    nextGameId: game.next_game_id,
  };
}

// ---------------------------------------------------------------- players

export async function submitAnswer(gameId: string, playerToken: string, index: number, choice: number) {
  const player = await authorizePlayer(gameId, playerToken);
  if (!Number.isInteger(index) || !Number.isInteger(choice)) throw badRequest();
  const outcome = (await rpc("submit_answer", {
    p_game: gameId,
    p_player: player.id,
    p_qi: index,
    p_choice: choice,
  })) as AnswerOutcome;
  return { outcome, view: await playerView(gameId, playerToken) };
}

export async function playerView(gameId: string, playerToken: string): Promise<PlayerView> {
  const player = await authorizePlayer(gameId, playerToken);
  const serverNow = await sync(gameId);
  const game = await loadGame(gameId);
  const [players, mine] = await Promise.all([loadPlayers(gameId), loadMyAnswer(player.id, game.question_index)]);

  const me = players.find((p) => p.id === player.id)!;
  const q = currentQuestion(game);
  const revealed = game.status === "reveal" || game.status === "board";
  return {
    role: "player",
    gameId,
    status: game.status as GameStatus,
    version: game.version,
    serverNow,
    total: questionsOf(game).length,
    me,
    playerCount: players.length,
    question: q && {
      index: game.question_index,
      q: q.q,
      a: q.a,
      t: q.t,
      imageUrl: q.img ? imageUrl(q.img) : null,
      deadline: deadlineOf(game, q),
      myChoice: mine?.choice ?? null,
    },
    result:
      q && revealed
        ? { answered: !!mine, correct: !!mine?.correct, points: me.lastPoints, correctChoice: q.c }
        : null,
    nextGameId: game.next_game_id,
  };
}

// ---------------------------------------------------------------- helpers

async function authorizeHost(gameId: string, token: string): Promise<GameRow> {
  if (!isUuid(gameId)) throw notFound("game");
  const game = await loadGame(gameId).catch(() => null);
  if (!game || !tokenMatches(token, game.host_token_hash)) throw notFound("game");
  return game;
}

async function authorizePlayer(gameId: string, token: string): Promise<PlayerRow> {
  if (!isUuid(gameId)) throw notFound("player");
  const { data, error } = await db()
    .from("players")
    .select("*")
    .eq("game_id", gameId)
    .eq("token_hash", hashToken(token))
    .maybeSingle();
  if (error) throw error;
  if (!data) throw notFound("player");
  return data;
}

async function loadGame(gameId: string): Promise<GameRow> {
  const { data, error } = await db().from("games").select("*").eq("id", gameId).maybeSingle();
  if (error) throw error;
  if (!data) throw notFound("game");
  return data;
}

async function loadPlayers(gameId: string): Promise<RankedPlayer[]> {
  const { data, error } = await db().from("players").select("id, name, score, last_points, streak").eq("game_id", gameId);
  if (error) throw error;
  const showStreak = process.env.DISABLE_STREAK_DISPLAY !== "1";
  return rankPlayers(data.map((p) => ({
    id: p.id,
    name: p.name,
    score: p.score,
    lastPoints: p.last_points,
    streak: showStreak ? p.streak : undefined,
  })));
}

async function loadAnswers(gameId: string, index: number) {
  if (index < 0) return [];
  const { data, error } = await db().from("answers").select("choice").eq("game_id", gameId).eq("question_index", index);
  if (error) throw error;
  return data;
}

async function loadMyAnswer(playerId: string, index: number) {
  if (index < 0) return null;
  const { data, error } = await db()
    .from("answers")
    .select("choice, correct")
    .eq("player_id", playerId)
    .eq("question_index", index)
    .maybeSingle();
  if (error) throw error;
  return data;
}

const questionsOf = (game: GameRow) => game.questions as Question[];

function currentQuestion(game: GameRow): Question | null {
  if (!["question", "reveal", "board"].includes(game.status)) return null;
  return questionsOf(game)[game.question_index] ?? null;
}

const deadlineOf = (game: GameRow, q: Question) => new Date(game.question_started_at!).getTime() + q.t * 1000;

/** Reveals an expired question and returns the database clock (ms). */
async function sync(gameId: string): Promise<number> {
  return new Date((await rpc("sync_game", { p_game: gameId })) as string).getTime();
}

type Fns = Database["public"]["Functions"];
async function rpc<F extends keyof Fns>(fn: F, args: Fns[F]["Args"]): Promise<Fns[F]["Returns"]> {
  const { data, error } = await db().rpc(fn, args as never);
  if (error) throw error;
  return data as Fns[F]["Returns"];
}

async function abandonStaleGames() {
  const cutoff = new Date(Date.now() - STALE_AFTER_HOURS * 3600_000).toISOString();
  await db().from("games").update({ status: "abandoned" }).in("status", LIVE).lt("created_at", cutoff);
}

/** Retries an insert with new PINs while it collides with a live game's PIN. */
async function withFreshPin<T>(
  insert: (pin: string) => PromiseLike<{ data: T | null; error: { code?: string } | null }>,
): Promise<T> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const { data, error } = await insert(newPin());
    if (error?.code === UNIQUE_VIOLATION) continue;
    if (error) throw error;
    if (data == null) throw new AppError(409, "rpc_failed");
    return data;
  }
  throw new AppError(503, "no_free_pin");
}
