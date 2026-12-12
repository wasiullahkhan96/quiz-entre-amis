import { type Browser, expect, type Page, test } from "@playwright/test";

// A full game in French with the sample quiz: one host on a laptop-sized
// screen and two players on phone-sized screens, each in its own browser
// context (separate localStorage, like separate devices).

const PHONE = { width: 390, height: 844 };
const shots = "test-results/screens";

async function phone(browser: Browser) {
  const ctx = await browser.newContext({ viewport: PHONE, hasTouch: true, isMobile: true });
  return ctx.newPage();
}

/** Fails if the page scrolls sideways (layout wider than the screen). */
async function expectNoSideScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

test("host and two players play a full game, then a rematch", async ({ browser }) => {
  // ---- Host creates a quiz and opens a lobby
  const hostCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const host = await hostCtx.newPage();
  await host.goto("/fr/quiz/new");
  await expect(host).toHaveURL(/\/fr\/quiz\/[0-9a-f-]{36}#key=/);
  await host.getByRole("button", { name: "Créer une partie" }).click();
  await expect(host).toHaveURL(/\/fr\/host\//);
  const pin = (await host.getByTestId("pin").textContent())!.trim();
  expect(pin).toMatch(/^\d{6}$/);
  await expect(host.getByRole("img", { name: new RegExp(`/fr/play/${pin}$`) })).toBeVisible(); // QR code
  await host.screenshot({ path: `${shots}/host-lobby.png` });

  // ---- Two players join from the QR link
  const alice = await phone(browser);
  const bob = await phone(browser);
  for (const [page, name, emoji] of [
    [alice, "Alice", "🦊"],
    [bob, "Bob", "🐸"],
  ] as const) {
    await page.goto(`/fr/play/${pin}`);
    await expectNoSideScroll(page);
    await page.getByLabel("Ton pseudo").fill(name);
    // An avatar (selfie or emoji) is required before joining.
    await expect(page.getByRole("button", { name: "C'est parti" })).toBeDisabled();
    await page.getByRole("button", { name: emoji }).click();
    await page.getByRole("button", { name: "C'est parti" }).click();
    await expect(page.getByText("Tu es dedans !")).toBeVisible();
  }
  await expect(host.getByRole("heading", { name: "2 joueur(s)" })).toBeVisible();

  // ---- Question 1: Alice right, Bob wrong; reveals as soon as both answered
  await host.getByRole("button", { name: "Lancer le quiz" }).click();
  await expect(host.getByRole("heading", { name: "Quelle est la capitale de l'Australie ?" })).toBeVisible();
  await expect(alice.getByRole("button", { name: /Canberra/ })).toBeVisible();
  await expectNoSideScroll(alice);
  await alice.screenshot({ path: `${shots}/player-question.png` });

  await alice.getByRole("button", { name: /Canberra/ }).click();
  await expect(alice.getByText("Réponse envoyée")).toBeVisible();
  await expect(host.getByText("1 / 2 réponse(s)")).toBeVisible();
  await bob.getByRole("button", { name: /Sydney/ }).click();

  await expect(alice.getByText("Bien joué !")).toBeVisible();
  await expect(alice.getByText("Tu es 1er")).toBeVisible();
  await expect(bob.getByText("Raté")).toBeVisible();
  await expect(host.getByRole("button", { name: "Classement" })).toBeVisible();
  await host.waitForTimeout(500); // let the reveal transition finish
  await host.screenshot({ path: `${shots}/host-reveal.png` });

  // ---- Leaderboard
  await host.getByRole("button", { name: "Classement" }).click();
  await expect(host.getByRole("heading", { name: "Classement" })).toBeVisible();
  await expect(bob.getByText("Regarde l'écran de l'hôte.")).toBeVisible();

  // ---- Question 2: a player reloads mid-question and picks up where they were
  await host.getByRole("button", { name: "Question suivante" }).click();
  await expect(bob.getByRole("button", { name: "B 3" })).toBeVisible();
  await bob.reload();
  await expect(bob.getByRole("button", { name: "B 3" })).toBeVisible();
  await expect(bob.getByText(/Bob · 0 pts/)).toBeVisible();

  // ---- The host skips through the remaining questions
  for (let i = 2; i <= 8; i++) {
    await host.getByRole("button", { name: "Voir la réponse" }).click();
    await host.getByRole("button", { name: "Classement" }).click();
    await host.getByRole("button", { name: i === 8 ? "Voir le podium" : "Question suivante" }).click();
  }

  // ---- Podium
  await expect(host.getByRole("heading", { name: "Podium final" })).toBeVisible();
  await expect(alice.getByText("Victoire !")).toBeVisible();
  await expect(bob.getByText("2e")).toBeVisible();
  await host.waitForTimeout(2500); // podium bars rise in one after another
  await host.screenshot({ path: `${shots}/host-podium.png` });
  await alice.screenshot({ path: `${shots}/player-end.png` });

  // ---- Rematch: new PIN, players follow automatically
  await host.getByRole("button", { name: "Rejouer" }).click();
  await expect(host.getByRole("heading", { name: "2 joueur(s)" })).toBeVisible();
  await expect(host.getByTestId("pin")).not.toHaveText(pin);
  await expect(alice.getByText("Tu es dedans !")).toBeVisible();
  await expect(bob.getByText("Tu es dedans !")).toBeVisible();
  await expect(alice.getByText(/Alice · 0 pts/)).toBeVisible();
});

test("joining with an unknown PIN shows a clear message", async ({ page }) => {
  await page.goto("/en");
  await page.getByLabel("PIN code").fill("000000");
  await page.getByLabel("Your nickname").fill("Zoe");
  await page.getByRole("button", { name: "🐧" }).click();
  await page.getByRole("button", { name: "Let's go" }).click();
  await expect(page.getByText("Game not found: check the PIN.")).toBeVisible();
});

test("a game page opened without a token explains what happened", async ({ page }) => {
  await page.goto("/en/game/00000000-0000-0000-0000-000000000000");
  await expect(page.getByText("You're not part of this game.")).toBeVisible();
  await page.goto("/en/host/00000000-0000-0000-0000-000000000000");
  await expect(page.getByText("This game isn't being hosted from this browser.")).toBeVisible();
});

test("unavailable audio does not prevent the host from starting", async ({ page, browser }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "AudioContext", { value: undefined });
  });
  await page.goto("/fr/quiz/new");
  await page.getByRole("button", { name: "Créer une partie" }).click();
  const pin = (await page.getByTestId("pin").innerText()).trim();
  const music = page.getByRole("button", { name: "Musique" });
  await expect(music).toHaveAttribute("aria-pressed", "false");
  await music.click();
  await expect(page.getByText("Audio indisponible")).toBeVisible();

  const player = await phone(browser);
  await player.goto(`/fr/play/${pin}`);
  await player.getByLabel("Ton pseudo").fill("Alice");
  await player.getByRole("button", { name: "🦄" }).click();
  await player.getByRole("button", { name: "C'est parti" }).click();
  await expect(player.getByText("Tu es dedans !")).toBeVisible();
  await page.getByRole("button", { name: "Lancer le quiz" }).click();
  await expect(player.getByRole("button", { name: /Canberra/ })).toBeVisible();
});
