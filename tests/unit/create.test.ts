import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, symlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { expect, test } from "vitest";
import { tempFile } from "../tmp.js";

test("npm create cubbydb", () => {
  execFileSync("npm run prepack", { cwd: "create", shell: true });
  const dir = dirname(tempFile());
  const create = (...args: string[]) => spawnSync(process.execPath, [resolve("create/index.js"), ...args], { cwd: dir, encoding: "utf8" });
  for (const template of ["bot", "api", "cli"]) {
    expect(create(`My ${template}`, "--template", template).status).toBe(0);
    expect(JSON.parse(readFileSync(join(dir, `My ${template}`, "package.json"), "utf8")).name).toBe(`my-${template}`);
    expect(existsSync(join(dir, `My ${template}`, ".gitignore"))).toBe(true);
  }
  expect(create("My cli", "--template", "cli").stderr).toContain("is not empty");
  expect(create("other", "--template", "nope").stderr).toContain("no template");
  expect(create("other").status).toBe(1);

  const app = join(dir, "My cli");
  mkdirSync(join(app, "node_modules"));
  symlinkSync(resolve("."), join(app, "node_modules/cubbydb"), "junction");
  const run = (...args: string[]) => execFileSync(process.execPath, ["index.js", ...args], { cwd: app, encoding: "utf8" }).trim();
  expect(run("add", "Buy milk")).toBe("Added 1.");
  expect(run()).toBe("1  Buy milk");
  expect(run("remove", "1")).toContain("Removed 1.");
  expect(run("undo", "1")).toBe("Brought back 1.");
});
