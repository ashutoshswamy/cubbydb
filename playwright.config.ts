import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests/browser",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  use: {
    // Locally, use the installed Chrome instead of downloading one.
    ...(process.env.CI ? {} : { channel: "chrome" }),
    permissions: ["clipboard-read", "clipboard-write"],
    trace: "retain-on-failure",
  },
});
