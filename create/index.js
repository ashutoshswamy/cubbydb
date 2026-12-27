#!/usr/bin/env node
// npm create cubbydb [folder] [-- --template bot|api|cli]
// The templates are the projects in ../examples, copied here by `npm pack`.
import { cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const TEMPLATES = { bot: "A Discord bot with coins", api: "An Express API that counts page views", cli: "A command line tool that keeps notes" };
const USAGE = `Usage: npm create cubbydb [folder] -- [--template ${Object.keys(TEMPLATES).join("|")}]`;

function fail(message) {
  console.error(message);
  process.exit(1);
}

function readArgs() {
  try {
    return parseArgs({ allowPositionals: true, options: { template: { type: "string", short: "t" }, help: { type: "boolean", short: "h" } } });
  } catch (error) {
    fail(`${error.message}\n${USAGE}`);
  }
}

const { values, positionals } = readArgs();
if (values.help) {
  console.log(USAGE);
  process.exit(0);
}
if (positionals.length > 1) fail(USAGE);
let [folder] = positionals;
let { template } = values;

if (!folder || !template) {
  if (!process.stdin.isTTY) fail(USAGE);
  const input = createInterface({ input: process.stdin, output: process.stdout });
  folder ||= (await input.question("Folder (my-app): ")).trim() || "my-app";
  if (!template) {
    for (const [name, about] of Object.entries(TEMPLATES)) console.log(`  ${name}  ${about}`);
    template = (await input.question("Template (bot): ")).trim() || "bot";
  }
  input.close();
}

if (!Object.hasOwn(TEMPLATES, template)) fail(`There is no template "${template}". Choose ${Object.keys(TEMPLATES).join(", ")}.`);
const target = resolve(folder);
if (existsSync(target) && readdirSync(target).length > 0) fail(`${target} is not empty. Choose another folder.`);

cpSync(join(fileURLToPath(new URL("templates", import.meta.url)), template), target, { recursive: true });
const file = join(target, "package.json");
const name = basename(target).toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[._-]+/, "") || "my-app";
writeFileSync(file, `${JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), name }, null, 2)}\n`);
// Here, because npm leaves .gitignore files out of packages.
writeFileSync(join(target, ".gitignore"), "node_modules/\n*.sqlite\n*.sqlite-wal\n*.sqlite-shm\n");

const start = { bot: "DISCORD_TOKEN=... npm start", api: "npm start", cli: 'npm start add "Buy milk"' }[template];
console.log(`Created ${target}\n\n  cd ${folder.includes(" ") ? `"${folder}"` : folder}\n  npm install\n  ${start}\n\nThen look at your data: npx cubbydb studio ./data/cubby.sqlite`);
