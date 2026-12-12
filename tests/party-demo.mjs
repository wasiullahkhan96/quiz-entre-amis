// Run with node tests/party-demo.mjs after starting the local production build on port 3220.
// Creates a fresh local quiz, records the host screen, and keeps artifacts in test-results/night.
// Avatars: 15 players upload different synthetic selfies (big PNGs, compressed in the
// browser), 13 pick an emoji, and 2 join through the old avatar-less API (initials).
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { parse } from "dotenv";
import { readFileSync } from "node:fs";
import { syntheticPhoto } from "./fixtures/photos.mjs";
assert.equal(new URL(parse(readFileSync(".env.local")).NEXT_PUBLIC_SUPABASE_URL).hostname, "127.0.0.1");

const baseURL = "http://127.0.0.1:3220";
const names =
  "Mira Ben Luis Ida Leni Ada Kai Noa Ivo Max Lisa Hana Ali Lina Tom Mara Mila Leon Nico Toni Theo Mo Paul Emma Elif Luca Ella Lea Mia Felix".split(
    " ",
  );
const name = (i) => names[i];
const EMOJIS = ["🐻", "🐸", "🪩", "🦊", "🐙", "👽", "🦄", "🐧"];
const LEGACY = [25, 27];
const kind = (i) => (LEGACY.includes(i) ? "initials" : i % 2 === 0 ? "photo" : "emoji");
const count = (k) => names.filter((_, i) => kind(i) === k).length;
const errors = [],
  pages = [],
  uploads = [],
  avatarHits = new Map();
let answers = 0,
  stage = "setup";
const all = (f) => Promise.all(pages.map(f));
const see = (p, t) => p.getByText(t, { exact: true }).first().waitFor();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const b = await chromium.launch();
  const page = async (phone) => {
    const p = await b.newPage({
      baseURL,
      ...(phone
        ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
        : {
            viewport: { width: 1366, height: 900 },
            recordVideo: { dir: "test-results/night", size: { width: 1366, height: 900 } },
          }),
    });
    p.setDefaultTimeout(12000);
    p.on("response", (r) => {
      let path = new URL(r.url()).pathname;
      if (path.startsWith("/api/")) {
        if (!r.ok()) errors.push([path.split("/").pop(), r.status()]);
        else if (path.endsWith("/answer")) answers++;
        else if (path.includes("/avatars/") && !r.fromServiceWorker()) {
          const key = (phone ? "phone" : "host") + " " + r.url();
          avatarHits.set(key, (avatarHits.get(key) ?? 0) + 1);
        }
      }
    });
    p.on("request", (r) => {
      if (r.url().endsWith("/api/games/join") && r.method() === "POST") uploads.push(r.postDataBuffer()?.length ?? 0);
    });
    p.on("pageerror", (e) => errors.push(e.message.slice(0, 100)));
    return p;
  };
  /** Selfie <img> elements that finished loading at 256 px, and the counts of each avatar kind. */
  const faces = (p) =>
    p.evaluate(() => ({
      photo: [...document.querySelectorAll('[data-avatar="photo"] img')].filter((i) => i.naturalWidth === 256).length,
      emoji: document.querySelectorAll('[data-avatar="emoji"]').length,
      initials: document.querySelectorAll('[data-avatar="initials"]').length,
    }));
  const waitFaces = async (p, want) => {
    for (let t = 0; t < 40; t++) {
      const got = await faces(p);
      if (Object.entries(want).every(([k, v]) => got[k] === v)) return got;
      await sleep(250);
    }
    assert.deepEqual(await faces(p), want);
  };
  const h = await page(false),
    click = (name) => h.getByRole("button", { name, exact: typeof name === "string" }).click();
  const shot = (n) => h.screenshot({ path: "test-results/night/" + n + ".png" });
  const shotPhone = (p, n) => p.screenshot({ path: "test-results/night/phone-" + n + ".png" });
  try {
    await h.goto("/en/quiz/new");
    await h.waitForURL(/quiz\/[a-f0-9-]{36}#key=/);
    const url = new URL(h.url());
    await h.getByLabel("Quiz name").fill("Berlin Quiz Night");
    await see(h, "Saved");
    await click("Host a game");
    const pin = (await h.getByTestId("pin").innerText()).trim();
    await click("Music");
    await click("Sound effects");
    stage = "join";
    const t0 = Date.now();
    for (let j = 0; j < 30; j += 6)
      pages.push(
        ...(await Promise.all(
          Array.from({ length: 6 }, async (_, k) => {
            const i = j + k;
            const p = await page(true);
            if (kind(i) === "initials") {
              // An older client: joins with { pin, name } only and stores its token.
              const res = await p.request.post(baseURL + "/api/games/join", { data: { pin, name: name(i) } });
              const { gameId, playerToken } = await res.json();
              await p.goto("/en");
              await p.evaluate(([g, t]) => localStorage.setItem("kq-player:" + g, JSON.stringify(t)), [gameId, playerToken]);
              p.legacyUrl = "/en/game/" + gameId;
              return p;
            }
            await p.goto("/en/play/" + pin);
            await p.getByLabel("Your nickname").fill(name(i));
            assert.equal(await p.getByRole("button", { name: "Let's go" }).isDisabled(), true);
            if (kind(i) === "photo") {
              await p
                .getByLabel(i % 4 ? "Choose a photo" : "Take a selfie")
                .setInputFiles({ name: "IMG_" + i + ".png", mimeType: "image/png", buffer: syntheticPhoto(i) });
              await see(p, "Photo ready!");
            } else await p.getByRole("button", { name: EMOJIS[i % 8] }).click();
            const overflow = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
            assert.ok(overflow <= 0, "join form scrolls sideways");
            return p;
          }),
        )),
      );
    await shotPhone(pages[0], "join-form");
    await all(async (p, i) => {
      if (kind(i) === "initials") await p.goto(p.legacyUrl);
      else await p.getByRole("button", { name: "Let's go" }).click();
      await see(p, "You're in!");
    });
    await see(h, "30 player(s)");
    console.log("30 joined in", Date.now() - t0, "ms; selfie uploads (bytes):", Math.max(...uploads), "max");
    assert.ok(uploads.every((n) => n < 100 * 1024 + 2048), "a selfie upload exceeded ~100 KB");
    console.log("lobby avatars", await waitFaces(h, { photo: count("photo"), emoji: count("emoji"), initials: count("initials") }));
    await pages[0].getByRole("button", { name: "👏" }).click();
    await see(h, "👏");
    await shot("lobby");
    const scores = pages.map(() => 0);
    for (let q = 0; q < 8; q++) {
      stage = "Q" + (q + 1);
      await click(q ? "Next question" : /Start with intro/);
      if (!q) {
        await sleep(1300);
        await shot("intro");
      }
      const right = (i) => i === 0 || (i !== 29 && (i + q) % 3 !== 0);
      const correct = [1, 1, 1, 1, 2, 0, 0, 2][q];
      await all(async (p, i) => {
        const button = p.getByRole("button", {
          name: new RegExp("^" + "ABCD"[right(i) ? correct : (correct + 1) % [4, 3, 2, 4, 3, 4, 2, 4][q]] + " "),
        });
        await button.waitFor();
        if (q === 1 && (i === 29 || i === 28)) await p.reload(); // 28 has a selfie
        await sleep(440 + ((i * 157) % 1100));
        await button.click();
      });
      await all(async (p, i) => {
        await see(p, right(i) ? "Well done!" : "Missed");
        if (q === 7) {
          const stake = Math.round((scores[i] * [100, 25, 10][i % 3]) / 100);
          scores[i] += right(i) ? stake : -stake;
        } else if (right(i)) scores[i] += Number((await p.getByRole("status").innerText()).match(/\+(\d+)/)[1]);
      });
      console.log(stage, answers);
      await click("Leaderboard");
      await all((p) => see(p, "Watch the host's screen."));
      if (q === 0) {
        const top = await faces(h);
        assert.equal(top.photo + top.emoji + top.initials, 8, "leaderboard rows without avatars");
        await sleep(900);
        await shot("leaderboard");
      }
      if (q === 6) {
        stage = "wagers";
        await click("Open final wagers");
        await all(async (p, i) => {
          const button = p.getByRole("button", { name: new RegExp("^" + [100, 25, 10][i % 3] + "%") });
          await button.click();
          await p.getByText(/Locked in/).waitFor();
        });
        await see(h, "30 / 30");
        await click("Reveal results");
        await see(h, "100% · 10");
        console.log(stage, "30 confirmed");
        await sleep(800);
        await shot(stage);
      }
    }
    stage = "podium";
    await click("See the podium");
    await see(h, "Final podium");
    await all((p, i) => see(p, i ? "Finished" : "Victory!"));
    const result = await h.request.get("/api/quizzes/" + url.pathname.split("/").pop() + "/results", {
      headers: { authorization: "Bearer " + url.hash.slice(5) },
    });
    const rows = (await result.json())[0].players;
    assert.equal(rows.length, 30);
    await all(async (p, i) => {
      const rank = 1 + scores.filter((n) => n > scores[i]).length;
      assert.deepEqual(
        rows.find((r) => r.name === name(i)),
        { name: name(i), score: scores[i], rank },
      );
      await see(p, scores[i] + " points");
    });
    console.log("30 scores and ranks verified", rows.slice(0, 3));
    // Every player still has their own avatar at the end (28 reconnected mid-game).
    await all(async (p, i) => {
      const mine = await waitFaces(p, { photo: kind(i) === "photo" ? 1 : 0, emoji: kind(i) === "emoji" ? 1 : 0, initials: kind(i) === "initials" ? 1 : 0 });
      assert.ok(mine, "player " + i);
    });
    await shotPhone(pages[0], "end");
    const download = pages[0].waitForEvent("download");
    await pages[0].getByRole("button", { name: "Download my card" }).click();
    await (await download).saveAs("test-results/night/card.png");
    const pixel = await pages[0].evaluate(async (b64) => {
      const img = await createImageBitmap(await (await fetch("data:image/png;base64," + b64)).blob());
      const c = new OffscreenCanvas(img.width, img.height).getContext("2d");
      c.drawImage(img, 0, 0);
      return [...c.getImageData(540, 430, 1, 1).data.slice(0, 3)];
    }, readFileSync("test-results/night/card.png").toString("base64"));
    assert.notDeepEqual(pixel, [0x20, 0x19, 0x33], "card has no avatar");
    await sleep(3400);
    const podium = await faces(h);
    assert.ok(podium.photo + podium.emoji + podium.initials >= 3, "podium without avatars");
    await shot("podium");
    await click(/Show awards/);
    await see(h, "Podium");
    let awards = 0;
    for (;;) {
      awards++;
      assert.ok(await h.getByTestId("faces").count(), "award without winner avatars");
      await sleep(950);
      if (awards === 1) await shot("award");
      if (!(await h.getByRole("button", { name: /Next award/ }).count())) break;
      await click(/Next award/);
    }
    console.log("awards with avatars", awards);
    stage = "rematch";
    await click("Play again");
    await see(h, "30 player(s)");
    assert.notEqual((await h.getByTestId("pin").innerText()).trim(), pin);
    await all(async (p, i) => {
      await see(p, "You're in!");
      await see(p, name(i) + " · 0 pts");
    });
    console.log("rematch 30 reset; avatars", await waitFaces(h, { photo: count("photo"), emoji: count("emoji"), initials: count("initials") }));
    await shot("rematch");
    // Performance: each viewer downloads each selfie about once (URLs are stable and cached).
    const hits = [...avatarHits.values()];
    console.log("selfie downloads", hits.reduce((a, b) => a + b, 0), "max per viewer+url", Math.max(...hits));
    assert.equal(errors.length, 0);
  } catch (e) {
    console.log(
      stage,
      e.message
        .replace(/token=[^\s]+/g, "")
        .split("\n")
        .slice(0, 6)
        .join(" ")
        .replace(/#key=\S+/g, ""),
    );
    console.log((await h.locator("body").innerText()).slice(0, 550), await pages[0]?.locator("body").innerText());
    process.exitCode = 1;
  } finally {
    console.log("answers", answers, "errors", errors.length, errors.slice(0, 5));
    await h.context().close();
    console.log(await h.video().path());
    await b.close();
  }
})();
