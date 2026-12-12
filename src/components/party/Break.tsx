import { useState } from "react";
import { api } from "@/lib/client/api";
import type { HostView, PlayerView } from "@/lib/game/types";
import s from "./party.module.css";

export function Break({
  view,
  token,
  refresh,
  lang,
}: {
  view: HostView | PlayerView;
  token: string;
  refresh: () => void;
  lang: string;
}) {
  const en = lang === "en",
    host = view.role === "host",
    round = view.interlude;
  const [prompt, set] = useState(
    en ? "Who’s most likely to get turned away at Berghain?" : "Qui risque de se faire recaler au Berghain ?",
  );
  const [busy, wait] = useState(false),
    [error, fail] = useState(false);
  const index = view.question!.index;
  async function send(action: "vote" | "risk" | "pick" | "close", choice?: number) {
    wait(true);
    fail(false);
    try {
      await api.party(
        view.gameId,
        token,
        index,
        action,
        action === "risk" ? "risk" : (round?.kind ?? "vote"),
        choice,
        prompt,
      );
      await refresh();
    } catch {
      fail(true);
      await refresh();
    } finally {
      wait(false);
    }
  }
  const risk = round?.kind === "risk";
  const finale = index === view.total - 2;
  const max = Math.max(0, ...(round?.totals ?? []));
  return (
    <section className={s.break}>
      {round && (
        <>
          <strong className="tag">
            {risk ? (en ? "Risk it all" : "Quitte ou double") : en ? "Anonymous vote" : "Vote anonyme"}
          </strong>
          <h2>{risk ? (en ? "How much will you risk?" : "Quelle mise ?") : round.prompt}</h2>
          {risk && (
            <p>
              {en
                ? "Right adds your stake. Wrong or no answer loses it. This replaces final question points. Skip to score normally."
                : "Bonne réponse : + ta mise. Erreur ou absence : − ta mise. La mise remplace les points de la finale. Sans mise, score classique."}
            </p>
          )}
          {!round.closed && host && (
            <>
              <p>
                {round.count} / {view.players.length}
              </p>
              <button disabled={busy} onClick={() => send("close")}>
                {en ? "Reveal results" : "Voir les résultats"}
              </button>
            </>
          )}
          {!round.closed &&
            !host &&
            (round.mine !== undefined ? (
              <p role="status">
                {en ? "Locked in" : "Choix validé"} · {round.options[round.mine]}
              </p>
            ) : (
              <div className={s.choices}>
                {round.options.map((o, i) => (
                  <button key={i} disabled={busy} onClick={() => send("pick", i)}>
                    {o}
                    {risk ? " · " + Math.round((view.me.score * parseInt(o)) / 100) + " pts" : ""}
                  </button>
                ))}
              </div>
            ))}
          {round.closed && (
            <div className={s.choices}>
              {round.options
                .map((o, i) => ({ o, i, n: round.totals![i] }))
                .sort((a, b) => b.n - a.n)
                .map(
                  ({ o, i, n }) =>
                    (n > 0 || risk) && (
                      <b key={i} style={{ background: n === max && max ? "var(--y)" : "white" }}>
                        {o} · {n}
                      </b>
                    ),
                )}
              {!max && <p>{en ? "No votes" : "Aucun vote"}</p>}
            </div>
          )}
        </>
      )}
      {host && !round && (
        <details>
          <summary>{en ? "＋ Who’s most likely to?" : "＋ Qui est le plus susceptible de… ?"}</summary>
          <input
            aria-label={en ? "Vote prompt" : "Sujet du vote"}
            maxLength={160}
            value={prompt}
            onChange={(e) => set(e.target.value)}
          />
          <button disabled={busy || !prompt.trim()} onClick={() => send("vote")}>
            {en ? "Open vote" : "Ouvrir le vote"}
          </button>
        </details>
      )}
      {host && finale && !risk && (!round || round.closed) && (
        <button disabled={busy} onClick={() => send("risk")}>
          {en ? "Open final wagers" : "Ouvrir les mises"}
        </button>
      )}
      {error && (
        <p role="alert">
          {en ? "Couldn’t save. Check the current round and retry." : "Enregistrement impossible. Réessaie."}
        </p>
      )}
    </section>
  );
}
