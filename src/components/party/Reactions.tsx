import { useState, useEffect, useRef } from "react";
import { realtimeClient } from "@/lib/client/useLiveView";
import { emojis } from "@/lib/game/party";
import s from "./party.module.css";
export function Reactions({ game, host = false }: { game: string; host?: boolean }) {
  const [items, set] = useState<{ id: number; emoji: string }[]>([]);
  const [cool, setCool] = useState(false);
  const channel = useRef<ReturnType<ReturnType<typeof realtimeClient>["channel"]> | null>(null);
  useEffect(() => {
    const client = realtimeClient();
    const c = client.channel("cheers:" + game);
    channel.current = c;
    let id = 0;
    if (host)
      c.on("broadcast", { event: "reaction" }, ({ payload }) => {
        if (!emojis.includes(payload?.emoji)) return;
        const item = { id: ++id, emoji: payload.emoji };
        set((list) => [...list.slice(-19), item]);
      });
    c.subscribe();
    return () => {
      channel.current = null;
      void client.removeChannel(c);
    };
  }, [game, host]);
  useEffect(() => {
    if (cool) {
      const timer = setTimeout(() => setCool(false), 2000);
      return () => clearTimeout(timer);
    }
  }, [cool]);
  if (host)
    return (
      <div aria-hidden className={s.sky}>
        {items.map(({ emoji, id }) => (
          <span
            key={id}
            style={{ left: 4 + ((id * 37) % 85) + "%" }}
            onAnimationEnd={() => set((list) => list.filter((x) => x.id !== id))}
          >
            {emoji}
          </span>
        ))}
      </div>
    );
  return (
    <div className="row center" style={{ gap: 6, margin: "14px 0" }}>
      {emojis.map((emoji) => (
        <button
          key={emoji}
          className="ghost small"
          style={{ padding: "0 8px", fontSize: 20 }}
          disabled={cool}
          onClick={() => {
            setCool(true);
            void channel.current?.send({ type: "broadcast", event: "reaction", payload: { emoji } });
          }}
        >
          {emoji}
        </button>
      ))}
    </div>
  );
}
