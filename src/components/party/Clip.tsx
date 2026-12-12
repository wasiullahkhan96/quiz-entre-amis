import { useEffect, useState } from "react";
import { api } from "@/lib/client/api";
export function Clip({ path, token, game, lang }: { path: string; token: string; game?: string; lang: string }) {
  const [url, set] = useState("");
  const [error, fail] = useState(false);
  useEffect(() => {
    let active = true;
    api.clip(path, token, game).then(
      (r) => {
        if (active) set(r.url);
      },
      () => {
        if (active) fail(true);
      },
    );
    return () => {
      active = false;
    };
  }, [path, token, game]);
  if (error) return <p role="alert">{lang === "en" ? "Clip unavailable" : "Extrait indisponible"}</p>;
  return url ? (
    <audio
      style={{ display: "block", margin: "12px auto", maxWidth: "100%" }}
      src={url}
      controls
      autoPlay={!!game}
      onError={() => fail(true)}
    />
  ) : null;
}
