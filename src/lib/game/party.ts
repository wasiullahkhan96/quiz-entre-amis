import type { Question } from "../quiz";
import { rankPlayers } from "../rank";
import type { RankedPlayer } from "./types";

export const stakes = [10, 25, 100];
export const emojis = ["👏", "😂", "🔥", "😱", "❤️", "💀"];
export const avatars = ["🐻", "🐸", "🪩", "🦊", "🐙", "👽", "🦄", "🐧"];
export type Break = {
  kind: "vote" | "risk";
  prompt: string;
  options: string[];
  closed: boolean;
  totals?: number[];
  ballots: Record<string, number>;
};
export type Party = { gameId: string; revision: number; poll?: Break; risk?: Break };
export type Snapshot = Question & { party?: Party };
export type BreakView = Pick<Break, "kind" | "prompt" | "options" | "closed"> & {
  mine?: number;
  count: number;
  totals?: number[];
};
export function partyFor(q: Snapshot | undefined, gameId: string) {
  return q?.party?.gameId === gameId ? q.party : undefined;
}
export function breakView(p: Party | undefined, id?: string): BreakView | undefined {
  const round = p?.risk ?? p?.poll;
  if (!round) return;
  const { kind, prompt, options, closed, ballots } = round;
  const values = Object.values(ballots);
  return {
    kind,
    prompt,
    options,
    closed,
    count: round.totals?.reduce((a, b) => a + b, 0) ?? values.length,
    mine: id ? ballots[id] : undefined,
    totals: closed ? (round.totals ?? options.map((_, i) => values.filter((v) => v === i).length)) : undefined,
  };
}

// The DB retains the regular score. Replace only the final round's points
// for players who locked in a stake, using the same projection in history.
export function standings(players: Omit<RankedPlayer, "rank">[], risk?: Break) {
  return rankPlayers(
    players.map((p) => {
      const choice = risk?.ballots[p.id];
      if (!risk?.closed || choice === undefined) return p;
      const before = p.score - p.lastPoints;
      const delta = Math.round((before * stakes[choice]) / 100) * (p.lastPoints > 0 ? 1 : -1);
      return { ...p, score: before + delta, lastPoints: delta };
    }),
  );
}

export type Answer = {
  player_id: string;
  question_index: number;
  correct: boolean | null;
  points: number | null;
  answered_at: string;
};
export function recap(players: RankedPlayer[], answers: Answer[]) {
  const stats = players.map((p) => ({
    id: p.id,
    name: p.name,
    correct: 0,
    run: 0,
    best: 0,
    solo: 0,
    fast: 0,
    rush: 0,
    comeback: 0,
    score: 0,
    worst: 1,
    previous: -2,
  }));
  const byId = new Map(stats.map((s) => [s.id, s]));
  const rounds = new Map<number, Answer[]>();
  for (const a of answers) {
    const group = rounds.get(a.question_index) ?? [];
    group.push(a);
    rounds.set(a.question_index, group);
  }
  for (const i of [...rounds.keys()].sort((a, b) => a - b)) {
    const group = rounds.get(i)!.sort((a, b) => a.answered_at.localeCompare(b.answered_at));
    const hits = group.filter((a) => a.correct);
    for (const a of group) {
      const s = byId.get(a.player_id);
      if (!s) continue;
      if (a === group[0] && !a.correct) s.rush++;
      if (!a.correct) continue;
      s.correct++;
      s.run = s.previous === i - 1 ? s.run + 1 : 1;
      s.previous = i;
      s.best = Math.max(s.best, s.run);
      s.score += (a.points ?? 0) + (s.run > 1 ? 100 : 0);
      if (hits.length === 1 && group.length > 1) s.solo++;
      if (a === hits[0] && hits.length > 1) s.fast++;
    }
    for (const s of stats) s.worst = Math.max(s.worst, 1 + stats.filter((o) => o.score > s.score).length);
  }
  for (const p of players) {
    const s = byId.get(p.id)!;
    s.comeback = Math.max(0, s.worst - p.rank);
  }
  const awards = (["fast", "rush", "solo", "best", "comeback", "correct"] as const).flatMap((key) => {
    const value = Math.max(0, ...stats.map((s) => s[key]));
    const winners = stats.filter((s) => s[key] === value);
    return value && (key !== "best" || value > 1) && (key !== "rush" || players.length > 1)
      ? [{ key, value, winners: winners.map((s) => s.name) }]
      : [];
  });
  return { stats, awards };
}
export type Awards = ReturnType<typeof recap>["awards"];
