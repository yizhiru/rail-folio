import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "e2e",
  timeout: 30000,
  workers: 1,
  use: {
    actionTimeout: 5500,
    baseURL: "http://127.0.0.1:41784",
    channel: process.env.CI ? "chromium" : "chrome",
    viewport: { width: 1280, height: 840 },
  },
  webServer: { command: "npm run dev -- --host 127.0.0.1 --port 41784", url: "http://127.0.0.1:41784" },
});
