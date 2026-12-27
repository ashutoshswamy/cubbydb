import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test as base, expect, type Page } from "@playwright/test";
import { hashPassword } from "../../dist/core/crypto.js";
import { CubbyDB, Database } from "../../dist/core/index.js";
import { startStudio } from "../../dist/server/index.js";

interface Fixtures {
  db: CubbyDB;
  readOnly: boolean;
  /** Fills the database before Studio opens. */
  seed: (db: CubbyDB) => Promise<void>;
  studio: Page;
}

const test = base.extend<Fixtures>({
  readOnly: [false, { option: true }],
  seed: async ({}, use) => use((db) => db.set("user_1", { balance: 5 })),
  db: async ({}, use) => {
    const dir = mkdtempSync(join(tmpdir(), "cubby-"));
    const db = new CubbyDB({ path: join(dir, "cubby.sqlite") });
    await use(Object.assign(db, { file: join(dir, "cubby.sqlite") }));
    await db.close();
    rmSync(dir, { recursive: true, maxRetries: 5 });
  },
  studio: async ({ page, db, readOnly, seed }, use) => {
    await seed(db);
    const server = await startStudio({ database: (db as unknown as { file: string }).file, port: 0, readOnly });
    // Catches content security policy violations and stray network requests too.
    const problems: string[] = [];
    page.on("pageerror", (error) => problems.push(error.message));
    page.on("console", (message) => message.type() === "error" && !/409 \(Conflict\)|400 \(Bad Request\)/.test(message.text()) && problems.push(message.text()));
    page.on("request", (request) => new URL(request.url()).hostname === "127.0.0.1" || problems.push(request.url()));
    await page.goto(server.link);
    await expect(page.getByRole("navigation")).toBeVisible();
    await use(page);
    expect(problems).toEqual([]);
    await server.close();
  },
});

const editor = (page: Page) => page.getByRole("textbox", { name: "Value as JSON" });
const row = (page: Page, key: string) => page.getByRole("list", { name: "Entries" }).getByRole("button", { name: key });

async function type(page: Page, text: string) {
  await editor(page).focus();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText(text);
}

test("find and fix a wrong value using only the keyboard", async ({ studio, db }) => {
  await db.set("user_2", { balance: -999 });
  await studio.keyboard.press("/");
  await studio.keyboard.type("user_2");
  await expect(row(studio, "user_1")).toHaveCount(0);
  expect(await studio.evaluate(() => [...document.fonts].some((font) => font.family.includes("Funnel Sans") && font.status === "loaded"))).toBe(true);
  await row(studio, "user_2").focus();
  await studio.keyboard.press("Enter");
  await expect(editor(studio)).toContainText('"balance": -999');
  await type(studio, '{"balance": 100}');
  await studio.keyboard.press("ControlOrMeta+s");
  await expect(studio.getByText('Saved "user_2".')).toBeVisible();
  expect(await db.get("user_2")).toEqual({ balance: 100 });
  await expect(row(studio, "user_2")).toContainText("balance: 100");
});

test("invalid JSON and rounded numbers cannot be saved", async ({ studio, db }) => {
  await row(studio, "user_1").click();
  const save = studio.getByRole("button", { name: "Save", exact: true });
  await expect(save).toBeDisabled();
  await type(studio, '{"balance": ');
  await expect(save).toBeDisabled();
  await expect(studio.locator(".cm-lint-marker-error")).toBeVisible();
  await studio.keyboard.press("ControlOrMeta+s");
  await type(studio, '{"id": 123456789012345678}');
  await expect(save).toBeDisabled();
  await expect(studio.locator(".footer")).toContainText("Put it in quotes");
  await type(studio, '{"id": "123456789012345678"}');
  await expect(save).toBeEnabled();
  expect(await db.get("user_1")).toEqual({ balance: 5 });
});

test("a conflict shows both versions and keeps the chosen one", async ({ studio, db }) => {
  await row(studio, "user_1").click();
  await type(studio, '{"balance": 1}');
  await db.set("user_1", { balance: 2 });
  const save = studio.getByRole("button", { name: "Save", exact: true });
  const dialog = studio.getByRole("dialog");
  await save.click();
  await expect(dialog).toContainText('{"balance": 1}');
  await expect(dialog).toContainText('"balance": 2');
  await dialog.getByRole("button", { name: "Use saved version" }).click();
  await expect(editor(studio)).toContainText('"balance": 2');

  await type(studio, '{"balance": 3}');
  await db.delete("user_1");
  await save.click();
  await expect(dialog).toContainText("Deleted");
  await dialog.getByRole("button", { name: "Keep my version" }).click();
  await expect(studio.getByText('Saved "user_1".')).toBeVisible();
  expect(await db.get("user_1")).toEqual({ balance: 3 });
});

test("add and delete an entry, with a hint for keys with dots", async ({ studio, db }) => {
  await studio.getByRole("button", { name: "Add entry" }).click();
  await studio.getByLabel("Key", { exact: true }).fill("example.com");
  await expect(studio.getByText('db.get(["example.com"])')).toBeVisible();
  await type(studio, "[1, 2]");
  await studio.getByRole("button", { name: "Save", exact: true }).click();
  await expect(row(studio, "example.com")).toContainText("[1,2]");
  expect(await db.get(["example.com"])).toEqual([1, 2]);

  await studio.getByRole("button", { name: "Delete entry" }).click();
  await studio.getByRole("dialog").getByRole("button", { name: "Delete entry" }).click();
  await expect(row(studio, "example.com")).toHaveCount(0);
  expect(await db.has(["example.com"])).toBe(false);
});

test("leaving unsaved changes asks first", async ({ studio, db }) => {
  await db.set("user_2", 2);
  await studio.getByRole("button", { name: "Refresh" }).click();
  await row(studio, "user_1").click();
  await type(studio, "1");
  await row(studio, "user_2").click();
  await studio.keyboard.press("Escape");
  await expect(studio.getByRole("dialog")).toHaveCount(0);
  await expect(editor(studio)).toHaveText("1");
  await row(studio, "user_2").click();
  await studio.getByRole("button", { name: "Discard changes" }).click();
  await expect(editor(studio)).toHaveText("2");
  expect(await db.get("user_1")).toEqual({ balance: 5 });
});

test("a live update does not ask for a table that was just renamed or deleted", async ({ studio, db }) => {
  const dialog = studio.getByRole("dialog");
  const tables = studio.getByRole("navigation");
  await db.table("guilds").set("x", 1);
  await tables.getByRole("button", { name: "guilds" }).click();
  await expect(row(studio, "x")).toBeVisible();
  // The live update overtakes the answer to the change that caused it.
  await studio.route("**/api/tables/guilds", async (route) => {
    const response = await route.fetch();
    await new Promise((resolve) => setTimeout(resolve, 1200));
    await route.fulfill({ response });
  });
  await studio.getByRole("button", { name: "Table actions" }).click();
  await studio.getByRole("button", { name: "Rename table" }).click();
  await dialog.getByRole("textbox").fill("servers");
  await studio.keyboard.press("Enter");
  await expect(tables.getByRole("button", { name: "servers" })).toHaveAttribute("aria-current", "true");
  await expect(row(studio, "x")).toBeVisible();

  // Another program drops the open table.
  const { engine, write } = Database.backendOf(db);
  await write(engine.dropTable("servers"));
  await expect(row(studio, "user_1")).toBeVisible();
  await expect(studio.getByText("does not exist")).toHaveCount(0);
});

test("create, rename and delete a table", async ({ studio, db }) => {
  const dialog = studio.getByRole("dialog");
  const tables = studio.getByRole("navigation");
  await studio.getByRole("button", { name: "New table" }).click();
  await dialog.getByRole("textbox").fill("main");
  await dialog.getByRole("button", { name: "Create table" }).click();
  await expect(dialog.getByRole("alert")).toContainText("already exists");
  await dialog.getByRole("textbox").fill("guilds");
  await dialog.getByRole("button", { name: "Create table" }).click();
  await expect(tables.getByRole("button", { name: "guilds" })).toHaveAttribute("aria-current", "true");

  await studio.getByRole("button", { name: "Table actions" }).click();
  await studio.getByRole("button", { name: "Rename table" }).click();
  await dialog.getByRole("textbox").fill("servers");
  await studio.keyboard.press("Enter");
  await expect(tables.getByRole("button", { name: "servers" })).toBeVisible();

  await db.table("servers").set("x", 1);
  await studio.getByRole("button", { name: "Table actions" }).focus();
  await studio.keyboard.press("Enter");
  await studio.keyboard.press("Tab");
  await studio.keyboard.press("Tab");
  await studio.keyboard.press("Enter");
  const confirm = dialog.getByRole("button", { name: "Delete table" });
  await dialog.getByRole("textbox").fill("server");
  await expect(confirm).toBeDisabled();
  await dialog.getByRole("textbox").fill("servers");
  await confirm.click();
  await expect(tables.getByRole("button", { name: "servers" })).toHaveCount(0);
  expect(await db.table("servers").has("x")).toBe(false);
  await expect(row(studio, "user_1")).toBeVisible();
});

test("changes from the app appear by themselves, but never over an edit", async ({ studio, db }) => {
  await row(studio, "user_1").click();
  await db.set("user_1", { balance: 6 });
  await db.set("user_9", "new");
  await expect(row(studio, "user_9")).toBeVisible();
  await expect(editor(studio)).toContainText('"balance": 6');
  await type(studio, '{"balance": 7}');
  await db.set("user_1", { balance: 8 });
  await expect(row(studio, "user_1")).toContainText("balance: 8");
  await expect(editor(studio)).toHaveText('{"balance": 7}');
});

test("lights up exactly what changed", async ({ studio, db }) => {
  await db.set("user_1", { balance: 5, team: "red" });
  await expect(row(studio, "user_1")).toContainText('team: "red"');
  await row(studio, "user_1").click();
  await expect(editor(studio)).toContainText('"team": "red"');
  await db.set("user_1", { balance: 6, team: "red" });
  await expect(row(studio, "user_1").locator(".lit")).toHaveText("6");
  await expect(studio.locator(".cm-line.lit")).toHaveText('  "balance": 6,');
  await expect(studio.locator(".sparks i")).toHaveCount(1);

  await db.set("user_2", { balance: 1, team: "blue" });
  await expect(row(studio, "user_2")).toBeVisible();
  await expect(studio.locator(".added")).toHaveCount(1);
});

test("restore an earlier version, and undo a deletion", async ({ studio, db }) => {
  await db.set("user_1", { balance: 0 });
  await row(studio, "user_1").click();
  await studio.getByRole("button", { name: "History" }).click();
  await studio.getByRole("region", { name: "History" }).getByText('{"balance":5}').click();
  await studio.getByRole("button", { name: "Restore this version" }).click();
  await expect(editor(studio)).toContainText('"balance": 5');
  expect(await db.get("user_1")).toEqual({ balance: 5 });

  await studio.getByRole("button", { name: "Delete entry" }).click();
  await studio.getByRole("dialog").getByRole("button", { name: "Delete entry" }).click();
  await expect(row(studio, "user_1")).toHaveCount(0);
  await studio.getByRole("button", { name: "Undo" }).click();
  await expect(row(studio, "user_1")).toBeVisible();
  expect(await db.get("user_1")).toEqual({ balance: 5 });
});

test("filter by field", async ({ studio, db }) => {
  await db.set("user_2", { balance: 50 });
  await studio.getByRole("button", { name: "Filter by field" }).click();
  await studio.getByLabel("Field", { exact: true }).fill("balance");
  await studio.getByLabel("Condition").selectOption("gt");
  await studio.getByLabel("Value", { exact: true }).fill("10");
  await expect(row(studio, "user_1")).toHaveCount(0);
  await expect(row(studio, "user_2")).toBeVisible();
  await studio.getByLabel("Value", { exact: true }).fill("99");
  await expect(studio.getByText("Nothing matches this filter")).toBeVisible();
  await studio.getByRole("button", { name: "Filter by field" }).click();
  await expect(row(studio, "user_1")).toBeVisible();
});

test("set and clear an expiry", async ({ studio, db }) => {
  await row(studio, "user_1").click();
  await studio.getByRole("button", { name: "Set expiry" }).click();
  await studio.getByLabel("Expires").fill("2099-01-01T00:00:00");
  await studio.getByRole("button", { name: "Save", exact: true }).click();
  await expect(studio.getByText('Saved "user_1".')).toBeVisible();
  expect(await db.ttl("user_1")).toBeGreaterThan(1e12);
  await studio.getByRole("button", { name: "Never expire" }).click();
  await studio.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => db.ttl("user_1")).toBeNull();
});

test("export, back up, and import with a preview", async ({ studio, db }) => {
  const choose = async (item: string) => {
    await studio.getByRole("button", { name: "Database actions" }).click();
    await studio.getByRole("button", { name: item }).click();
  };
  const [backup] = await Promise.all([studio.waitForEvent("download"), choose("Download backup")]);
  expect(readFileSync(await backup.path()).subarray(0, 15).toString()).toBe("SQLite format 3");
  const [file] = await Promise.all([studio.waitForEvent("download"), choose("Export as JSON")]);
  const data = JSON.parse(readFileSync(await file.path(), "utf8"));
  expect(data.tables[0].entries).toEqual([{ key: "user_1", value: { balance: 5 } }]);

  data.tables[0].entries.push({ key: "user_1", value: 1 }, { key: "user_2", value: 2 });
  const pick = async (text: string) => {
    const [chooser] = await Promise.all([studio.waitForEvent("filechooser"), choose("Import JSON")]);
    await chooser.setFiles({ name: "data.json", mimeType: "application/json", buffer: Buffer.from(text) });
  };
  const dialog = studio.getByRole("dialog");
  await pick("{nope");
  await expect(dialog.getByRole("alert")).toContainText("Invalid JSON");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await pick(JSON.stringify(data));
  await expect(dialog.getByRole("button", { name: "Import 2 entries" })).toBeEnabled();
  await dialog.getByLabel("Keep the current value").check();
  await dialog.getByRole("button", { name: "Import 1 entry" }).click();
  await expect(row(studio, "user_2")).toBeVisible();
  expect(await db.get("user_1")).toEqual({ balance: 5 });
});

test("sign in and out with an account", async ({ page, db }) => {
  const backend = Database.backendOf(db);
  await backend.write(backend.engine.saveUser({ name: "vic", role: "viewer", password: await hashPassword("password-vic") }));
  await db.set("a", 1);
  const server = await startStudio({ database: (db as unknown as { file: string }).file, port: 0 });
  await page.goto(server.link);
  await page.getByLabel("Name").fill("vic");
  await page.getByLabel("Password", { exact: true }).fill("wrong");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert")).toContainText("wrong");
  const password = page.getByLabel("Password", { exact: true });
  await password.fill("password-vic");
  await page.getByRole("button", { name: "Show password" }).click();
  await expect(password).toHaveAttribute("type", "text");
  await expect(password).toHaveValue("password-vic");
  await page.getByRole("button", { name: "Hide password" }).click();
  await expect(password).toHaveAttribute("type", "password");
  await password.focus();
  await page.keyboard.press("Enter");
  await expect(row(page, "a")).toBeVisible();
  await expect(page.getByRole("button", { name: "Add entry" })).toHaveCount(0);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await server.close();
});

test.describe("stored HTML", () => {
  const evil = "<script>window.hacked=1</script><img src=x onerror=window.hacked=1>";
  test.use({ seed: async ({}, use) => use(async (db) => { await db.set([evil], evil); await db.table(evil).set("a", evil); }) });

  test("shows as plain text everywhere", async ({ studio }) => {
    await row(studio, evil).click();
    await expect(editor(studio)).toContainText("<script>window.hacked=1</script>");
    await studio.getByRole("navigation").getByRole("button", { name: evil }).click();
    await expect(row(studio, "a")).toContainText(evil);
    expect(await studio.evaluate(() => "hacked" in window)).toBe(false);
  });
});

test.describe("many entries", () => {
  test.use({
    seed: async ({}, use) => use(async (db) => {
      await db.transaction((tx) => { for (let i = 100; i < 350; i++) tx.set(`k${i}`, i); });
    }),
  });

  test("load 100 at a time", async ({ studio }) => {
    const rows = studio.locator(".row");
    const more = studio.getByRole("button", { name: "Load more" });
    await expect(rows).toHaveCount(100);
    await more.click();
    await expect(rows).toHaveCount(200);
    await more.click();
    await expect(rows).toHaveCount(250);
    await expect(more).toHaveCount(0);
    await rows.first().focus();
    await studio.keyboard.press("ArrowDown");
    await expect(rows.nth(1)).toBeFocused();
  });
});

test.describe("fields as columns", () => {
  test.use({
    seed: async ({}, use) => use(async (db) => {
      await db.set("ann", { balance: 100, code: "100", team: { name: "red" }, items: ["a", "b"] });
      await db.set("bob", { bio: 'x", {'.repeat(500), balance: 7 });
      await db.set("cat", { balance: 3, code: "7", bio: 'y", {'.repeat(500) });
      await db.set("motd", "Welcome");
    }),
  });

  test("shows each field, and survives long, missing and mixed values", async ({ studio }) => {
    await expect(row(studio, "ann")).toContainText('balance: 100code: "100"team: 1 fielditems: 2 items');
    await expect(row(studio, "bob")).toContainText('{"bio":"x');
    await expect(row(studio, "cat")).toContainText('balance: 3code: "7"');
    await expect(row(studio, "motd")).toContainText('"Welcome"');
  });
});

test.describe("empty database", () => {
  test.use({ seed: async ({}, use) => use(async () => {}) });

  test("shows a copyable sample and remembers the theme", async ({ studio }) => {
    await studio.getByRole("button", { name: "Copy code" }).click();
    await expect(studio.getByText("Code copied.")).toBeVisible();
    expect(await studio.evaluate(() => navigator.clipboard.readText())).toContain('db.set("user_123"');
    await studio.getByRole("button", { name: "Dark theme" }).click();
    await studio.reload();
    await expect(studio.locator("html")).toHaveAttribute("data-theme", "dark");
  });
});

test.describe("read-only", () => {
  test.use({ readOnly: true });

  test("offers no way to change anything", async ({ studio }) => {
    await row(studio, "user_1").click();
    await expect(editor(studio)).toContainText('"balance": 5');
    await expect(studio.getByText("Read-only")).toBeVisible();
    for (const name of ["Save", "Add entry", "Delete entry", "New table", "Table actions", "Download backup", "Import JSON"]) {
      await expect(studio.getByRole("button", { name, exact: true })).toHaveCount(0);
    }
  });
});
