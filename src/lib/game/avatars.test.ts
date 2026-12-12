import { beforeAll, describe, expect, it } from "vitest";
import { avatarUrl, avatarView, checkEmoji, verifyAvatarUrl } from "./avatars";

const game = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const player = "33333333-3333-4333-8333-333333333333";
const path = `${game}/abcdefghijklmnopqrstuvwx.jpg`;

beforeAll(() => {
  process.env.SUPABASE_SECRET_KEY ??= "test-secret-key-for-unit-tests";
});

const params = (url: string) => new URL(url, "http://x").searchParams;

describe("selfie URLs", () => {
  it("are signed for one game and player, and verify", () => {
    const url = avatarUrl(game, player, path);
    expect(url).toMatch(new RegExp(`^/api/games/${game}/avatars/${player}\\?v=abcdefghijkl&e=\\d+&s=[\\w-]{32}$`));
    expect(url).not.toContain(path); // the storage path stays private
    expect(verifyAvatarUrl(game, player, params(url))).toMatchObject({ v: "abcdefghijkl" });
  });

  it("can't be reused for another game or player, or tampered with", () => {
    const url = avatarUrl(game, player, path);
    expect(verifyAvatarUrl(other, player, params(url))).toBeNull();
    expect(verifyAvatarUrl(game, other, params(url))).toBeNull();
    expect(verifyAvatarUrl(game, player, params(url.replace("v=abcdefghijkl", "v=zzzzzzzzzzzz")))).toBeNull();
    const p = params(url);
    p.set("e", String(Number(p.get("e")) + 3600_000));
    expect(verifyAvatarUrl(game, player, p)).toBeNull();
  });

  it("expire, and stay the same within a window so browsers can cache them", () => {
    const now = Date.UTC(2026, 11, 12, 16, 10);
    const url = avatarUrl(game, player, path, now);
    expect(avatarUrl(game, player, path, now + 60_000)).toBe(url);
    const exp = Number(params(url).get("e"));
    expect(exp - now).toBeGreaterThan(3 * 3600_000 - 1);
    expect(exp - now).toBeLessThanOrEqual(6 * 3600_000);
    expect(verifyAvatarUrl(game, player, params(url), exp + 1)).toBeNull();
  });
});

describe("avatar views", () => {
  it("only expose an emoji and/or a signed URL", () => {
    expect(avatarView(game, { id: player, avatar_emoji: null, avatar_path: null })).toBeUndefined();
    expect(avatarView(game, { id: player, avatar_emoji: "🐻", avatar_path: null })).toEqual({ emoji: "🐻" });
    const v = avatarView(game, { id: player, avatar_emoji: null, avatar_path: path });
    expect(Object.keys(v!)).toEqual(["url"]);
    expect(JSON.stringify(v)).not.toMatch(/base64|data:/);
  });

  it("accepts only emojis from the picker", () => {
    expect(checkEmoji("🦊")).toBe("🦊");
    expect(checkEmoji("")).toBeNull();
    expect(checkEmoji(undefined)).toBeNull();
    expect(() => checkEmoji("<b>")).toThrow();
    expect(() => checkEmoji("🍕")).toThrow();
  });
});
