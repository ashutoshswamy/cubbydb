/** Shown on the home page. `result` is what the last line returns. */
export const SAMPLES = [
  {
    method: "db.add",
    name: "Change one field",
    text: "Write to a place inside a value. Everything around it stays as it was.",
    code: `await db.set("ann", { balance: 500, items: ["sword"] });

await db.add("ann.balance", 100);
await db.push("ann.items", "shield");

await db.get("ann");`,
    result: `{ balance: 600, items: ["sword", "shield"] }`,
  },
  {
    method: "db.list",
    name: "Find entries",
    text: "Filter by what is inside, not only by key.",
    code: `const rich = await db.list({
  where: { balance: { gte: 500 }, items: { contains: "sword" } },
});

rich.entries.map((entry) => entry.key);`,
    result: `["ann"]`,
  },
  {
    method: "db.undo",
    name: "Undo a mistake",
    text: "The last 10 values of every key are kept, even after a delete.",
    code: `await db.delete("ann");
await db.undo("ann");

await db.get("ann.balance");`,
    result: `600`,
  },
  {
    method: "db.transaction",
    name: "Move money safely",
    text: "Both changes are saved, or neither is.",
    code: `await db.transaction((tx) => {
  tx.add("ann.balance", -50);
  tx.add("bo.balance", 50);
});

await db.get("bo.balance");`,
    result: `50`,
  },
  {
    method: "ttl",
    name: "Let a key expire",
    text: "Good for login codes and cooldowns.",
    code: `await db.set("code", "4928", { ttl: 60_000 });

// one minute later
await db.get("code");`,
    result: `undefined`,
  },
] as const;
