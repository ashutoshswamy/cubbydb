## Paths

The part before the first dot is the key, and the rest is the place inside its value. A number selects a list position, counting from 0.

<dl class="path">
  <div><dt>ann</dt><dd>key</dd></div>
  <div><dt>items</dt><dd>field</dd></div>
  <div><dt>0</dt><dd>list position</dd></div>
</dl>

So `await db.get("ann.items.0")` returns the first of Ann's items. If a key itself contains dots, use an array:

```js
await db.add(["example.com", "visits"], 1);
```

## Change a value

`add` and `sub` change a number, `push` and `pull` a list. For anything else, `update` takes a function of the current value. No other write can come in between.

```js
await db.add("ann.balance", 100);
await db.sub("ann.balance", 30);
await db.update("ann.name", (name = "") => name.trim());
```

## Tables

A table is a separate set of keys. It has the same methods, and is created the first time you save to it. Without one, you use the table called `main`.

```js
const guilds = db.table("guilds");
await guilds.set("42", { prefix: "!" });

await db.tables(); // [{ name: "guilds", count: 1 }]
await guilds.clear(); // empties it
await db.renameTable("guilds", "servers");
await db.dropTable("servers"); // cannot be undone
```

## Lists and filters

`list` returns entries in key order, 100 at a time by default. Pass `cursor` back to get the next page:

```js
let cursor;
do {
  const page = await db.list({ prefix: "user_", cursor });
  for (const { key, value } of page.entries) {
    console.log(key, value);
  }
  cursor = page.cursor;
} while (cursor);
```

Use `where` to keep only the entries whose fields match:

```js
await db.list({
  where: {
    balance: { gte: 100 },
    "team.name": "red",
    items: { contains: "sword" },
  },
});
```

Conditions are `eq`, `ne`, `gt`, `gte`, `lt`, `lte` and `contains`, and all of them must match. `count` takes the same `prefix` and `where`.

## Sort

Name a field to get a leaderboard. If the values are plain numbers, use `sort: true`.

```js
const { entries } = await db.list({
  sort: "balance", desc: true, limit: 10,
});
```

Entries without a number or text in that field are left out. Numbers come before text.

## Indexes

Filters and sorting read through the whole table. That is fast for thousands of entries; beyond that, index the fields you use. Do it when your app starts: an index that exists is left alone.

```js
await db.index("balance");
```

An index speeds up every condition except `ne` and `contains`, and sorting. Encrypted databases cannot have one, because it would store the field unencrypted.

## Watch for changes

`watch` calls you when a value changes, even if another process or Studio changed it.

```js
const stop = await db.watch("ann.balance", (balance) => {
  console.log("Ann now has", balance);
});

// or every change in a table
await db.table("guilds").watch(({ key, value }) => {
  console.log(key, value); // undefined: deleted
});
```

It looks 5 times a second, or once a second on a server, so changes made in quick succession arrive as one. An expired key is reported with the next write. Watching keeps your program running until you call `stop` or `close`.

## Transactions

Use the `tx` argument inside the callback, without `await`. If the callback throws, nothing is saved.

```js
await db.transaction((tx) => {
  tx.sub("ann.balance", 50);
  tx.add("bo.balance", 50);
  tx.table("log").push("payments", {
    from: "ann", to: "bo", amount: 50,
  });
});
```

## TypeScript

Describe your tables, and paths and values are checked as you type:

```ts
interface User {
  balance: number;
  items: string[];
}

const db = new CubbyDB<{ users: User }>();
const users = db.table("users");

await users.get("ann.balance"); // number | undefined
await users.add("ann.items", 1); // error: not a number
await users.get("ann.balanse"); // error: no such field
```

Keys used without `table` belong to the table `main`. These types are not checked when the program runs.
