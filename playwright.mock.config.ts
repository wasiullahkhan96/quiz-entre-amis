import { defineConfig } from "@playwright/test";

// Browser tests with the API mocked in the page: no Supabase needed.
// `npm run build && npm run test:e2e:mock`
const PORT = 3210;

export default defineConfig({
  testDir: "tests/e2e-mock",
  timeout: 120_000,
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  outputDir: "test-results/mock-runs",
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
    // Optional: point at an already-installed Chromium (e.g. in CI images).
    launchOptions: { executablePath: process.env.CHROMIUM_PATH || undefined },
  },
  webServer: {
    command: `npx next start -p ${PORT}`,
    url: `http://localhost:${PORT}/fr`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
