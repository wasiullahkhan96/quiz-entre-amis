import type { AnswerOutcome, GameResult, HostAction, HostView, PlayerView } from "@/lib/game/types";
import type { QuizInput } from "@/lib/quiz";

/** An API error with its stable code (e.g. "game_not_found"), or "network" when offline. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

async function call<T>(method: string, path: string, opts: { token?: string; json?: unknown; form?: FormData } = {}) {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      cache: "no-store",
      headers: {
        ...(opts.json !== undefined && { "content-type": "application/json" }),
        ...(opts.token && { authorization: `Bearer ${opts.token}` }),
      },
      body: opts.form ?? (opts.json !== undefined ? JSON.stringify(opts.json) : undefined),
    });
  } catch {
    throw new ApiError(0, "network");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string }).error ?? "server_error");
  return data as T;
}

export type EditableQuiz = QuizInput & { id: string; updatedAt: string; imageUrls: Record<string, string> };

export const api = {
  party: (
    game: string,
    token: string,
    index: number,
    action: "vote" | "risk" | "close" | "pick",
    kind: "vote" | "risk",
    choice?: number,
    prompt?: string,
  ) => call("POST", "/games/" + game + "/party", { token, json: { index, action, kind, choice, prompt } }),
  awards: (game: string, token: string) =>
    call<import("../game/party").Awards>("GET", "/games/" + game + "/party?host", { token }),
  stats: (game: string, token: string) =>
    call<{ correct: number; best: number }>("GET", "/games/" + game + "/party", { token }),
  uploadAudio: (id: string, token: string, file: File) => {
    const form = new FormData();
    form.set("file", file);
    return call<{ path: string }>("POST", "/quizzes/" + id + "/audio", { token, form });
  },
  clip: (path: string, token: string, game?: string) =>
    call<{ url: string }>(
      "GET",
      "/quizzes/" + path.split("/")[0] + "/audio?" + new URLSearchParams(game ? { game } : { path }),
      { token },
    ),
  createQuiz: (locale: string) => call<{ id: string; editToken: string }>("POST", "/quizzes", { json: { locale } }),
  getQuiz: (id: string, token: string) => call<EditableQuiz>("GET", `/quizzes/${id}`, { token }),
  saveQuiz: (id: string, token: string, quiz: QuizInput) =>
    call<EditableQuiz>("PUT", `/quizzes/${id}`, { token, json: quiz }),
  uploadImage: (id: string, token: string, file: Blob) => {
    const form = new FormData();
    form.set("file", file, "image.jpg");
    return call<{ path: string; url: string }>("POST", `/quizzes/${id}/images`, { token, form });
  },
  results: (id: string, token: string) => call<GameResult[]>("GET", `/quizzes/${id}/results`, { token }),

  startGame: (quizId: string, editToken: string) =>
    call<{ gameId: string; pin: string; hostToken: string }>("POST", "/games", { token: editToken, json: { quizId } }),
  join: (pin: string, name: string) =>
    call<{ gameId: string; playerId: string; playerToken: string }>("POST", "/games/join", { json: { pin, name } }),
  hostView: (gameId: string, token: string) => call<HostView>("GET", `/games/${gameId}/host`, { token }),
  hostAction: (gameId: string, token: string, action: HostAction, index: number) =>
    call<HostView>("POST", `/games/${gameId}/host`, { token, json: { action, index } }),
  playerView: (gameId: string, token: string) => call<PlayerView>("GET", `/games/${gameId}/player`, { token }),
  answer: (gameId: string, token: string, index: number, choice: number) =>
    call<{ outcome: AnswerOutcome; view: PlayerView }>("POST", `/games/${gameId}/answer`, {
      token,
      json: { index, choice },
    }),
};
