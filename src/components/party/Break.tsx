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
  const [busy, wait] = useState(false),
    [error, fail] = useState(false);
  const index = view.question!.index;
  async function send(action: "risk" | "pick" | "close", choice?: number) {
    wait(true);
    fail(false);
    try {
      await api.party(view.gameId, token, index, action, choice);
      await refresh();
    } catch {
      fail(true);
      await refresh();
    } finally {
      wait(false);
    }
  }
  if (!round && (!host || index !== view.total - 2)) return null;
  const max = Math.max(0, ...(round?.totals ?? []));
  return (
    <section className={s.break}>
      {round && (
        <>
          <strong className="tag">{en ? "Risk it all" : "Quitte ou double"}</strong>
          <h2>{en ? "How much will you risk?" : "Quelle mise ?"}</h2>
          <p>
            {en
              ? "Right adds your stake. Wrong or no answer loses it. This replaces final question points. Skip to score normally."
              : "Bonne réponse : + ta mise. Erreur ou absence : − ta mise. La mise remplace les points de la finale. Sans mise, score classique."}
          </p>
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
                    {" · " + Math.round((view.me.score * parseInt(o)) / 100) + " pts"}
                  </button>
                ))}
              </div>
            ))}
          {round.closed && (
            <div className={s.choices}>
              {round.options
                .map((o, i) => ({ o, i, n: round.totals![i] }))
                .sort((a, b) => b.n - a.n)
                .map(({ o, i, n }) => (
                  <b key={i} style={{ background: n === max && max ? "var(--y)" : "white" }}>
                    {o} · {n}
                  </b>
                ))}
              {!max && <p>{en ? "No wagers" : "Aucune mise"}</p>}
            </div>
          )}
        </>
      )}
      {host && !round && (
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
