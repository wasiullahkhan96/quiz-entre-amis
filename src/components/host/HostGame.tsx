"use client";

import { useRouter } from "next/navigation";
import QRCode from "qrcode";
import { useCallback, useEffect, useState } from "react";
import { COLORS, KEYS } from "@/components/answerStyle";
import { StatusCard } from "@/components/StatusCard";
import { TopBar } from "@/components/TopBar";
import type { Locale } from "@/i18n/config";
import { fmt } from "@/i18n/format";
import type { Dictionary } from "@/i18n/get-dictionary";
import { api, ApiError } from "@/lib/client/api";
import { copyText } from "@/lib/client/copyText";
import { store } from "@/lib/client/store";
import { useBrowserValue } from "@/lib/client/useBrowserValue";
import { useCountdown, useLiveView } from "@/lib/client/useLiveView";
import type { HostAction, HostView, RankedPlayer } from "@/lib/game/types";
import { Intro, Finale } from "@/components/party/Stage";
import { Break } from "@/components/party/Break";
import { Reactions } from "@/components/party/Reactions";
import { Clip } from "@/components/party/Clip";
import { HostAudio } from "./HostAudio";
import s from "./host.module.css";

const pad = (n: number) => String(n).padStart(2, "0");

type T = Pick<Dictionary, "host" | "live" | "common">;

export function HostGame({ lang, gameId, t }: { lang: Locale; gameId: string; t: T }) {
  const token = useBrowserValue(() => store.hostToken(gameId));
  if (token === undefined) return <Shell lang={lang} t={t} tag={t.host.lobbyTag} />;
  if (!token)
    return (
      <Shell lang={lang} t={t} tag={t.host.lobbyTag}>
        <StatusCard title={t.host.notHost} href={`/${lang}`} linkText={t.common.backHome} />
      </Shell>
    );
  return <HostLive lang={lang} gameId={gameId} token={token} t={t} />;
}

function HostLive({ lang, gameId, token, t }: { lang: Locale; gameId: string; token: string; t: T }) {
  const router = useRouter();
  const [intro, setIntro] = useState(false);
  const [title, setTitle] = useState("Berlin Quiz Night");
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api.hostView(gameId, token), [gameId, token]);
  const { view, setView, error, offline, refresh, serverNow } = useLiveView<HostView>({
    load,
    topics: [`game:${gameId}`, `game:${gameId}:host`],
    pollMs: 4000,
    // Ask again just after the timer ends: the server reveals expired questions.
    wakeAt: (v) => (v.status === "question" && v.question ? v.question.deadline + 1600 : null),
  });

  const act = async (action: HostAction) => {
    if (!view || busy) return;
    setBusy(true);
    try {
      const next = await api.hostAction(
        gameId,
        token,
        action,
        view.question?.index ?? (view.status === "lobby" ? -1 : view.total),
      );
      if (next.gameId !== gameId) {
        store.setHostToken(next.gameId, token);
        router.replace(`/${lang}/host/${next.gameId}`);
        return;
      }
      setView(next);
    } catch (e) {
      // Another tab or a double click got there first: just catch up.
      if (!(e instanceof ApiError && e.status === 409)) console.error(e);
      void refresh();
    } finally {
      setBusy(false);
    }
  };

  if (error) {
    return (
      <Shell lang={lang} t={t} tag={t.host.lobbyTag}>
        <StatusCard title={t.host.notHost} href={`/${lang}`} linkText={t.common.backHome} />
      </Shell>
    );
  }
  if (!view) return <Shell lang={lang} t={t} tag={t.live.loading} />;

  const start = () => {
    setIntro(false);
    void act("start");
  };
  const banner = (
    <>
      {process.env.NEXT_PUBLIC_DISABLE_GAME_AUDIO !== "1" && (
        <HostAudio
          intro={intro}
          song={view.status === "question" && view.question?.kind === "song"}
          status={view.status}
          deadline={view.status === "question" ? view.question?.deadline : undefined}
          serverNow={serverNow}
          t={t.host}
        />
      )}
      <Reactions game={gameId} host />
      {offline && (
        <p className="mute" role="alert" style={{ textAlign: "center" }}>
          {t.live.reconnecting}
        </p>
      )}
    </>
  );

  switch (view.status) {
    case "lobby":
      return (
        <Shell lang={lang} t={t} tag={t.host.lobbyTag}>
          {banner}
          {intro ? (
            <Intro players={view.players} total={view.total} title={title} lang={lang} start={start} />
          ) : (
            <>
              <Lobby view={view} lang={lang} t={t} busy={busy} onStart={start} />
              <div className="row center" style={{ marginTop: 20 }}>
                <input
                  style={{ maxWidth: 300 }}
                  aria-label={lang === "en" ? "Event name" : "Nom de la soirée"}
                  maxLength={45}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
                <button disabled={busy || !view.players.length} onClick={() => setIntro(true)}>
                  ✦ {lang === "en" ? "Start with intro" : "Lancer avec intro"}
                </button>
              </div>
            </>
          )}
        </Shell>
      );
    case "question":
    case "reveal":
      return (
        <Shell lang={lang} t={t} tag={fmt(t.host.answers, { n: view.answeredCount, t: view.players.length })}>
          {banner}
          {view.question?.kind === "song" && view.question.audio && view.status === "question" && (
            <Clip game={gameId} path={view.question.audio} token={token} lang={lang} />
          )}
          {view.question?.kind === "person" && <h2>{lang === "en" ? "Guess the person" : "Qui est-ce ?"}</h2>}
          <Question
            view={view}
            t={t}
            busy={busy}
            serverNow={serverNow}
            onReveal={() => act("reveal")}
            onBoard={() => act("board")}
          />
        </Shell>
      );
    case "board":
      return (
        <Shell lang={lang} t={t} tag={t.host.leaderboard}>
          {banner}
          <Break key={view.question!.index} view={view} token={token} refresh={refresh} lang={lang} />
          {(!view.interlude || view.interlude.closed) && (
            <Board
              title={t.host.leaderboard}
              players={view.players.slice(0, 8)}
              showGain
              showStreak={!view.wagerRound}
              t={t}
            />
          )}
          <div className="row center" style={{ marginTop: 26 }}>
            <button disabled={busy || (!!view.interlude && !view.interlude.closed)} onClick={() => act("next")}>
              {view.question && view.question.index + 1 >= view.total ? t.host.seePodium : t.host.nextQuestion}
            </button>
          </div>
        </Shell>
      );
    default:
      return (
        <Shell lang={lang} t={t} tag={t.host.ended}>
          {banner}
          <h2>{t.host.finalPodium}</h2>
          <Finale key={gameId} game={gameId} token={token} lang={lang} players={view.players} />

          {view.status === "ended" && !view.nextGameId && (
            <div className="row center" style={{ marginTop: 26 }}>
              <button disabled={busy} onClick={() => act("replay")}>
                {t.host.playAgain}
              </button>
            </div>
          )}
          <div style={{ marginTop: 32 }}>
            <Board players={view.players.filter((p) => p.rank > 3)} offset={3} t={t} />
          </div>
        </Shell>
      );
  }
}

function Shell({ lang, t, tag, children }: { lang: Locale; t: T; tag: string; children?: React.ReactNode }) {
  return (
    <main className="wrap">
      <TopBar lang={lang} tag={tag} t={t.common} />
      {children}
    </main>
  );
}

function Lobby({
  view,
  lang,
  t,
  busy,
  onStart,
}: {
  view: HostView;
  lang: Locale;
  t: T;
  busy: boolean;
  onStart: () => void;
}) {
  const joinUrl = `${location.origin}/${lang}/play/${view.pin}`;
  const [qr, setQr] = useState("");
  const [copied, setCopied] = useState<string | null>(null);
  useEffect(() => {
    QRCode.toString(joinUrl, { type: "svg", margin: 0, errorCorrectionLevel: "M", color: { dark: "#1d1a16" } })
      .then(setQr)
      .catch(() => setQr(""));
  }, [joinUrl]);

  return (
    <div className={s.lobby}>
      <div className="card" style={{ textAlign: "center" }}>
        <div className="tag">{t.host.scan}</div>
        <div className={s.qr} role="img" aria-label={joinUrl} dangerouslySetInnerHTML={{ __html: qr }} />
        <div className="tag">{t.host.orCode}</div>
        <div className={s.pin} data-testid="pin">
          {view.pin}
        </div>
        <p className={`${s.link} mute`}>{joinUrl}</p>
        <button
          className="ghost small"
          onClick={() => copyText(joinUrl).then((ok) => setCopied(ok ? t.host.copied : t.host.copyFailed))}
        >
          {copied ?? t.host.copyLink}
        </button>
      </div>
      <div style={{ textAlign: "center" }}>
        <h2>{fmt(t.host.players, { n: view.players.length })}</h2>
        <p className="mute">{t.host.waiting}</p>
        <div className={s.chips} aria-live="polite">
          {view.players.map((p) => (
            <span key={p.id}>{p.name}</span>
          ))}
        </div>
        <div className="row center" style={{ marginTop: 30 }}>
          <button disabled={busy || view.players.length === 0} onClick={onStart}>
            {t.host.start}
          </button>
        </div>
      </div>
    </div>
  );
}

function Question({
  view,
  t,
  busy,
  serverNow,
  onReveal,
  onBoard,
}: {
  view: HostView;
  t: T;
  busy: boolean;
  serverNow: () => number;
  onReveal: () => void;
  onBoard: () => void;
}) {
  const q = view.question!;
  const revealed = view.status === "reveal";
  const left = useCountdown(revealed ? null : q.deadline, serverNow);
  return (
    <>
      <h2 className={s.qtext}>{q.q}</h2>
      {q.imageUrl && (
        <div className={`card ${s.qimg}`}>
          {/* eslint-disable-next-line @next/next/no-img-element -- Supabase Storage URL, already resized */}
          <img src={q.imageUrl} alt={t.host.imageAlt} />
        </div>
      )}
      <div className={s.grid4}>
        {q.a.map((a, j) => (
          <div
            key={j}
            className={`${s.opt} ${revealed ? (j === q.correct ? s.win : s.dim) : ""}`}
            style={{ background: COLORS[j] }}
          >
            <span className={s.key}>{KEYS[j]}</span>
            <span>{a}</span>
            {revealed && q.counts && <span className={s.count}>{q.counts[j]}</span>}
          </div>
        ))}
      </div>
      <div className={`row ${s.footer}`}>
        <span className="pill">
          {pad(q.index + 1)} / {pad(view.total)}
        </span>
        <span className={`pill ${s.timer}`} aria-live="off">
          {revealed ? 0 : left}
        </span>
        {revealed ? (
          <button className="small" disabled={busy} onClick={onBoard}>
            {t.host.leaderboard}
          </button>
        ) : (
          <button className="ghost small" disabled={busy} onClick={onReveal}>
            {t.host.showAnswer}
          </button>
        )}
      </div>
    </>
  );
}

function Board({
  title,
  players,
  showGain,
  showStreak = true,
  offset = 0,
  t,
}: {
  title?: string;
  players: RankedPlayer[];
  showGain?: boolean;
  showStreak?: boolean;
  offset?: number;
  t: T;
}) {
  return (
    <div className={s.board}>
      {title && <h2>{title}</h2>}
      {players.map((p, i) => (
        <div key={p.id} className={s.brow} style={{ animationDelay: `${(i + offset) * 0.07}s` }}>
          <span className={s.rank}>{p.rank}</span>
          {p.name}
          {showGain && p.lastPoints !== 0 && (
            <span className={s.gain}>
              {p.lastPoints > 0 ? "+" : ""}
              {p.lastPoints}
              {showStreak && p.lastPoints > 0 && p.streak && p.streak >= 2 ? ` 🔥×${p.streak}` : ""}
            </span>
          )}
          <span className={s.score}>
            {p.score} <span className="sr-only">{t.host.pts}</span>
          </span>
        </div>
      ))}
    </div>
  );
}
