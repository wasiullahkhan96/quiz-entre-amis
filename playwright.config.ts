import { defineConfig } from "@playwright/test";

// Browser tests against a production build and the local Supabase
// (`npm run db:start` first). Run with `npm run test:e2e`.
// To test a deployed site instead: BASE_URL=https://… npm run test:e2e
const PORT = 3200;
const remote = process.env.BASE_URL;

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 120_000,
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  outputDir: "test-results",
  use: { baseURL: remote ?? `http://localhost:${PORT}`, trace: "retain-on-failure" },
  webServer: remote ? undefined : {
    command: `npm run build && npx next start -p ${PORT}`,
    url: `http://localhost:${PORT}/fr`,
    reuseExistingServer: !process.env.CI,
    timeout: 240_000,
  },
});
