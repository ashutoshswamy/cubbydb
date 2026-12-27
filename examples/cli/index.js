// Keeps notes. Try: npm start add "Buy milk"
import { CubbyDB } from "cubbydb";

const db = new CubbyDB({ path: "./data/cubby.sqlite" });
const notes = db.table("notes");
const [command = "list", text] = process.argv.slice(2);

if (command === "add" && text) {
  const id = String(await db.add("last_id", 1));
  await notes.set(id, { text, at: new Date() });
  console.log(`Added ${id}.`);
} else if (command === "remove" && text) {
  console.log((await notes.delete([text])) ? `Removed ${text}. Bring it back: npm start undo ${text}` : `There is no note ${text}.`);
} else if (command === "undo" && text) {
  console.log((await notes.undo(text)) ? `Brought back ${text}.` : "Nothing to undo.");
} else if (command === "list") {
  const { entries } = await notes.list();
  for (const { key, value } of entries) console.log(`${key}  ${value.text}`);
  if (entries.length === 0) console.log("No notes yet.");
} else {
  console.log("Usage: npm start [list | add <text> | remove <id> | undo <id>]");
}

await db.close();
