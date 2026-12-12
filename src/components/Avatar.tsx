"use client";

import { useState } from "react";
import { initials, legacyEmoji } from "@/lib/avatar-image";
import type { PlayerAvatar } from "@/lib/game/types";

const COLORS = ["var(--g)", "var(--p)", "var(--y)", "var(--b)"];
const colorFor = (name: string) => COLORS[([...name].reduce((h, c) => (h * 31 + c.codePointAt(0)!) | 0, 7) >>> 0) % 4];

/**
 * A round player avatar: their selfie, else their emoji, else their initials.
 * Decorative (the name is always shown next to it), so it has no alt text.
 */
export function Avatar({
  name,
  avatar,
  size = 40,
  className = "",
}: {
  name: string;
  avatar?: PlayerAvatar;
  size?: number;
  className?: string;
}) {
  const [broken, setBroken] = useState<string | null>(null);
  const url = avatar?.url && avatar.url !== broken ? avatar.url : undefined;
  const emoji = avatar?.emoji ?? (avatar?.url ? undefined : legacyEmoji(name));
  return (
    <span
      className={`avatar ${className}`}
      aria-hidden
      data-avatar={url ? "photo" : emoji ? "emoji" : "initials"}
      style={{ width: size, height: size, fontSize: size * (emoji ? 0.56 : 0.4), background: url ? "#fff" : colorFor(name) }}
    >
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element -- private, signed, already 256 px
        <img src={url} alt="" width={size} height={size} decoding="async" onError={() => setBroken(url)} />
      ) : (
        (emoji ?? initials(name.replace(legacyEmoji(name) ?? "", "")))
      )}
    </span>
  );
}
