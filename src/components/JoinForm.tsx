"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { Locale } from "@/i18n/config";
import type { Dictionary } from "@/i18n/get-dictionary";
import { api, ApiError } from "@/lib/client/api";
import { avatars } from "@/lib/game/party";
import { store } from "@/lib/client/store";

export function JoinForm({ lang, t, initialPin }: { lang: Locale; t: Dictionary["join"]; initialPin?: string }) {
  const router = useRouter();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [avatar, setAvatar] = useState("");
  const pinRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // Browser-only values, so they're filled in after hydration.
    const saved = store.nickname();
    if (saved && nameRef.current && !nameRef.current.value) nameRef.current.value = saved;
    // Old QR links look like /#p123456.
    const m = location.hash.match(/^#p(\d{6})$/);
    if (m && pinRef.current) pinRef.current.value = m[1];
    if (initialPin || m) nameRef.current?.focus();
  }, [initialPin]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    const pin = (pinRef.current?.value ?? "").replace(/\D/g, "");
    const name = (nameRef.current?.value ?? "").trim();
    if (pin.length !== 6) return setMessage(t.errPin);
    if (!name) return setMessage(t.errName);

    if (avatar && name.length + avatar.length > 16) return setMessage(t.errName);
    store.setNickname(name);
    setBusy(true);
    setMessage(t.connecting);
    try {
      const { gameId, playerToken } = await api.join(pin, avatar + name);
      store.setPlayerToken(gameId, playerToken);
      router.push(`/${lang}/game/${gameId}`);
    } catch (err) {
      const code = err instanceof ApiError ? err.code : "";
      setMessage(
        code === "game_not_found"
          ? t.errNotFound
          : code === "game_full"
            ? t.errFull
            : code === "invalid_name"
              ? t.errName
              : t.errGeneric,
      );
      setBusy(false);
    }
  }

  return (
    <form className="card" onSubmit={onSubmit} noValidate>
      <h2>{t.title}</h2>
      <label className="l" htmlFor="i-pin">
        {t.pinLabel}
      </label>
      <input
        id="i-pin"
        ref={pinRef}
        inputMode="numeric"
        maxLength={6}
        autoComplete="off"
        placeholder="000000"
        defaultValue={initialPin}
        onInput={(e) => {
          e.currentTarget.value = e.currentTarget.value.replace(/\D/g, "");
        }}
        style={{ fontSize: "clamp(28px,6vw,40px)", textAlign: "center", letterSpacing: ".2em", fontWeight: 900 }}
      />
      <label className="l" htmlFor="i-name">
        {t.nameLabel}
      </label>
      <input
        id="i-name"
        ref={nameRef}
        maxLength={16 - avatar.length}
        autoComplete="nickname"
        placeholder={t.namePlaceholder}
      />
      <div className="row center" style={{ gap: 5, marginTop: 12 }}>
        {avatars.map((a) => (
          <button
            type="button"
            className={avatar === a ? "small" : "small ghost"}
            style={{ padding: "0 7px" }}
            aria-pressed={avatar === a}
            key={a}
            onClick={() => {
              setAvatar(avatar === a ? "" : a);
            }}
          >
            {a}
          </button>
        ))}
      </div>
      <button style={{ width: "100%", marginTop: 20 }} disabled={busy}>
        {t.submit}
      </button>
      <p className="mute" role="status" style={{ minHeight: "1.5em", margin: "12px 0 0", textAlign: "center" }}>
        {message}
      </p>
    </form>
  );
}
