"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { Locale } from "@/i18n/config";
import type { Dictionary } from "@/i18n/get-dictionary";
import { api, ApiError } from "@/lib/client/api";
import { squareAvatar } from "@/lib/client/resizeImage";
import { avatars } from "@/lib/game/party";
import { store } from "@/lib/client/store";
import s from "./join.module.css";

/** Rollback switch: NEXT_PUBLIC_DISABLE_SELFIES=1 keeps emoji avatars only. */
const SELFIES = process.env.NEXT_PUBLIC_DISABLE_SELFIES !== "1";

type Photo = { blob: Blob; url: string };

export function JoinForm({ lang, t, initialPin }: { lang: Locale; t: Dictionary["join"]; initialPin?: string }) {
  const router = useRouter();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [emoji, setEmoji] = useState("");
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [preparing, setPreparing] = useState(false);
  const pinRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const hasAvatar = !!photo || !!emoji;

  useEffect(() => {
    // Browser-only values, so they're filled in after hydration.
    const saved = store.nickname();
    if (saved && nameRef.current && !nameRef.current.value) nameRef.current.value = saved;
    // Old QR links look like /#p123456.
    const m = location.hash.match(/^#p(\d{6})$/);
    if (m && pinRef.current) pinRef.current.value = m[1];
    if (initialPin || m) nameRef.current?.focus();
  }, [initialPin]);

  // The preview is a local object URL: nothing is uploaded until "Let's go".
  useEffect(() => () => void (photo && URL.revokeObjectURL(photo.url)), [photo]);

  async function onPhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const input = e.currentTarget;
    const file = input.files?.[0];
    input.value = ""; // picking the same file again should still trigger a change
    if (!file) return;
    setPreparing(true);
    setMessage(t.preparing);
    try {
      const blob = await squareAvatar(file);
      setPhoto({ blob, url: URL.createObjectURL(blob) });
      setEmoji("");
      setMessage(t.photoReady);
    } catch {
      setMessage(t.errPhoto);
    } finally {
      setPreparing(false);
    }
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || preparing) return;
    const pin = (pinRef.current?.value ?? "").replace(/\D/g, "");
    const name = (nameRef.current?.value ?? "").trim();
    if (pin.length !== 6) return setMessage(t.errPin);
    if (!name) return setMessage(t.errName);
    if (!hasAvatar) return setMessage(t.needAvatar);

    store.setNickname(name);
    setBusy(true);
    setMessage(t.connecting);
    try {
      const { gameId, playerToken } = await api.join(pin, name, photo ? { photo: photo.blob } : { emoji });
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
              : code === "invalid_avatar" || code === "avatar_too_large"
                ? t.errPhoto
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
      <input id="i-name" ref={nameRef} maxLength={16} autoComplete="nickname" placeholder={t.namePlaceholder} />

      <fieldset className={s.avatar}>
        <legend>{t.avatarLabel}</legend>
        <div className={s.pick}>
          <span
            className={`avatar ${s.preview} ${hasAvatar ? "" : s.empty}`}
            data-testid="avatar-preview"
            role="img"
            aria-label={t.avatarLabel}
          >
            {photo ? (
              // eslint-disable-next-line @next/next/no-img-element -- local preview (object URL)
              <img src={photo.url} alt="" />
            ) : (
              emoji || "?"
            )}
          </span>
          {SELFIES && (
            <div className={s.photoButtons}>
              <label className={`btn small ${photo ? "ghost" : ""}`} aria-disabled={preparing || busy}>
                📷 {t.takeSelfie}
                <input
                  type="file"
                  accept="image/*"
                  capture="user"
                  className="sr-only"
                  disabled={preparing || busy}
                  onChange={onPhoto}
                />
              </label>
              <label className="btn small ghost" aria-disabled={preparing || busy}>
                🖼️ {t.choosePhoto}
                <input
                  type="file"
                  accept="image/*"
                  className="sr-only"
                  disabled={preparing || busy}
                  onChange={onPhoto}
                />
              </label>
              {photo && (
                <button
                  type="button"
                  className="small ghost"
                  disabled={busy}
                  onClick={() => {
                    setPhoto(null);
                    setMessage("");
                  }}
                >
                  {t.removePhoto}
                </button>
              )}
            </div>
          )}
        </div>
        {SELFIES && <p className={`mute ${s.or}`}>{t.orEmoji}</p>}
        <div className={s.emojis}>
          {avatars.map((a) => (
            <button
              type="button"
              className={emoji === a ? "small" : "small ghost"}
              aria-pressed={emoji === a}
              disabled={busy}
              key={a}
              onClick={() => {
                const next = emoji === a ? "" : a;
                setEmoji(next);
                if (next) setPhoto(null);
                setMessage("");
              }}
            >
              {a}
            </button>
          ))}
        </div>
      </fieldset>

      <button style={{ width: "100%", marginTop: 20 }} disabled={busy || preparing || !hasAvatar}>
        {t.submit}
      </button>
      <p className="mute" role="status" style={{ minHeight: "1.5em", margin: "12px 0 0", textAlign: "center" }}>
        {message || (hasAvatar ? "" : t.needAvatar)}
      </p>
    </form>
  );
}
