// Retakes the images that show when someone shares a link to the website, and the pictures of it in the README. Needs cwebp.
// Run `npm run build` in website/ and serve website/out first, then: node scripts/share.mjs http://localhost:3000
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "@playwright/test";

const site = new URL("../website/", import.meta.url).pathname;
const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, colorScheme: "light", reducedMotion: "reduce" });
const css = `
  ::-webkit-scrollbar, .top nav, .top .side, .rail, .prose, .actions, nextjs-portal { display: none !important; }
  .top { width: 1136px !important; height: 72px !important; margin-top: 28px !important; border-radius: 36px !important; } .brand { font-size: 26px !important; } .brand img { width: 34px; height: 34px; }
  .hero { padding-top: 40px !important; } .hero h1 { font-size: 76px !important; } .pitch { font-size: 24px !important; margin-bottom: 0 !important; }
  .docs { display: block !important; width: 1136px !important; border: 0 !important; } .docs main { border: 0 !important; container-type: normal !important; }
  .cover { min-height: 470px; padding: 0 24px !important; border: 0 !important; } .cover h1 { align-self: end; font-size: 84px !important; } .cover p { align-self: start; font-size: 30px !important; } .cover .cells { width: 300px !important; padding: 44px !important; border-radius: 60px !important; }`;
const shoot = async (path, file) => {
  await page.goto(new URL(path, process.argv[2]).href);
  await page.addStyleTag({ content: css });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(site, file) });
};

await shoot("/", "app/opengraph-image.png");
mkdirSync(join(site, "public/share"), { recursive: true });
await page.goto(new URL("/docs", process.argv[2]).href);
for (const path of await page.locator('.pages a[href^="/docs"]').evaluateAll((links) => links.map((link) => link.pathname)))
  await shoot(path, `public/share/${path.split("/")[2] ?? "start"}.png`);

const images = new URL("../.github/images/", import.meta.url).pathname;
mkdirSync(images, { recursive: true });
for (const colorScheme of ["light", "dark"]) {
  const visitor = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, colorScheme, reducedMotion: "reduce" });
  for (const [name, path] of [["home", "/"], ["docs", "/docs/data"]]) {
    await visitor.goto(new URL(path, process.argv[2]).href, { waitUntil: "networkidle" });
    const file = join(images, `${name}-${colorScheme}`);
    await visitor.screenshot({ path: `${file}.png` });
    execFileSync("cwebp", ["-quiet", "-q", "88", `${file}.png`, "-o", `${file}.webp`]);
    rmSync(`${file}.png`);
  }
}
await browser.close();
