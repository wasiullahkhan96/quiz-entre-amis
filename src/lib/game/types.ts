// Shapes returned by the API. Shared by server and browser code.

export type GameStatus = "lobby" | "question" | "reveal" | "board" | "ended" | "abandoned";

/** A player's chosen avatar. Absent when they picked none (older clients): show initials. */
export type PlayerAvatar = {
  emoji?: string;
  /** Short-lived, game-scoped URL of their selfie. May stop loading once cleaned up. */
  url?: string;
};

export type RankedPlayer = {
  id: string;
  name: string;
  avatar?: PlayerAvatar;
  score: number;
  /** Points won on the last revealed question, streak bonus included. */
  lastPoints: number;
  streak?: number;
  /** 1-based; tied scores share a rank. */
  rank: number;
};

type Clock = {
  interlude?: import("./party").BreakView;
  /** Database clock when the view was built (ms since epoch); align countdowns with it. */
  serverNow: number;
};

export type HostQuestion = {
  index: number;
  q: string;
  a: string[];
  t: number;
  imageUrl: string | null;
  /** When answers close (ms since epoch, database clock). */
  deadline: number;
  /** Only set once the question is revealed. */
  correct: number | null;
  /** Answers per choice; only set once revealed. */
  counts: number[] | null;
};

export type HostView = Clock & {
  role: "host";
  gameId: string;
  pin: string;
  locale: "fr" | "en";
  status: GameStatus;
  version: number;
  total: number;
  players: RankedPlayer[];
  wagerRound?: boolean;
  answeredCount: number;
  question: HostQuestion | null;
  nextGameId: string | null;
};

export type PlayerQuestion = {
  index: number;
  q: string;
  a: string[];
  t: number;
  imageUrl: string | null;
  deadline: number;
  /** The choice this player sent, if any. */
  myChoice: number | null;
};

export type PlayerResult = {
  answered: boolean;
  correct: boolean;
  points: number;
  correctChoice: number;
};

export type PlayerView = Clock & {
  role: "player";
  gameId: string;
  status: GameStatus;
  version: number;
  total: number;
  me: RankedPlayer;
  playerCount: number;
  wagered?: boolean;
  question: PlayerQuestion | null;
  /** Set during the reveal and the leaderboard for the question just played. */
  result: PlayerResult | null;
  nextGameId: string | null;
};

export type AnswerOutcome = "ok" | "closed" | "late" | "duplicate" | "invalid";

export type HostAction = "start" | "next" | "reveal" | "board" | "replay";

export type GameResult = {
  gameId: string;
  endedAt: string;
  players: Pick<RankedPlayer, "name" | "score" | "rank">[];
};
