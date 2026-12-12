"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Reactions } from "@/components/party/Reactions";
import { Card, Trophy } from "@/components/party/Card";
import { Break } from "@/components/party/Break";
import { COLORS, KEYS } from "@/components/answerStyle";
import { StatusCard } from "@/components/StatusCard";
import { TopBar } from "@/components/TopBar";
import { Avatar } from "@/components/Avatar";
import type { Locale } from "@/i18n/config";
import { fmt, ordinal } from "@/i18n/format";
import type { Dictionary } from "@/i18n/get-dictionary";
import { api } from "@/lib/client/api";
import { store } from "@/lib/client/store";
import { useBrowserValue } from "@/lib/client/useBrowserValue";
import { useCountdown, useLiveView } from "@/lib/client/useLiveView";
import type { PlayerView } from "@/lib/game/types";
import s from "./player.module.css";

type T = Pick<Dictionary, "player" | "live" | "common">;

export function PlayerGame({ lang, gameId, t }: { lang: Locale; gameId: string; t: T }) {
  const token = useBrowserValue(() => store.playerToken(gameId));
  if (token === undefined) return <Screen lang={lang} t={t} tag={t.live.loading} />;
  if (!token) return <NotInGame lang={lang} t={t} />;
  return <PlayerLive lang={lang} gameId={gameId} token={token} t={t} />;
}

function PlayerLive({ lang, gameId, token, t }: { lang: Locale; gameId: string; token: string; t: T }) {
  const router = useRouter();
  /** The choice tapped but not yet confirmed by the server. */
  const [pending, setPending] = useState<{ index: number; choice: number } | null>(null);
  const load = useCallback(() => api.playerView(gameId, token), [gameId, token]);
  const { view, setView, error, offline, refresh, serverNow } = useLiveView<PlayerView>({
    load,
    topics: [`game:${gameId}`],
    pollMs: 5000,
    wakeAt: (v) => (v.status === "question" && v.question ? v.question.deadline + 1600 : null),
  });

  // Rematch: follow the host to the new game with the same token.
  const next = view?.nextGameId;
  useEffect(() => {
    if (!next) return;
    store.setPlayerToken(next, token);
    router.replace(`/${lang}/game/${next}`);
  }, [next, token, lang, router]);

  const answer = async (index: number, choice: number) => {
    if (pending) return;
    setPending({ index, choice });
    try {
      setView((await api.answer(gameId, token, index, choice)).view);
    } catch {
      void refresh();
    } finally {
      setPending(null);
    }
  };

  if (error) return <NotInGame lang={lang} t={t} />;
  if (!view) return <Screen lang={lang} t={t} tag={t.live.loading} />;

  const tag = `${view.me.name} · ${view.me.score} ${t.common.pts}`;
  const banner = offline && (
    <p className="mute" role="alert" style={{ textAlign: "center", margin: 0 }}>
      {t.live.reconnecting}
    </p>
  );
  const q = view.question;
  const r = view.result;

  if (view.nextGameId)
    return (
      <Screen lang={lang} t={t} tag={tag}>
        {stamp("var(--g)", t.player.rematch)}
      </Screen>
    );

  if (view.status === "question" && q) {
    const sent = q.myChoice !== null || pending?.index === q.index;
    return (
      <Screen lang={lang} t={t} tag={tag} banner={banner}>
        {sent ? (
          message(stamp("var(--b)", t.player.sent), t.player.suspense)
        ) : (
          <AnswerGrid key={q.index} q={q} serverNow={serverNow} onAnswer={(j) => answer(q.index, j)} />
        )}
      </Screen>
    );
  }

  if (view.status === "board" && view.interlude)
    return (
      <Screen lang={lang} t={t} tag={tag} banner={banner}>
        <Break key={view.question!.index} view={view} token={token} lang={lang} refresh={refresh} />
        <Reactions game={gameId} />
      </Screen>
    );
  if ((view.status === "reveal" || view.status === "board") && r) {
    const rank = ordinal(view.me.rank, lang);
    const body =
      view.status === "board"
        ? message(stamp("var(--y)", t.player.leaderboard), t.player.lookAtHost)
        : !r.answered
          ? message(stamp("#fff", t.player.tooLate), t.player.noAnswer)
          : r.correct
            ? message(stamp("var(--g)", t.player.wellDone, `+${r.points}`), fmt(t.player.youAre, { rank }))
            : message(stamp("var(--p)", t.player.missed), fmt(t.player.nextTime, { rank }));
    return (
      <Screen lang={lang} t={t} tag={tag} banner={banner}>
        {body}
        {view.wagered && (
          <strong style={{ textAlign: "center" }}>
            {lang === "en" ? "Final wager" : "Mise finale"} · {r.points > 0 ? "+" : ""}
            {r.points} pts
          </strong>
        )}
        <Reactions game={gameId} />
        {view.status === "reveal" && r.correct && !view.wagered && view.me.streak && view.me.streak >= 2 ? (
          <p className="tag" style={{ alignSelf: "center", textAlign: "center", background: "var(--y)" }}>
            🔥 {fmt(t.player.combo, { n: view.me.streak })}
          </p>
        ) : null}
      </Screen>
    );
  }

  if (view.status === "ended" || view.status === "abandoned") {
    const won = view.me.rank === 1 && view.me.score > 0;
    return (
      <Screen lang={lang} t={t} tag={tag} banner={banner}>
        {won ? <Trophy /> : <Me view={view} />}
        {message(
          stamp("var(--y)", won ? t.player.victory : t.player.finished, ordinal(view.me.rank, lang)),
          fmt(t.player.points, { n: view.me.score }),
        )}
        {view.status === "ended" && <Card view={view} token={token} lang={lang} />}
        <Reactions game={gameId} />
      </Screen>
    );
  }

  return (
    <Screen lang={lang} t={t} tag={tag} banner={banner}>
      <Me view={view} />
      {message(stamp("var(--g)", t.player.youreIn), t.player.startsSoon)}
      <Reactions game={gameId} />
    </Screen>
  );
}

/** The player's own avatar, so they can see their selfie made it in. */
const Me = ({ view }: { view: PlayerView }) => (
  <div className={s.me} data-testid="my-avatar">
    <Avatar name={view.me.name} avatar={view.me.avatar} size={112} />
  </div>
);

function AnswerGrid({
  q,
  serverNow,
  onAnswer,
}: {
  q: NonNullable<PlayerView["question"]>;
  serverNow: () => number;
  onAnswer: (choice: number) => void;
}) {
  const left = useCountdown(q.deadline, serverNow);
  return (
    <>
      <p className={`tag ${s.timer}`} style={{ textAlign: "center", margin: "0 0 10px" }} aria-live="off">
        {q.q} · {left}s
      </p>
      <div className={`${s.grid} ${q.a.length === 2 ? s.two : ""}`}>
        {q.a.map((a, j) => (
          <button key={j} style={{ background: COLORS[j] }} onClick={() => onAnswer(j)} disabled={left === 0}>
            <span className={s.key}>{KEYS[j]}</span>
            <span>{a}</span>
          </button>
        ))}
      </div>
    </>
  );
}

function Screen({
  lang,
  t,
  tag,
  banner,
  children,
}: {
  lang: Locale;
  t: T;
  tag: string;
  banner?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <main className={s.screen}>
      <TopBar lang={lang} tag={tag} t={t.common} />
      {banner}
      {children}
    </main>
  );
}

const stamp = (bg: string, ...lines: string[]) => (
  <div className={s.stamp} style={{ background: bg }}>
    {lines.map((l) => (
      <div key={l} className={s.big}>
        {l}
      </div>
    ))}
  </div>
);

const message = (stampEl: React.ReactNode, text: string) => (
  <div className={s.mid} role="status">
    {stampEl}
    <p className="mute">{text}</p>
  </div>
);

function NotInGame({ lang, t }: { lang: Locale; t: T }) {
  return (
    <Screen lang={lang} t={t} tag={t.common.brand}>
      <StatusCard title={t.player.notInGame} href={`/${lang}`} linkText={t.player.rejoin} />
    </Screen>
  );
}
