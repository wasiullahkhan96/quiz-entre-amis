import { useEffect, useEffectEvent, useState } from "react";
import type { RankedPlayer } from "@/lib/game/types";
import { Avatar } from "@/components/Avatar";
import { api } from "@/lib/client/api";
import type { Awards } from "@/lib/game/party";
import s from "./party.module.css";

function Confetti() {
  return (
    <div aria-hidden className={s.sky}>
      {Array.from({ length: 72 }, (_, i) => (
        <i
          key={i}
          style={{
            left: ((i * 53) % 100) + "%",
            animationDelay: 2.4 + (i % 13) * 0.11 + "s",
            background: ["var(--y)", "var(--p)", "var(--g)", "var(--b)"][i % 4],
          }}
        />
      ))}
    </div>
  );
}

export function Intro({
  players,
  total,
  title,
  lang,
  start,
}: {
  players: RankedPlayer[];
  total: number;
  title: string;
  lang: string;
  start: () => void;
}) {
  const [step, set] = useState(0);
  const finish = useEffectEvent(start);
  useEffect(() => {
    const id = setInterval(() => set((n) => n + 1), 1000);
    const end = setTimeout(() => finish(), 5700);
    return () => {
      clearInterval(id);
      clearTimeout(end);
    };
  }, []);
  return (
    <div className={s.stage} role="dialog" aria-label="Intro">
      <div className={s.rays} />
      <div className={s.marquee}>
        {players.map((p) => (
          <b key={p.id}>
            <Avatar name={p.name} avatar={p.avatar} size={players.length > 20 ? 30 : 40} />
            {p.name}
          </b>
        ))}
      </div>
      <div className={s.hero}>
        <p>
          ✦ &nbsp; {players.length} {lang === "en" ? "PLAYERS" : "JOUEURS"} &nbsp; / &nbsp; {total} QUESTIONS &nbsp; ✦
        </p>
        {step < 2 ? (
          <h1>{title || "Berlin Quiz Night"}</h1>
        ) : (
          <h1 className={s.count} key={step}>
            {step < 5 ? 5 - step : "GO!"}
          </h1>
        )}
      </div>
      <button className="small ghost" onClick={start}>
        {lang === "en" ? "Skip intro" : "Passer l’intro"}
      </button>
    </div>
  );
}

const labels = {
  fast: ["⚡", "Lightning fingers", "Doigts de fée", "First correct answers", "Premières bonnes réponses"],
  rush: [
    "🚀",
    "Confidently wrong",
    "Fausse bonne idée",
    "First to buzz, wrong answer",
    "Première réponse, mais fausse",
  ],
  solo: ["🦄", "Against the world", "Seul contre tous", "Only correct answer", "Seule bonne réponse"],
  best: ["🔥", "Unstoppable", "Inarrêtable", "Best streak", "Meilleure série"],
  comeback: ["📈", "Main character", "Retour en force", "Places climbed", "Places gagnées"],
  correct: ["🧠", "Big brain", "Gros cerveau", "Correct answers", "Bonnes réponses"],
};
export function Finale({
  players,
  lang,
  game,
  token,
}: {
  players: RankedPlayer[];
  lang: string;
  game: string;
  token: string;
}) {
  const en = lang === "en";
  const [list, set] = useState<Awards>();
  const [index, show] = useState(-1);
  const [busy, wait] = useState(false),
    [error, fail] = useState(false);
  const award = list?.[index];
  async function open() {
    if (list) return show(0);
    wait(true);
    fail(false);
    try {
      set(await api.awards(game, token));
      show(0);
    } catch {
      fail(true);
    } finally {
      wait(false);
    }
  }
  const podium = players.filter((p) => p.rank <= 3);
  return (
    <section className={s.finale}>
      {award ? (
        <div key={index} className={s.award}>
          <div className={s.icon}>{labels[award.key][0]}</div>
          <strong>
            {index + 1} / {list!.length} · {labels[award.key][en ? 1 : 2]}
          </strong>
          <Faces players={winnersOf(award, players)} size={award.winners.length > 1 ? 88 : 132} />
          <h2>{award.winners.join(" · ")}</h2>
          <p>
            {labels[award.key][en ? 3 : 4]} × {award.value}
          </p>
          <div className="row center">
            <button className="ghost small" onClick={() => show(-1)}>
              Podium
            </button>
            {index + 1 < list!.length && (
              <button onClick={() => show(index + 1)}>{en ? "Next award" : "Prix suivant"} →</button>
            )}
          </div>
        </div>
      ) : (
        <>
          <Confetti />
          <div className={s.steps}>
            {[2, 1, 3].map((rank) => {
              const group = podium.filter((p) => p.rank === rank);
              if (!group.length) return null;
              return (
                <div key={rank} className={s.step} style={{ animationDelay: (3 - rank) * 1.3 + "s" }}>
                  <span>{["", "🏆", "🥈", "🥉"][rank]}</span>
                  <Faces players={group} size={(rank === 1 ? 124 : 96) - (group.length > 1 ? 34 : 0)} />
                  <b>{group.map((p) => p.name).join(" · ")}</b>
                  <small>{group[0].score} pts</small>
                  <div
                    style={{ height: 55 + (3 - rank) * 32, background: ["", "var(--y)", "var(--b)", "var(--p)"][rank] }}
                  >
                    {rank}
                  </div>
                </div>
              );
            })}
          </div>
          {list?.length === 0 ? (
            <p>{en ? "No awards this time" : "Aucun prix cette fois"}</p>
          ) : (
            <button disabled={busy} onClick={open}>
              {en ? "Show awards" : "Voir les prix"} ✦
            </button>
          )}
          {error && <p role="alert">{en ? "Couldn’t load awards. Try again." : "Prix indisponibles. Réessaie."}</p>}
        </>
      )}
    </section>
  );
}

/** Award winners, matched by id (falls back to names for older recaps). */
function winnersOf(award: Awards[number], players: RankedPlayer[]) {
  const ids = (award as { ids?: string[] }).ids;
  return ids
    ? ids.flatMap((id) => players.filter((p) => p.id === id))
    : players.filter((p) => award.winners.includes(p.name));
}

function Faces({ players, size }: { players: RankedPlayer[]; size: number }) {
  if (!players.length) return null;
  const shown = players.slice(0, 6);
  return (
    <div className={s.faces} data-testid="faces">
      {shown.map((p) => (
        <Avatar key={p.id} name={p.name} avatar={p.avatar} size={size} />
      ))}
      {players.length > shown.length && <span className={s.more}>+{players.length - shown.length}</span>}
    </div>
  );
}
