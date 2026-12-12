import { useState } from "react";
import { api } from "@/lib/client/api";
import type { PlayerView } from "@/lib/game/types";
import s from "./party.module.css";
export function Card({ view, token, lang }: { view: PlayerView; token: string; lang: string }) {
  const [busy, set] = useState(false),
    [error, fail] = useState(false);
  const en = lang === "en";
  async function save() {
    set(true);
    fail(false);
    try {
      const stats = await api.stats(view.gameId, token);
      const canvas = document.createElement("canvas");
      canvas.width = 1080;
      canvas.height = 1920;
      const c = canvas.getContext("2d")!;
      c.fillStyle = "#201933";
      c.fillRect(0, 0, 1080, 1920);
      c.textAlign = "center";
      const line = (text: string, y: number, size: number, color = "#fcf5e8") => {
        c.font = "900 " + size + "px Arial";
        c.fillStyle = color;
        c.fillText(text, 540, y, 960);
      };
      line("✦   BERLIN QUIZ NIGHT   ✦", 210, 54, "#f7d468");
      line(view.me.name, 520, 120);
      line("#" + view.me.rank, 940, 380, "#d4ec8a");
      line(view.me.score + " PTS", 1130, 110);
      line(stats.correct + " / " + view.total + (en ? " CORRECT" : " BONNES RÉPONSES"), 1390, 60, "#f3c6de");
      line((en ? "BEST STREAK   ×" : "MEILLEURE SÉRIE   ×") + stats.best, 1530, 54);
      line("★   ★   ★", 1770, 80, "#f7d468");
      const a = document.createElement("a");
      a.href = canvas.toDataURL();
      a.download = "quiz-night.png";
      a.click();
    } catch {
      fail(true);
    } finally {
      set(false);
    }
  }
  return (
    <div className="row center">
      <button disabled={busy} onClick={save}>
        {en ? "Download my card" : "Télécharger ma carte"}
      </button>
      {error && <p>{en ? "Try again" : "Réessaie"}</p>}
    </div>
  );
}
export function Trophy() {
  return (
    <div aria-hidden className={s.trophy}>
      🏆
    </div>
  );
}
