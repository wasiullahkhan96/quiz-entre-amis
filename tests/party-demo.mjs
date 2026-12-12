// Run with node tests/party-demo.mjs after starting the local production build on port 3220.
// Creates a fresh local quiz, records the host screen, and keeps artifacts in test-results/night.
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { parse } from "dotenv";
import { readFileSync } from "node:fs";
assert.equal(new URL(parse(readFileSync(".env.local")).NEXT_PUBLIC_SUPABASE_URL).hostname, "127.0.0.1");
function chime() {
  const rate = 16000,
    frames = (rate * 3) / 2,
    wav = Buffer.alloc(44 + frames * 2);
  wav.write("RIFF");
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++) {
    const t = i / rate;
    wav.writeInt16LE(
      5000 * Math.sin(2 * Math.PI * (330 + 110 * Math.floor(t * 2)) * t) * Math.exp(-5 * (t % 0.5)),
      44 + i * 2,
    );
  }
  return { name: "chime.wav", mimeType: "audio/wav", buffer: wav };
}

const baseURL = "http://127.0.0.1:3220";
const names =
  "Mira Ben Luis Ida Leni Ada Kai Noa Ivo Max Lisa Hana Ali Lina Tom Mara Mila Leon Nico Toni Theo Mo Paul Emma Elif Luca Ella Lea Mia Felix".split(
    " ",
  );
const name = (i) => (i === 0 ? "🐻Mira" : names[i]);
const errors = [],
  pages = [];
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
      }
    });
    p.on("pageerror", (e) => errors.push(e.message.slice(0, 100)));
    return p;
  };
  const h = await page(false),
    click = (name) => h.getByRole("button", { name, exact: typeof name === "string" }).click();
  const shot = (n) => h.screenshot({ path: "test-results/night/" + n + ".png" });
  try {
    await h.goto("/en/quiz/new");
    await h.waitForURL(/quiz\/[a-f0-9-]{36}#key=/);
    const url = new URL(h.url());
    await h.getByLabel("Quiz name").fill("Berlin Quiz Night");
    const q = h.getByRole("region", { name: "Question 1" });
    await q.getByLabel("Round type").selectOption("person");
    await q
      .getByRole("textbox", { name: "Question 1" })
      .fill("Who once took the U8 in the wrong direction for 12 stops?");
    for (let i = 0; i < 4; i++) await q.getByLabel("Answer " + "ABCD"[i], { exact: true }).fill(names[i]);
    const song = h.getByRole("region", { name: "Question 2" });
    await song.getByLabel("Round type").selectOption("song");
    await song.getByRole("textbox", { name: "Question 2" }).fill("How many notes can you hear?");
    await song.locator('input[accept^="audio"]').setInputFiles(chime());
    await h.locator("audio").waitFor();
    await see(h, "Saved");
    await click("Host a game");
    const pin = (await h.getByTestId("pin").innerText()).trim();
    await click("Music");
    await click("Sound effects");
    stage = "join";
    for (let j = 0; j < 30; j += 6)
      pages.push(
        ...(await Promise.all(
          Array.from({ length: 6 }, async (_, k) => {
            const p = await page(true);
            await p.goto("/en/play/" + pin);
            await p.getByLabel("Your nickname").fill(names[j + k]);
            if (j + k === 0) await p.getByRole("button", { name: "🐻" }).click();
            return p;
          }),
        )),
      );
    await all(async (p) => {
      await p.getByRole("button", { name: "Let's go" }).click();
      await see(p, "You're in!");
    });
    await see(h, "30 player(s)");
    console.log("30 joined");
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
      if (q === 1) {
        await h.locator("audio[autoplay]").waitFor();
        await h.waitForFunction(() => document.querySelector("audio[autoplay]")?.currentTime > 0);
        console.log("clip played");
      }
      const right = (i) => i === 0 || (i !== 29 && (i + q) % 3 !== 0);
      const correct = [1, 1, 1, 1, 2, 0, 0, 2][q];
      await all(async (p, i) => {
        const button = p.getByRole("button", {
          name: new RegExp("^" + "ABCD"[right(i) ? correct : (correct + 1) % [4, 3, 2, 4, 3, 4, 2, 4][q]] + " "),
        });
        await button.waitFor();
        if (q === 1 && i === 29) await p.reload();
        await sleep((q === 1 ? 1500 : 440) + ((i * 157) % 1100));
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
      if (q === 0 || q === 6) {
        stage = q ? "wagers" : "poll";
        if (q === 0) {
          await h.locator("summary").click();
          await click("Open vote");
        } else await click("Open final wagers");
        await all(async (p, i) => {
          const button = q
            ? p.getByRole("button", { name: new RegExp("^" + [100, 25, 10][i % 3] + "%") })
            : p.getByRole("button", { name: names[1 + (i % 8)], exact: true });
          await button.click();
          await p.getByText(/Locked in/).waitFor();
        });
        await see(h, "30 / 30");
        await click("Reveal results");
        await see(h, q ? "100% · 10" : "Ben · 4");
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
    const download = pages[0].waitForEvent("download");
    await pages[0].getByRole("button", { name: "Download my card" }).click();
    await (await download).saveAs("test-results/night/card.png");
    await sleep(3400);
    await shot("podium");
    await click(/Show awards/);
    await see(h, "Podium");
    await sleep(950);
    await shot("award");
    while (await h.getByRole("button", { name: /Next award/ }).count()) {
      await click(/Next award/);
      await sleep(950);
    }
    stage = "rematch";
    await click("Play again");
    await see(h, "30 player(s)");
    assert.notEqual((await h.getByTestId("pin").innerText()).trim(), pin);
    await all(async (p, i) => {
      await see(p, "You're in!");
      await see(p, name(i) + " · 0 pts");
    });
    console.log("rematch 30 reset");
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
