import "server-only";
import { AppError, badRequest, conflict, notFound, UNIQUE_VIOLATION } from "@/lib/errors";
import { quizSchema } from "@/lib/quiz";
import { authorizeQuiz, imageUrl, isUuid } from "@/lib/quizzes";
import { breakView, partyFor, recap, standings, stakes, type Party, type Snapshot, type Answer } from "./party";
import { db } from "@/lib/supabase/server";
import {
  avatarsAvailable,
  avatarView,
  checkEmoji,
  isMissingAvatarSchema,
  readSelfie,
  removeSelfies,
  storeSelfie,
} from "./avatars";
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

/**
 * Adds a player. The avatar is optional and kept apart from the nickname: an
 * emoji from the fixed list and/or a selfie (validated, then stored privately).
 */
export async function joinGame(pin: string, rawName: string, avatar: { emoji?: string | null; photo?: File | null } = {}) {
  const name = rawName.trim();
  if (!/^[0-9]{6}$/.test(pin)) throw badRequest("invalid_pin");
  if (name.length < 1 || name.length > 16) throw badRequest("invalid_name");
  const emoji = checkEmoji(avatar.emoji);
  const selfie = avatar.photo ? await readSelfie(avatar.photo) : null;

  const { data: game, error } = await db().from("games").select("id").eq("pin", pin).in("status", LIVE).maybeSingle();
  if (error) throw error;
  if (!game) throw notFound("game");

  const { count } = await db().from("players").select("id", { count: "exact", head: true }).eq("game_id", game.id);
  if ((count ?? 0) >= MAX_PLAYERS) throw conflict("game_full");

  const withAvatar = avatarsAvailable() && (emoji || selfie);
  const avatarPath = withAvatar && selfie ? await storeSelfie(game.id, selfie) : null;
  const playerToken = newToken();
  const insert = (avatar: boolean) =>
    db()
      .from("players")
      .insert({
        game_id: game.id,
        name,
        token_hash: hashToken(playerToken),
        ...(avatar && { avatar_emoji: emoji, avatar_path: avatarPath }),
      })
      .select("id")
      .single();
  let { data: player, error: insertError } = await insert(!!withAvatar);
  if (withAvatar && isMissingAvatarSchema(insertError)) {
    ({ data: player, error: insertError } = await insert(false));
    if (avatarPath) await removeSelfies([avatarPath]).catch(() => {});
  }
  if (insertError || !player) {
    if (avatarPath) await removeSelfies([avatarPath]).catch(() => {}); // the sweep catches it otherwise
    throw insertError;
  }
  return { gameId: game.id, playerId: player.id, playerToken };
}

// ---------------------------------------------------------------- host

/**
 * Runs a host button. `index` is the question the host's screen is showing,
 * so a double click or a stale tab can't skip ahead twice.
 */
export async function hostAction(gameId: string, hostToken: string, action: HostAction, index: number) {
  const game = await authorizeHost(gameId, hostToken);
  const pause = breakView(partyFor(questionsOf(game)[index], gameId));
  if (action === "next" && pause && !pause.closed) throw conflict("round_open");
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
  const [players, answers] = await Promise.all([loadPlayers(game), loadAnswers(gameId, game.question_index)]);

  const q = currentQuestion(game);
  const revealed = game.status === "reveal" || game.status === "board";
  return {
    role: "host",
    interlude: game.status === "board" ? breakView(partyFor(q ?? undefined, gameId)) : undefined,
    gameId,
    pin: game.pin,
    locale: game.locale as HostView["locale"],
    status: game.status as GameStatus,
    version: game.version,
    serverNow,
    total: questionsOf(game).length,
    players,
    wagerRound: !!finalRisk(game),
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
  const [players, mine] = await Promise.all([loadPlayers(game), loadMyAnswer(player.id, game.question_index)]);

  const me = players.find((p) => p.id === player.id)!;
  const q = currentQuestion(game);
  const revealed = game.status === "reveal" || game.status === "board";
  return {
    role: "player",
    interlude: game.status === "board" ? breakView(partyFor(q ?? undefined, gameId), player.id) : undefined,
    wagered: finalRisk(game)?.ballots[player.id] !== undefined,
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
      q && revealed ? { answered: !!mine, correct: !!mine?.correct, points: me.lastPoints, correctChoice: q.c } : null,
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

type PlayerScore = Pick<PlayerRow, "id" | "name" | "score" | "last_points" | "streak"> &
  Partial<Pick<PlayerRow, "avatar_emoji" | "avatar_path">>;

/** Players' scores and avatars; just scores if the avatar migration isn't applied. */
async function playerRows(gameId: string): Promise<PlayerScore[]> {
  if (avatarsAvailable()) {
    const { data, error } = await db()
      .from("players")
      .select("id, name, score, last_points, streak, avatar_emoji, avatar_path")
      .eq("game_id", gameId);
    if (!error) return data;
    if (!isMissingAvatarSchema(error)) throw error;
  }
  const { data, error } = await db().from("players").select("id, name, score, last_points, streak").eq("game_id", gameId);
  if (error) throw error;
  return data;
}

async function loadPlayers(game: GameRow): Promise<RankedPlayer[]> {
  const gameId = game.id;
  const data = await playerRows(gameId);
  const showStreak = process.env.DISABLE_STREAK_DISPLAY !== "1";
  return standings(
    data.map((p) => ({
      id: p.id,
      name: p.name,
      avatar: avatarView(gameId, { id: p.id, avatar_emoji: p.avatar_emoji ?? null, avatar_path: p.avatar_path ?? null }),
      score: p.score,
      lastPoints: p.last_points,
      streak: showStreak ? p.streak : undefined,
    })),
    finalRisk(game),
  );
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

const questionsOf = (game: GameRow) => game.questions as Snapshot[];

function currentQuestion(game: GameRow): Snapshot | null {
  if (!["question", "reveal", "board"].includes(game.status)) return null;
  return questionsOf(game)[game.question_index] ?? null;
}

const deadlineOf = (game: GameRow, q: Snapshot) => new Date(game.question_started_at!).getTime() + q.t * 1000;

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

function finalRisk(game: GameRow) {
  const qs = questionsOf(game);
  if (game.status === "ended" || (game.question_index === qs.length - 1 && ["board", "reveal"].includes(game.status)))
    return partyFor(qs.at(-2), game.id)?.risk;
}

// Breaks only run on the board. A version guard protects transitions, and
// a separate revision serializes private wagers without broadcasting each choice.
export async function intermission(
  gameId: string,
  token: string,
  index: number,
  action: "risk" | "close" | "pick",
  choice: number,
) {
  const player = action === "pick" ? await authorizePlayer(gameId, token) : null;
  if (!player) await authorizeHost(gameId, token);
  for (let attempt = 0; attempt < 45; attempt++) {
    const game = await loadGame(gameId);
    if (game.status !== "board" || game.question_index !== index) throw conflict("stale_state");
    const qs = questionsOf(game);
    const q = qs[index];
    const old = q.party?.revision;
    const party: Party = partyFor(q, gameId) ?? { gameId, revision: 0 };
    const active = party.risk;
    if (action === "pick" && player) {
      if (!active || active.closed || !Number.isInteger(choice) || choice < 0 || choice >= active.options.length)
        throw conflict("invalid_pick");
      if (active.ballots[player.id] !== undefined) throw conflict("duplicate");
      active.ballots[player.id] = choice;
    } else if (action === "close") {
      if (!active || active.closed) throw conflict("closed");
      active.closed = true;
    } else {
      if (active || action !== "risk") throw conflict("round_open");
      if (index !== qs.length - 2) throw conflict("not_final");
      party.risk = {
        options: stakes.map((n) => n + "%"),
        closed: false,
        ballots: {},
      };
    }
    party.revision = (old ?? 0) + 1;
    q.party = party;
    const path = "questions->" + index + "->party->>revision";
    const update = db()
      .from("games")
      .update({ questions: qs, version: game.version + (player ? 0 : 1) })
      .eq("id", gameId)
      .eq("version", game.version)
      .eq("status", "board");
    const { data, error } = await (old === undefined ? update.is(path, null) : update.eq(path, String(old))).select(
      "id",
    );
    if (error) throw error;
    if (data.length) return { ok: true };
    await new Promise((resolve) => setTimeout(resolve, Math.random() * Math.min(300, 25 * (attempt + 1))));
  }
  throw conflict("busy");
}

export async function gameRecap(gameId: string, token: string, host: boolean) {
  const me = host ? null : await authorizePlayer(gameId, token);
  const game = host ? await authorizeHost(gameId, token) : await loadGame(gameId);
  if (game.status !== "ended") throw conflict("not_finished");
  const answers: Answer[] = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await db()
      .from("answers")
      .select("player_id,question_index,correct,points,answered_at")
      .eq("game_id", gameId)
      .order("question_index")
      .order("player_id")
      .range(offset, offset + 499);
    if (error) throw error;
    answers.push(...data);
    if (data.length < 500) break;
  }
  const result = recap(await loadPlayers(game), answers);
  if (!me) return result.awards;
  const s = result.stats.find((s) => s.id === me.id)!;
  return { best: s.best, correct: s.correct };
}
