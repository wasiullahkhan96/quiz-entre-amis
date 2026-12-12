import { useEffect, useRef, useState } from "react";
import type { Dictionary } from "@/i18n/get-dictionary";
import type { GameStatus } from "@/lib/game/types";

// Short, quiet synthesized notes. No downloads or game requests.
function note(ctx: AudioContext, hz: number, duration: number, volume: number, delay = 0) {
  const start = ctx.currentTime + delay;
  const tone = ctx.createOscillator();
  const gain = ctx.createGain();
  tone.type = "triangle";
  tone.frequency.value = hz;
  gain.gain.setValueAtTime(0, start);
  gain.gain.linearRampToValueAtTime(volume, start + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  tone.connect(gain).connect(ctx.destination);
  tone.start(start);
  tone.stop(start + duration);
}

const melody = [330, 392, 494, 392, 294, 370, 440, 370, 262, 330, 392, 494, 294, 440, 370, 294];
const cues = {
  lobby: [392, 523],
  question: [392, 587],
  reveal: [659, 784, 988],
  board: [523, 659],
  ended: [523, 659, 784, 1047],
  abandoned: [],
};

type Props = {
  status: GameStatus;
  deadline?: number;
  serverNow: () => number;
  t: Dictionary["host"];
};

export function HostAudio({ status, deadline, serverNow, t }: Props) {
  const context = useRef<AudioContext | null>(null);
  const [music, setMusic] = useState(false);
  const [effects, setEffects] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(
    () => () => {
      void context.current?.close().catch(() => {});
      context.current = null;
    },
    [],
  );

  function toggle(channel: "music" | "effects") {
    const nextMusic = channel === "music" ? !music : music;
    const nextEffects = channel === "effects" ? !effects : effects;
    function unavailable() {
      setFailed(true);
      setMusic(false);
      setEffects(false);
    }
    try {
      if (nextMusic || nextEffects) {
        const ctx = (context.current ??= new AudioContext());
        void ctx.resume().catch(() => {
          if (context.current === ctx) unavailable();
        });
      } else {
        void context.current?.close().catch(() => {});
        context.current = null;
      }
      setMusic(nextMusic);
      setEffects(nextEffects);
    } catch {
      unavailable();
    }
  }

  useEffect(() => {
    const ctx = context.current;
    if (!ctx || !music || status === "ended" || status === "abandoned") return;
    let beat = 0;
    const play = () => {
      if (document.hidden || (deadline && deadline - serverNow() <= 5000)) return;
      const hz = melody[beat % melody.length];
      if (beat % 4 === 0) note(ctx, hz / 2, 0.68, 0.055);
      note(ctx, hz, 0.29, 0.034);
      beat++;
    };
    play();
    const timer = setInterval(play, status === "question" ? 260 : 340);
    return () => clearInterval(timer);
  }, [music, status, deadline, serverNow]);

  useEffect(() => {
    const ctx = context.current;
    if (!ctx || !effects) return;
    cues[status].forEach((hz, i) => note(ctx, hz, 0.32, 0.09, i * 0.105));
    if (!deadline) return;
    let previous = 6;
    const timer = setInterval(() => {
      const left = Math.ceil((deadline - serverNow()) / 1000);
      if (left > 0 && left < previous) {
        previous = left;
        if (!document.hidden) note(ctx, left === 1 ? 1047 : 784, 0.14, 0.105);
      }
    }, 100);
    return () => clearInterval(timer);
  }, [effects, status, deadline, serverNow]);

  if (failed) return <p role="status">{t.audioError}</p>;
  return (
    <div className="row center" style={{ marginBottom: 16 }}>
      <button
        className={music ? "small" : "small ghost"}
        aria-pressed={music}
        onClick={() => toggle("music")}
      >
        {music ? "✓ " : ""}
        {t.music}
      </button>
      <button
        className={effects ? "small" : "small ghost"}
        aria-pressed={effects}
        onClick={() => toggle("effects")}
      >
        {effects ? "✓ " : ""}
        {t.effects}
      </button>
    </div>
  );
}
