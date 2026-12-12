import { readFileSync } from "node:fs";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { checkAvatarJpeg } from "../../src/lib/avatar-image";
import { syntheticPhoto } from "../fixtures/photos.mjs";

// Selfie avatars end to end, against the local Supabase (`npm run db:start`):
// upload + compression, emoji and no-avatar players, the host's screens,
// reconnection, the result card, rematch and access control.

const PHONE = { width: 390, height: 844 };
const shots = "test-results/screens";

async function phone(browser: Browser) {
  const ctx = await browser.newContext({ viewport: PHONE, hasTouch: true, isMobile: true });
  return ctx.newPage();
}

const avatars = (page: Page, kind: "photo" | "emoji" | "initials") => page.locator(`[data-avatar="${kind}"]`);

/** Every selfie <img> on the page has actually loaded at 256 px. */
async function expectPhotosLoaded(page: Page, n: number) {
  await expect(avatars(page, "photo")).toHaveCount(n);
  await expect
    .poll(() => page.locator('[data-avatar="photo"] img').evaluateAll((els) => els.map((e) => (e as HTMLImageElement).naturalWidth)))
    .toEqual(Array(n).fill(256));
}

test("players join with a selfie, an emoji or nothing, and keep them through the game and the rematch", async ({
  browser,
}) => {
  const host = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  await host.goto("/en/quiz/new");
  await expect(host).toHaveURL(/#key=/);
  await host.getByRole("button", { name: "Host a game" }).click();
  const pin = (await host.getByTestId("pin").innerText()).trim();

  // ---- Mira: selfie. The button stays disabled until an avatar is ready.
  const mira = await phone(browser);
  await mira.goto(`/en/play/${pin}`);
  await mira.getByLabel("Your nickname").fill("Mira");
  const go = mira.getByRole("button", { name: "Let's go" });
  await expect(go).toBeDisabled();
  await expect(mira.getByText("Take a selfie or pick an emoji to continue.")).toBeVisible();
  await mira.getByLabel("Take a selfie").setInputFiles({ name: "IMG_0001.png", mimeType: "image/png", buffer: syntheticPhoto(1) });
  await expect(mira.getByText("Photo ready!")).toBeVisible();
  await expect(mira.getByTestId("avatar-preview").locator("img")).toBeVisible();
  await expect(go).toBeEnabled();
  await mira.screenshot({ path: `${shots}/join-selfie-preview.png` });

  const upload = mira.waitForRequest((r) => r.url().endsWith("/api/games/join"));
  await go.click();
  const body = (await upload).postDataBuffer()!;
  const jpeg = body.subarray(body.indexOf(Buffer.from([0xff, 0xd8, 0xff])));
  expect(body.length).toBeLessThan(100 * 1024 + 2048); // ~256 px JPEG, well under 100 KB
  expect(checkAvatarJpeg(new Uint8Array(jpeg))).toMatchObject({ ok: true, width: 256, height: 256 });
  await expect(mira.getByText("You're in!")).toBeVisible();
  await expectPhotosLoaded(mira, 1);

  // ---- Ben: emoji. Picking a photo then an emoji keeps only the emoji.
  const ben = await phone(browser);
  await ben.goto(`/en/play/${pin}`);
  await ben.getByLabel("Your nickname").fill("Ben");
  await ben.getByLabel("Choose a photo").setInputFiles({ name: "x.png", mimeType: "image/png", buffer: syntheticPhoto(2, 600, 600) });
  await expect(ben.getByTestId("avatar-preview").locator("img")).toBeVisible();
  await ben.getByRole("button", { name: "🐸" }).click();
  await expect(ben.getByTestId("avatar-preview")).toHaveText("🐸");
  await ben.getByRole("button", { name: "Let's go" }).click();
  await expect(ben.getByText("You're in!")).toBeVisible();

  // ---- An unreadable file is refused without breaking the form.
  const eve = await phone(browser);
  await eve.goto(`/en/play/${pin}`);
  await eve.getByLabel("Choose a photo").setInputFiles({ name: "notes.png", mimeType: "image/png", buffer: Buffer.from("nope") });
  await expect(eve.getByText("This photo can't be used. Try another one or pick an emoji.")).toBeVisible();
  await expect(eve.getByRole("button", { name: "Let's go" })).toBeDisabled();

  // ---- An older client joins with the previous API (no avatar): initials.
  const old = await host.request.post("/api/games/join", { data: { pin, name: "Old Timer" } });
  expect(old.ok()).toBe(true);

  // ---- Host lobby shows all three kinds
  await expect(host.getByRole("heading", { name: "3 player(s)" })).toBeVisible();
  await expectPhotosLoaded(host, 1);
  await expect(avatars(host, "emoji")).toHaveText(["🐸"]);
  await expect(avatars(host, "initials")).toHaveText(["OT"]);
  await host.screenshot({ path: `${shots}/host-lobby-avatars.png` });

  // ---- Access control: the selfie URL is signed and game-scoped; the bucket is private
  const src = await host.locator('[data-avatar="photo"] img').getAttribute("src");
  expect(src).toMatch(/^\/api\/games\/[0-9a-f-]{36}\/avatars\/[0-9a-f-]{36}\?v=/);
  const res = await host.request.get(src!);
  expect(res.headers()["cache-control"]).toMatch(/^private/);
  expect((await host.request.get(src!.split("?")[0])).status()).toBe(404);
  expect((await host.request.get(src!.replace(/s=[^&]+/, "s=" + "A".repeat(32)))).status()).toBe(404);
  const supabase = process.env.NEXT_PUBLIC_SUPABASE_URL ?? readFileSync(".env.local", "utf8").match(/NEXT_PUBLIC_SUPABASE_URL=(.*)/)![1];
  const listing = await host.request.post(`${supabase}/storage/v1/object/list/player-avatars`, { data: { prefix: "" } });
  expect(listing.ok()).toBe(false);

  // ---- Play through: Mira reconnects mid-game and keeps her photo
  await host.getByRole("button", { name: "Start the quiz" }).click();
  await mira.reload();
  await expect(mira.getByRole("button", { name: /Canberra/ })).toBeVisible();
  await mira.getByRole("button", { name: /Canberra/ }).click();
  await host.getByRole("button", { name: "Show the answer" }).click();
  await host.getByRole("button", { name: "Leaderboard" }).click();
  await expectPhotosLoaded(host, 1);
  await expect(host.locator("[data-avatar]")).toHaveCount(3);
  await host.screenshot({ path: `${shots}/host-leaderboard-avatars.png` });
  for (let i = 2; i <= 8; i++) {
    await host.getByRole("button", { name: "Next question" }).click();
    await host.getByRole("button", { name: "Show the answer" }).click();
    await host.getByRole("button", { name: "Leaderboard" }).click();
  }
  await host.getByRole("button", { name: "See the podium" }).click();

  // ---- Podium (large photos) and awards
  await expect(host.getByRole("heading", { name: "Final podium" })).toBeVisible();
  // Mira wins alone; Ben and Old Timer tie for second.
  await expect(host.locator('[data-testid="faces"] [data-avatar="photo"]')).toHaveCount(1);
  await expect(host.locator('[data-testid="faces"] [data-avatar]')).toHaveCount(3);
  await host.waitForTimeout(3000);
  await host.screenshot({ path: `${shots}/host-podium-avatars.png` });
  await host.getByRole("button", { name: /Show awards/ }).click();
  await expect(host.getByTestId("faces")).toBeVisible();
  await host.screenshot({ path: `${shots}/host-award-avatars.png` });

  // ---- Mira's downloadable card includes her photo
  await expect(mira.getByText("Victory!")).toBeVisible();
  const download = mira.waitForEvent("download");
  await mira.getByRole("button", { name: "Download my card" }).click();
  const card = await (await download).path();
  const centre = await mira.evaluate(async (data) => {
    const img = await createImageBitmap(await (await fetch(data)).blob());
    const c = new OffscreenCanvas(img.width, img.height).getContext("2d")!;
    c.drawImage(img, 0, 0);
    return [img.width, img.height, ...c.getImageData(540, 430, 1, 1).data.slice(0, 3)];
  }, "data:image/png;base64," + readFileSync(card).toString("base64"));
  expect(centre.slice(0, 2)).toEqual([1080, 1920]);
  expect(centre.slice(2)).not.toEqual([0x20, 0x19, 0x33]); // not the empty background

  // ---- Rematch keeps avatars without re-uploading
  await host.getByRole("button", { name: "Podium" }).click();
  await host.getByRole("button", { name: "Play again" }).click();
  await expect(host.getByRole("heading", { name: "3 player(s)" })).toBeVisible();
  await expectPhotosLoaded(host, 1);
  await expect(avatars(host, "emoji")).toHaveText(["🐸"]);
  await expect(mira.getByText(/Mira · 0 pts/)).toBeVisible();
  await expectPhotosLoaded(mira, 1);
});
