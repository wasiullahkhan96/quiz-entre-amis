// Join and selfie routes against an in-memory stand-in for Supabase, so the
// upload validation and scoped access run without a database.
// The same flows run for real in tests/e2e/avatars.spec.ts and tests/party-demo.mjs.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const state = {
  games: [] as Row[],
  players: [] as Row[],
  objects: new Map<string, Uint8Array>(),
  removed: [] as string[],
  /** Simulates a database without the avatar migration. */
  noAvatarSchema: false,
};

function table(name: "games" | "players") {
  const filters: ((r: Row) => boolean)[] = [];
  let op: "select" | "insert" | "update" = "select",
    payload: Row = {},
    head = false;
  const rows = () => state[name].filter((r) => filters.every((f) => f(r)));
  const run = () => {
    if (op === "insert") {
      const row = { id: crypto.randomUUID(), ...payload };
      state[name].push(row);
      return [row];
    }
    if (op === "update") return rows().map((r) => Object.assign(r, payload));
    return rows();
  };
  let missing = false;
  const b = {
    select: (c?: string, o?: { head?: boolean }) => ((missing ||= state.noAvatarSchema && !!c?.includes("avatar")), (head = !!o?.head), b),
    insert: (p: Row) => ((missing ||= state.noAvatarSchema && "avatar_emoji" in p), (op = "insert"), (payload = p), b),
    update: (p: Row) => ((op = "update"), (payload = p), b),
    eq: (k: string, v: unknown) => (filters.push((r) => r[k] === v), b),
    in: (k: string, v: unknown[]) => (filters.push((r) => v.includes(r[k])), b),
    maybeSingle: async () => (missing ? fail() : { data: run()[0] ?? null, error: null }),
    single: async () => (missing ? fail() : { data: run()[0], error: null }),
    then: (ok: (v: unknown) => void) => {
      if (missing) return ok(fail());
      const data = run();
      ok({ data: head ? null : data, count: data.length, error: null });
    },
  };
  return b;
}

const fail = () => ({ data: null, error: { code: "PGRST204", message: "Could not find the 'avatar_emoji' column" } });
const fake = {
  from: table,
  rpc: async () => ({ data: [], error: null }),
  storage: {
    from: (bucket: string) => ({
      upload: async (path: string, bytes: Uint8Array) => {
        expect(bucket).toBe("player-avatars");
        state.objects.set(path, bytes);
        return { error: null };
      },
      download: async (path: string) =>
        state.objects.has(path)
          ? { data: new Blob([state.objects.get(path)! as BlobPart], { type: "image/jpeg" }), error: null }
          : { data: null, error: new Error("not found") },
      remove: async (paths: string[]) => {
        paths.forEach((p) => state.objects.delete(p));
        state.removed.push(...paths);
        return { error: null };
      },
    }),
  },
};
vi.mock("@/lib/supabase/server", () => ({ db: () => fake }));
process.env.SUPABASE_SECRET_KEY ??= "route-test-secret";

const { POST: join } = await import("@/app/api/games/join/route");
const { GET: avatar } = await import("@/app/api/games/[id]/avatars/[playerId]/route");
const { playerView } = await import("@/lib/game/service");

const GAME = "aaaaaaaa-0000-4000-8000-000000000001";
const seg = (m: number, p: number[]) => [0xff, m, (p.length + 2) >> 8, (p.length + 2) & 255, ...p];
const jpeg = (w = 256, h = 256, extra: number[] = []) =>
  new Uint8Array([
    0xff, 0xd8, ...seg(0xe0, [74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]), ...extra,
    ...seg(0xc0, [8, h >> 8, h & 255, w >> 8, w & 255, 1, 1, 0x11, 0]), ...seg(0xda, [1, 1, 0, 0, 63, 0]), 1, 2, 0xff, 0xd9,
  ]);

function multipart(fields: Record<string, string>, photo?: { bytes: Uint8Array; type: string }) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  if (photo) form.set("photo", new Blob([photo.bytes as BlobPart], { type: photo.type }), "selfie.jpg");
  return new Request("http://x/api/games/join", { method: "POST", body: form });
}
const json = (body: unknown) =>
  new Request("http://x/api/games/join", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
const ctx = (id: string, playerId: string) => ({ params: Promise.resolve({ id, playerId }) });

beforeEach(() => {
  state.noAvatarSchema = false;
  state.games = [{ id: GAME, pin: "123456", status: "lobby", question_index: -1, version: 0, questions: [] }];
  state.players = [];
  state.objects.clear();
  state.removed = [];
});

describe("joining with an avatar", () => {
  it("stores a valid selfie privately and keeps the nickname separate", async () => {
    const res = await join(multipart({ pin: "123456", name: " Mira " }, { bytes: jpeg(), type: "image/jpeg" }), {});
    expect(res.status).toBe(200);
    const { playerId } = await res.json();
    const p = state.players.find((r) => r.id === playerId)!;
    expect(p.name).toBe("Mira");
    expect(p.avatar_emoji).toBeNull();
    expect(p.avatar_path).toMatch(new RegExp(`^${GAME}/[A-Za-z0-9_-]{24}\\.jpg$`));
    expect(state.objects.has(p.avatar_path as string)).toBe(true);
  });

  it("accepts an iPhone Safari selfie with EXIF, and stores it without the EXIF", async () => {
    const exif = seg(0xe1, [69, 120, 105, 102, 0, 0, 0x4d, 0x4d, 0, 0x2a]);
    const res = await join(multipart({ pin: "123456", name: "Wasi" }, { bytes: jpeg(256, 256, exif), type: "image/jpeg" }), {});
    expect(res.status).toBe(200);
    const stored = [...state.objects.values()][0];
    expect(stored).toEqual(jpeg());
  });

  it("accepts an emoji (JSON, as before) and plain old joins without any avatar", async () => {
    expect((await join(json({ pin: "123456", name: "Ben", emoji: "🐻" }), {})).status).toBe(200);
    expect((await join(json({ pin: "123456", name: "Old" }), {})).status).toBe(200);
    expect(state.players.map((p) => [p.name, p.avatar_emoji ?? null, p.avatar_path ?? null])).toEqual([
      ["Ben", "🐻", null],
      ["Old", null, null],
    ]);
  });

  it.each([
    ["a PNG", { bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]), type: "image/png" }, 415, "invalid_avatar"],
    ["SVG disguised as JPEG", { bytes: new TextEncoder().encode("<svg/>"), type: "image/jpeg" }, 415, "invalid_avatar"],
    ["a huge image", { bytes: jpeg(3000, 3000), type: "image/jpeg" }, 415, "invalid_avatar"],
    ["a file over 150 KB", { bytes: new Uint8Array(160 * 1024).fill(0xff), type: "image/jpeg" }, 413, "avatar_too_large"],
  ])("rejects %s and stores nothing", async (_, photo, status, error) => {
    const res = await join(multipart({ pin: "123456", name: "Eve" }, photo), {});
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({ error });
    expect(state.players).toHaveLength(0);
    expect(state.objects.size).toBe(0);
  });

  it("rejects emojis outside the picker and still validates the nickname", async () => {
    expect((await join(json({ pin: "123456", name: "Eve", emoji: "<img>" }), {})).status).toBe(400);
    expect((await join(multipart({ pin: "123456", name: "" }, { bytes: jpeg(), type: "image/jpeg" }), {})).status).toBe(400);
    expect(state.objects.size).toBe(0);
  });
});

describe("serving selfies", () => {
  async function joined() {
    const res = await join(multipart({ pin: "123456", name: "Mira" }, { bytes: jpeg(), type: "image/jpeg" }), {});
    const { playerId, playerToken } = await res.json();
    vi.spyOn(fake, "rpc").mockResolvedValue({ data: new Date().toISOString(), error: null } as never);
    const view = await playerView(GAME, playerToken);
    return { playerId, url: view.me.avatar!.url! };
  }

  it("serves the selfie through the signed URL from the player's view, privately cached", async () => {
    const { playerId, url } = await joined();
    const res = await avatar(new Request("http://x" + url), ctx(GAME, playerId));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    expect(res.headers.get("cache-control")).toMatch(/^private, max-age=\d+, immutable$/);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(jpeg());
  });

  it("404s without a valid signature, for another game, or once cleaned up", async () => {
    const { playerId, url } = await joined();
    const bare = url.split("?")[0];
    expect((await avatar(new Request("http://x" + bare), ctx(GAME, playerId))).status).toBe(404);
    const other = "bbbbbbbb-0000-4000-8000-000000000002";
    expect((await avatar(new Request("http://x" + url), ctx(other, playerId))).status).toBe(404);
    state.objects.clear();
    expect((await avatar(new Request("http://x" + url), ctx(GAME, playerId))).status).toBe(404);
  });
});

describe("before the avatar migration is applied", () => {
  it("joins and views still work, without avatars", async () => {
    state.noAvatarSchema = true;
    const res = await join(multipart({ pin: "123456", name: "Mira" }, { bytes: jpeg(), type: "image/jpeg" }), {});
    expect(res.status).toBe(200);
    const { playerToken } = await res.json();
    expect(state.players[0]).not.toHaveProperty("avatar_path");
    expect(state.objects.size).toBe(0); // no orphaned upload
    vi.spyOn(fake, "rpc").mockResolvedValue({ data: new Date().toISOString(), error: null } as never);
    const view = await playerView(GAME, playerToken);
    expect(view.me).toMatchObject({ name: "Mira" });
    expect(view.me.avatar).toBeUndefined();
  });
});
