import { useState } from "react";
import { api } from "@/lib/client/api";
import type { PlayerView, RankedPlayer } from "@/lib/game/types";
import { initials, legacyEmoji } from "@/lib/avatar-image";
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
      line("✦   BERLIN QUIZ NIGHT   ✦", 170, 54, "#f7d468");
      await drawAvatar(c, view.me, 540, 430, 175);
      line(view.me.name, 745, 110);
      line("#" + view.me.rank, 1075, 300, "#d4ec8a");
      line(view.me.score + " PTS", 1240, 100);
      line(stats.correct + " / " + view.total + (en ? " CORRECT" : " BONNES RÉPONSES"), 1420, 60, "#f3c6de");
      line((en ? "BEST STREAK   ×" : "MEILLEURE SÉRIE   ×") + stats.best, 1560, 54);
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

/** Draws the player's selfie (or emoji, or initials) in a ringed circle. */
async function drawAvatar(c: CanvasRenderingContext2D, me: RankedPlayer, x: number, y: number, r: number) {
  c.save();
  c.beginPath();
  c.arc(x, y, r + 14, 0, Math.PI * 2);
  c.fillStyle = "#f7d468";
  c.fill();
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.fillStyle = "#fcf5e8";
  c.fill();
  c.clip();
  let drawn = false;
  if (me.avatar?.url) {
    try {
      // Same-origin fetch, so the canvas stays exportable.
      const res = await fetch(me.avatar.url);
      if (!res.ok) throw new Error(String(res.status));
      const bitmap = await createImageBitmap(await res.blob());
      c.drawImage(bitmap, x - r, y - r, r * 2, r * 2);
      bitmap.close();
      drawn = true;
    } catch {
      // Photo already cleaned up or offline: fall through to emoji/initials.
    }
  }
  if (!drawn) {
    const emoji = me.avatar?.emoji ?? legacyEmoji(me.name);
    c.fillStyle = "#201933";
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.font = (emoji ? "180px" : "900 150px") + " Arial";
    c.fillText(emoji ?? initials(me.name), x, y + 8);
    c.textBaseline = "alphabetic";
  }
  c.restore();
}
