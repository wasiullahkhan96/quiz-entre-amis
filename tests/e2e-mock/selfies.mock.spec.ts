import { mkdirSync, readFileSync } from "node:fs";
import { type Browser, type BrowserContext, expect, type Page, test } from "@playwright/test";
import { checkAvatarJpeg } from "../../src/lib/avatar-image";
import type { HostView, PlayerView, RankedPlayer } from "../../src/lib/game/types";
import { syntheticPhoto } from "../fixtures/photos.mjs";

// Avatar UI against a production build with the API mocked in the browser, so
// it runs without Supabase: `npm run build && npm run test:e2e:mock`.
// Real-backend coverage: tests/e2e/avatars.spec.ts and tests/party-demo.mjs.

const G = "aaaaaaaa-0000-4000-8000-000000000001";
const PHONE = { width: 390, height: 844 };
const out = "test-results/mock";
const RECORD = !!process.env.RECORD_VIDEO; // needs Playwright's ffmpeg
mkdirSync(out, { recursive: true });
const names =
  "Mira Ben Luis Ida Leni Ada Kai Noa Ivo Max Lisa Hana Ali Lina Tom Mara Mila Leon Nico Toni Theo Mo Paul Emma Elif Luca Ella Lea Mia Felix".split(
    " ",
  );
const EMOJIS = ["🐻", "🐸", "🪩", "🦊", "🐙", "👽", "🦄", "🐧"];
const LEGACY = [25, 27]; // joined from an old client: no avatar at all
const BROKEN = 4; // selfie already cleaned up: the URL 404s
const id = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
const kind = (i: number) => (LEGACY.includes(i) ? "none" : i % 2 === 0 ? "photo" : "emoji");
const url = (i: number) => `/api/games/${G}/avatars/${id(i)}?v=v${i}&e=9999999999999&s=${"x".repeat(32)}`;

function players(scored = false): RankedPlayer[] {
  return names.map((name, i) => ({
    id: id(i),
    name,
    avatar: kind(i) === "photo" ? { url: url(i) } : kind(i) === "emoji" ? { emoji: EMOJIS[i % 8] } : undefined,
    score: scored ? 9000 - i * 280 : 0,
    lastPoints: scored ? 900 - i * 20 : 0,
    streak: scored ? 2 : 0,
    rank: scored ? i + 1 : 1,
  }));
}

function hostView(status: HostView["status"], extra: Partial<HostView> = {}): HostView {
  return {
    role: "host",
    gameId: G,
    pin: "424242",
    locale: "en",
    status,
    version: 1,
    serverNow: Date.now(),
    total: 8,
    players: players(status !== "lobby"),
    answeredCount: 0,
    question: null,
    nextGameId: null,
    ...extra,
  };
}

/** Selfies served from synthetic PNGs; counts requests per URL to check caching. */
async function serveSelfies(ctx: BrowserContext, hits: Map<string, number>, photos = new Map<string, Buffer>()) {
  await ctx.route(`**/api/games/${G}/avatars/**`, (route) => {
    const u = new URL(route.request().url());
    hits.set(u.pathname, (hits.get(u.pathname) ?? 0) + 1);
    const i = Number(u.pathname.slice(-12));
    if (i === BROKEN) return route.fulfill({ status: 404 });
    const body = photos.get(u.pathname) ?? syntheticPhoto(i, 256, 256);
    return route.fulfill({
      body,
      contentType: body[0] === 0xff ? "image/jpeg" : "image/png",
      headers: { "cache-control": "private, max-age=3600, immutable" },
    });
  });
}

async function hostPage(browser: Browser, video = false) {
  const ctx = await browser.newContext({
    viewport: { width: 1366, height: 900 },
    ...(video && RECORD && { recordVideo: { dir: `${out}/video`, size: { width: 1366, height: 900 } } }),
  });
  await ctx.addInitScript((g) => localStorage.setItem("kq-host:" + g, JSON.stringify("h".repeat(43))), G);
  return ctx;
}

/** How many avatars of each kind are on the page, counting only selfies that loaded at full size. */
const faces = (p: Page) =>
  p.evaluate(() => ({
    photo: [...document.querySelectorAll<HTMLImageElement>('[data-avatar="photo"] img')].filter((i) => i.naturalWidth >= 256)
      .length,
    emoji: document.querySelectorAll('[data-avatar="emoji"]').length,
    initials: document.querySelectorAll('[data-avatar="initials"]').length,
  }));
const sideScroll = (p: Page) => p.evaluate(() => document.documentElement.scrollWidth - innerWidth);

test("host screens show 30 players' avatars: lobby, intro, leaderboard, podium, awards", async ({ browser }) => {
  const ctx = await hostPage(browser, true);
  const hits = new Map<string, number>();
  await serveSelfies(ctx, hits);
  let view = hostView("lobby");
  await ctx.route(`**/api/games/${G}/host`, (r) => r.fulfill({ json: { ...view, serverNow: Date.now() } }));
  await ctx.route(`**/api/games/${G}/party?host`, (r) =>
    r.fulfill({
      json: [
        { key: "fast", value: 3, winners: ["Mira"], ids: [id(0)] },
        { key: "solo", value: 2, winners: ["Ben", "Luis", "Ida"], ids: [id(1), id(2), id(3)] },
        { key: "correct", value: 7, winners: ["Felix"], ids: [id(29)] },
      ],
    }),
  );
  const host = await ctx.newPage();
  const photos = names.filter((_, i) => kind(i) === "photo").length; // 15, one of them broken
  const want = { photo: photos - 1, emoji: 13, initials: 2 + 1 };

  // ---- Waiting room
  await host.goto(`/en/host/${G}`);
  await expect(host.getByRole("heading", { name: "30 player(s)" })).toBeVisible();
  await expect.poll(() => faces(host)).toEqual(want);
  await expect(host.getByTestId("lobby-player").filter({ hasText: "Leni" }).locator("[data-avatar]")).toHaveAttribute(
    "data-avatar",
    "initials", // Leni's selfie 404s: falls back to initials
  );
  await host.screenshot({ path: `${out}/host-lobby.png`, fullPage: true });
  // Two more polls (4 s each): selfies are not downloaded again.
  await host.waitForTimeout(8500);
  expect(Math.max(...hits.values())).toBe(1);
  expect(hits.size).toBe(photos);

  // ---- Cinematic intro
  await host.getByRole("button", { name: /Start with intro/ }).click();
  await expect(host.getByRole("dialog", { name: "Intro" })).toBeVisible();
  await host.waitForTimeout(1400);
  expect(await faces(host)).toMatchObject({ emoji: 13 }); // the marquee
  await host.screenshot({ path: `${out}/host-intro.png` });
  await host.getByRole("button", { name: "Skip intro" }).click();

  // ---- Live leaderboard (top 8)
  view = hostView("board", {
    question: { index: 0, q: "Q", a: ["a", "b"], t: 20, imageUrl: null, deadline: 0, correct: 0, counts: [20, 10] },
  });
  await host.reload();
  await expect(host.getByRole("heading", { name: "Leaderboard" })).toBeVisible();
  await expect.poll(async () => Object.values(await faces(host)).reduce((a, b) => a + b)).toBe(8);
  await host.waitForTimeout(900);
  await host.screenshot({ path: `${out}/host-leaderboard.png` });

  // ---- Final podium (large photos), with a tie for third
  view = hostView("ended", {
    players: players(true).map((p, i) => (i === 3 ? { ...p, score: players(true)[2].score, rank: 3 } : p)),
  });
  await host.reload();
  await expect(host.getByRole("heading", { name: "Final podium" })).toBeVisible();
  const podium = host.getByTestId("faces");
  await expect(podium).toHaveCount(3);
  await host.waitForTimeout(3600);
  const sizes = await podium.evaluateAll((els) => els.map((e) => (e.firstElementChild as HTMLElement).offsetWidth));
  expect(sizes[1]).toBeGreaterThan(sizes[0]); // winner (middle) is the biggest
  await host.screenshot({ path: `${out}/host-podium.png` });

  // ---- Funny awards
  await host.getByRole("button", { name: /Show awards/ }).click();
  await expect(host.getByTestId("faces").locator('[data-avatar="photo"]')).toHaveCount(1);
  await host.waitForTimeout(700);
  await host.screenshot({ path: `${out}/host-award-1.png` });
  await host.getByRole("button", { name: /Next award/ }).click();
  await expect(host.getByTestId("faces").locator("[data-avatar]")).toHaveCount(3);
  await host.waitForTimeout(700);
  await host.screenshot({ path: `${out}/host-award-2.png` });
  expect(await sideScroll(host)).toBeLessThanOrEqual(0);
  await ctx.close();
});

test("join: button disabled until a selfie or emoji; selfie compressed to a 256 px JPEG under 100 KB", async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    viewport: PHONE,
    isMobile: true,
    hasTouch: true,
    ...(RECORD && { recordVideo: { dir: `${out}/video`, size: PHONE } }),
  });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 }); // a mid-range phone
  const uploaded = new Map<string, Buffer>();
  await serveSelfies(ctx, new Map(), uploaded);
  let joined: { contentType: string; body: Buffer } | null = null;
  await ctx.route("**/api/games/join", (r) => {
    joined = { contentType: r.request().headers()["content-type"], body: r.request().postDataBuffer()! };
    return r.fulfill({ json: { gameId: G, playerId: id(0), playerToken: "p".repeat(43) } });
  });
  let me: RankedPlayer = { id: id(0), name: "Mira", score: 0, lastPoints: 0, rank: 1 };
  let status: PlayerView["status"] = "lobby";
  await ctx.route(`**/api/games/${G}/player`, (r) =>
    r.fulfill({
      json: {
        role: "player",
        gameId: G,
        status,
        version: 1,
        serverNow: Date.now(),
        total: 8,
        me,
        playerCount: 30,
        question: null,
        result: null,
        nextGameId: null,
      } satisfies PlayerView,
    }),
  );
  await ctx.route(`**/api/games/${G}/party`, (r) => r.fulfill({ json: { correct: 7, best: 4 } }));

  await page.goto("/en/play/424242");
  await page.getByLabel("Your nickname").fill("Mira");
  const go = page.getByRole("button", { name: "Let's go" });
  await expect(go).toBeDisabled();
  await expect(page.getByText("Take a selfie or pick an emoji to continue.")).toBeVisible();
  await expect(page.getByTestId("avatar-preview")).toHaveText("?");
  expect(await sideScroll(page)).toBeLessThanOrEqual(0);
  await page.screenshot({ path: `${out}/phone-join-empty.png` });

  // A 12-megapixel photo, compressed on a 4× slowed CPU.
  const big = syntheticPhoto(0, 3000, 4000);
  const t0 = Date.now();
  await page.getByLabel("Take a selfie").setInputFiles({ name: "IMG_4032.png", mimeType: "image/png", buffer: big });
  await expect(page.getByText("Photo ready!")).toBeVisible({ timeout: 20_000 });
  const ms = Date.now() - t0;
  await expect(go).toBeEnabled();
  const preview = page.getByTestId("avatar-preview");
  await expect(preview.locator("img")).toBeVisible();
  const box = (await preview.boundingBox())!;
  expect(Math.round(box.width)).toBe(Math.round(box.height));
  expect(await preview.evaluate((e) => getComputedStyle(e).borderRadius)).toBe("50%");
  await page.screenshot({ path: `${out}/phone-join-selfie.png` });

  // Switching to an emoji drops the photo; switching back works too.
  await page.getByRole("button", { name: "🦊" }).click();
  await expect(preview).toHaveText("🦊");
  await page.getByRole("button", { name: "🦊" }).click(); // un-pick: nothing chosen again
  await expect(go).toBeDisabled();
  await page.getByLabel("Choose a photo").setInputFiles({ name: "IMG_4032.png", mimeType: "image/png", buffer: big });
  await expect(go).toBeEnabled({ timeout: 20_000 });

  await go.click();
  await expect(page).toHaveURL(new RegExp(`/en/game/${G}`));
  expect(joined!.contentType).toMatch(/^multipart\/form-data/);
  const body = joined!.body;
  const start = body.indexOf(Buffer.from([0xff, 0xd8, 0xff]));
  const jpeg = body.subarray(start, body.indexOf(Buffer.from("\r\n--"), start));
  const check = checkAvatarJpeg(new Uint8Array(jpeg));
  expect(check).toEqual({ ok: true, width: 256, height: 256 });
  expect(jpeg.length).toBeLessThan(100 * 1024);
  expect(body.toString("latin1")).toContain('name="name"\r\n\r\nMira\r\n');
  console.log(`12 MP photo (${(big.length / 1e6).toFixed(1)} MB PNG) → ${jpeg.length} B JPEG in ${ms} ms at 4× CPU throttle`);

  // The player's own avatar round-trips (the server would store exactly these bytes).
  uploaded.set(new URL(url(0), "http://x").pathname, Buffer.from(jpeg));
  me = { ...me, avatar: { url: url(0) } };
  await page.reload(); // reconnection
  await expect(page.getByText("You're in!")).toBeVisible();
  await expect.poll(() => faces(page)).toEqual({ photo: 1, emoji: 0, initials: 0 });
  expect(await sideScroll(page)).toBeLessThanOrEqual(0);
  await page.screenshot({ path: `${out}/phone-lobby.png` });

  // ---- End screen and the downloadable card with the photo on it
  status = "ended";
  me = { ...me, score: 6400, rank: 2 };
  await page.reload();
  await expect(page.getByText("Finished")).toBeVisible();
  await page.screenshot({ path: `${out}/phone-end.png` });
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download my card" }).click();
  await (await download).saveAs(`${out}/card.png`);
  const [w, h, ...rgb] = await page.evaluate(async (b64) => {
    const img = await createImageBitmap(await (await fetch("data:image/png;base64," + b64)).blob());
    const c = new OffscreenCanvas(img.width, img.height).getContext("2d")!;
    c.drawImage(img, 0, 0);
    return [img.width, img.height, ...c.getImageData(540, 430, 1, 1).data.slice(0, 3)];
  }, readFileSync(`${out}/card.png`).toString("base64"));
  expect([w, h]).toEqual([1080, 1920]);
  expect(rgb).not.toEqual([0x20, 0x19, 0x33]); // the photo, not the background
  expect(rgb).not.toEqual([0xfc, 0xf5, 0xe8]); // nor the empty avatar disc
  await ctx.close();
});

test("join with an emoji sends JSON with the emoji apart from the nickname; narrow phones don't scroll sideways", async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  let sent: unknown = null;
  await ctx.route("**/api/games/join", (r) => {
    sent = r.request().postDataJSON();
    return r.fulfill({ status: 404, json: { error: "game_not_found" } });
  });
  await page.goto("/fr/play/424242");
  await page.getByLabel("Ton pseudo").fill("Zoé");
  await expect(page.getByRole("button", { name: "C'est parti" })).toBeDisabled();
  await expect(page.getByText("Prends un selfie ou choisis un emoji pour continuer.")).toBeVisible();
  await expect(page.getByLabel("Prendre un selfie")).toHaveAttribute("capture", "user");
  await expect(page.getByLabel("Choisir une photo")).not.toHaveAttribute("capture");
  expect(await sideScroll(page)).toBeLessThanOrEqual(0);
  await page.screenshot({ path: `${out}/phone-320-fr.png`, fullPage: true });
  await page.getByRole("button", { name: "🐙" }).click();
  await page.getByRole("button", { name: "C'est parti" }).click();
  await expect(page.getByText("Partie introuvable : vérifie le code PIN.")).toBeVisible();
  expect(sent).toEqual({ pin: "424242", name: "Zoé", emoji: "🐙" });

  // An unreadable "photo" is refused in the browser, before any upload.
  await page.getByLabel("Choisir une photo").setInputFiles({ name: "x.png", mimeType: "image/png", buffer: Buffer.from("nope") });
  await expect(page.getByText("Cette photo ne passe pas. Essaie-en une autre ou choisis un emoji.")).toBeVisible();
  await expect(page.getByTestId("avatar-preview")).toHaveText("🐙"); // previous choice kept
  await ctx.close();
});
