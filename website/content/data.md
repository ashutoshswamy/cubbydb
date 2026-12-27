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

## Tables

A table is a separate set of keys. It has the same methods, and is created the first time you save to it. Without one, you use the table called `main`.

```js
const guilds = db.table("guilds");
await guilds.set("42", { prefix: "!" });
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

Conditions are `eq`, `ne`, `gt`, `gte`, `lt`, `lte` and `contains`, and all of them must match. A filter reads through the table, so on large tables combine it with `prefix`.

## Transactions

Use the `tx` argument inside the callback, without `await`. If the callback throws, nothing is saved.

```js
await db.transaction((tx) => {
  tx.add("ann.balance", -50);
  tx.add("bo.balance", 50);
  tx.table("log").push("payments", {
    from: "ann", to: "bo", amount: 50,
  });
});
```
