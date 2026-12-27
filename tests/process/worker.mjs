import { CubbyDB } from "../../dist/core/index.js";

const [mode, path] = process.argv.slice(2);
const db = new CubbyDB({ path });
if (mode === "add") {
  for (let i = 0; i < 10_000; i++) await db.add("n", 1);
  await db.close();
} else {
  // Both keys always change together, so a half-saved write is visible.
  process.stdout.write("ready");
  for (let i = 1; ; i++) {
    await db.transaction((tx) => {
      tx.set("a", { i, text: "x".repeat(20_000) });
      tx.set("b", { i, text: "x".repeat(20_000) });
    });
  }
}
