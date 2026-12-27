// Retakes the Studio pictures used by the README and the website, with sample data.
// Run `npm run build` first. Needs Chrome, cwebp and ffmpeg (macOS: brew install webp ffmpeg).
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { CubbyDB } from "../dist/core/index.js";
import { startStudio } from "../dist/server/index.js";

const out = new URL("../website/public/studio/", import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const dir = mkdtempSync(join(tmpdir(), "cubby-shots-"));
const file = join(dir, "cubby.sqlite");
const db = new CubbyDB({ path: file });

const names = ["amara", "bo", "chidi", "dara", "eun", "farah", "goran", "hana", "imani", "jonas", "kaito", "leila", "mateo", "nadia", "otis", "priya", "quinn", "rosa", "soren", "tala"];
const items = ["sword", "shield", "map", "rope", "lantern"];
for (const [i, name] of names.entries()) {
  await db.set(name, { balance: (i * 137 + 42) % 960, team: ["red", "blue", "green"][i % 3], items: items.slice(0, 1 + (i % 5)), premium: i % 4 === 0 });
}
await db.set("motd", "Double coins this weekend");
for (const id of ["harbor", "northside", "tidepool"]) await db.table("guilds").set(id, { prefix: "!" });
await db.table("cooldowns").set("bo", 3);
await db.add("chidi.balance", -40);
await db.push("chidi.items", "rope");
// Spread the times out, as in a database that has been used for a while.
const raw = new DatabaseSync(file);
raw.exec(`UPDATE cubby_entries SET updated_at = updated_at - 60000 * (180 + unicode("key") * 7919 % 2600)`);
raw.exec(`UPDATE cubby_history AS h SET saved_at = (SELECT updated_at - 1500000 * (e.version - h.version) FROM cubby_entries e WHERE e.tbl = h.tbl AND e."key" = h."key")`);
raw.close();

const server = await startStudio({ database: file, port: 0 });
const browser = await chromium.launch({ channel: "chrome" });
// The link signs in once, so both themes use its session.
const login = await browser.newContext();
await (await login.newPage()).goto(server.link);
const storageState = await login.storageState();
const showSamplePath = (page) => page.route("**/api/tables", async (route) => {
  const response = await route.fetch();
  await route.fulfill({ response, json: { ...(await response.json()), database: "/home/ann/my-bot/data/cubby.sqlite" } });
});
for (const colorScheme of ["light", "dark"]) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2, colorScheme, storageState });
  await showSamplePath(page);
  const shot = async (name, target = page) => {
    await page.mouse.move(0, 0);
    await page.waitForTimeout(400);
    const png = join(dir, `${name}-${colorScheme}.png`);
    await target.screenshot({ path: png });
    execFileSync("cwebp", ["-quiet", "-q", "88", png, "-o", join(out, `${name}-${colorScheme}.webp`)]);
  };
  await page.goto(new URL(server.link).origin);
  await page.getByRole("button", { name: "chidi" }).click();
  await page.locator(".cm-content").waitFor();
  await shot("edit");

  await page.getByRole("button", { name: "History" }).click();
  await page.locator(".history summary").first().click();
  await shot("history", page.getByRole("complementary"));
  await shot("past");
  await page.getByRole("button", { name: "History" }).click();

  // Another version arrives while this one is being edited.
  await page.route(/\/entries\/chidi/, (route) => route.request().method() !== "PUT" ? route.continue() : route.fulfill({
    status: 409,
    json: { error: { code: "CONFLICT", message: "" }, current: { key: "chidi", value: { balance: 301, team: "green", items: ["sword", "shield", "map", "rope"], premium: false }, version: 999, createdAt: 0, updatedAt: Date.now(), expiresAt: null } },
  }));
  await page.locator(".cm-content").focus();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText('{\n  "balance": 500,\n  "team": "green",\n  "items": [\n    "sword",\n    "shield",\n    "map",\n    "rope"\n  ],\n  "premium": true\n}');
  await page.keyboard.press("ControlOrMeta+s");
  await page.getByRole("dialog").waitFor();
  await shot("conflict");
  await page.getByRole("button", { name: "Use saved" }).click();
  await page.getByRole("button", { name: "Close" }).click();

  await page.getByRole("button", { name: "Filter by field" }).click();
  await page.getByLabel("Field", { exact: true }).fill("balance");
  await page.getByLabel("Condition").selectOption("gte");
  await page.getByLabel("Value", { exact: true }).fill("500");
  await page.waitForTimeout(500);
  await page.evaluate(() => document.activeElement.blur());
  await shot("search");
  await page.setViewportSize({ width: 1280, height: 480 });
  await shot("filter");
  await page.close();
}
await browser.close();

// A recording of changes arriving from a running app.
for (const colorScheme of ["light", "dark"]) {
  const recorder = await chromium.launch({ channel: "chrome" });
  const page = await recorder.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2, colorScheme, storageState });
  await showSamplePath(page);
  await page.goto(new URL(server.link).origin);
  await page.getByRole("button", { name: "chidi" }).click();
  await page.locator(".cm-content").waitFor();
  await page.mouse.move(0, 0);
  await page.waitForTimeout(500);
  const before = await db.get("chidi");
  const frames = [];
  const cast = await page.context().newCDPSession(page);
  cast.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    const path = join(dir, `${colorScheme}-${frames.length}.jpg`);
    writeFileSync(path, Buffer.from(data, "base64"));
    frames.push({ path, at: metadata.timestamp });
    cast.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  });
  await cast.send("Page.startScreencast", { format: "jpeg", quality: 95, maxWidth: 2560, maxHeight: 1440 });
  const changes = [
    () => db.add("farah.balance", 25), () => db.add("bo.balance", -60), () => db.push("chidi.items", "lantern"), () => db.add("leila.balance", 140),
    () => db.set("cleo", { balance: 100, team: "red", items: ["map"], premium: false }), () => db.add("amara.balance", 15), () => db.add("chidi.balance", 75),
    () => db.add("nadia.balance", -200), () => db.add("cleo.balance", 50), () => db.add("eun.balance", 5),
  ];
  for (const change of changes) {
    await page.waitForTimeout(950);
    await change();
  }
  await page.waitForTimeout(1800);
  await cast.send("Page.stopScreencast");
  await recorder.close();
  // A frame is sent only when something changes, so each one lasts until the next.
  const list = join(dir, `${colorScheme}.txt`);
  writeFileSync(list, frames.map(({ path, at }, i) => `file '${path}'\nduration ${Math.max(0.01, (frames[i + 1]?.at ?? at + 1.5) - at).toFixed(3)}`).join("\n") + `\nfile '${frames.at(-1).path}'\n`);
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", list, "-vf", "fps=30,scale=1920:-2:flags=lanczos,format=yuv420p", "-c:v", "libx264", "-preset", "slow", "-crf", "23", "-movflags", "+faststart", join(out, `live-${colorScheme}.mp4`)]);
  await db.delete("cleo");
  await db.set("chidi", before);
}
await server.close();
await db.close();
rmSync(dir, { recursive: true });
