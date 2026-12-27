<img src="website/public/icon.svg" alt="CubbyDB logo" width="88" height="88">

# CubbyDB

A key-value database for Node.js that lives in one local file, with a browser app for searching and repairing your data.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="website/public/studio/edit-dark.webp">
  <img src="website/public/studio/edit-light.webp" alt="CubbyDB Studio: tables on the left, entries with a column for each field in the middle, and one entry open as JSON on the right">
</picture>

**[Documentation](https://cubbydb.ashutoshswamy.in/docs)** covers setup, servers, encryption and every method and command.

## Install

```sh
npm install cubbydb
```

Needs Node.js 22.16 or newer, or a current Bun or Deno. Nothing to compile.

Or start from a Discord bot, an API or a command line tool:

```sh
npm create cubbydb my-app
```

## Save and read

```js
import { CubbyDB } from "cubbydb";

const db = new CubbyDB({ path: "./data/cubby.sqlite" });

await db.set("ann", { balance: 500, items: ["sword"] });

await db.add("ann.balance", 100);     // change one field
await db.push("ann.items", "shield"); // add to a list
await db.get("ann.balance");          // 600
```

The part before the first dot is the key. The rest is the place inside its value.

## Open Studio

```sh
npx cubbydb studio ./data/cubby.sqlite
```

Leave it open while your app runs. Changes appear by themselves.

### Find an entry

Type to search keys, or tick **Include values** to look inside them too. The funnel filters by field.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="website/public/studio/filter-dark.webp">
  <img src="website/public/studio/filter-light.webp" alt="The list filtered to entries whose balance is at least 500">
</picture>

The same filter in code:

```js
const { entries } = await db.list({ where: { balance: { gte: 500 } } });
```

### Fix a value

Click an entry, edit the JSON, and press <kbd>⌘</kbd> or <kbd>Ctrl</kbd> + <kbd>S</kbd>. Mistakes are marked before you can save them.

If your app changed the entry in the meantime, you see both versions and choose one.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="website/public/studio/conflict-dark.webp">
  <img src="website/public/studio/conflict-light.webp" alt="A dialog with your version and the saved version side by side">
</picture>

### Go back to an earlier version

Press the clock in an open entry, unfold a version and restore it. The last 10 are kept, even after a delete.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="website/public/studio/history-dark.webp">
  <img src="website/public/studio/history-light.webp" width="480" alt="An entry with an earlier version unfolded and a button to restore it">
</picture>

Or in code:

```js
await db.delete("ann");
await db.undo("ann"); // back again
```

## More you can do

```js
// Save several changes together, or none of them
await db.transaction((tx) => {
  tx.sub("ann.balance", 50);
  tx.add("bo.balance", 50);
});

// Let a key disappear after 10 minutes
await db.set("code_ann", "492817", { ttl: 10 * 60 * 1000 });

// Keep separate sets of keys
await db.table("guilds").set("42", { prefix: "!" });

// The 10 richest
await db.list({ sort: "balance", desc: true, limit: 10 });

// Hear about changes, also those made by another process
await db.watch("ann.balance", (balance) => console.log(balance));

// At most 5 per minute
const { allowed } = await db.table("limits").limit("ann", { max: 5, per: 60_000 });
```

```sh
npx cubbydb backup ./data/cubby.sqlite ./backup.sqlite   # copy it, even while in use
npx cubbydb export ./data/cubby.sqlite data.json         # everything as JSON
npx cubbydb import ./data/cubby.sqlite ./json.sqlite     # bring data over from quick.db, Enmap, Keyv, JSON or CSV
```

| To | Read |
| --- | --- |
| Use Postgres or MySQL, or sync a file with one | [Postgres and MySQL](https://cubbydb.ashutoshswamy.in/docs/servers) |
| Cache, limit, or store sessions and Keyv data | [Caching and limits](https://cubbydb.ashutoshswamy.in/docs/caching) |
| Give other people access to Studio | [Accounts](https://cubbydb.ashutoshswamy.in/docs/studio#accounts) |
| Encrypt your data | [Encryption](https://cubbydb.ashutoshswamy.in/docs/encryption) |
| Look up a method, option or command | [Reference](https://cubbydb.ashutoshswamy.in/docs/reference) |

> [!IMPORTANT]
> CubbyDB saves to a file on disk. Hosts that wipe local files on restart or deploy (Vercel, Netlify, AWS Lambda, Heroku, and Render or Railway without a volume) will lose your data. There, use [Postgres or MySQL](https://cubbydb.ashutoshswamy.in/docs/servers) instead.

## Website

[cubbydb.ashutoshswamy.in](https://cubbydb.ashutoshswamy.in) has a small demo where each button shows the call behind it and what it returns.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/images/home-dark.webp">
  <img src=".github/images/home-light.webp" alt="The CubbyDB website: a console with buttons to add coins, give a shield, delete and undo">
</picture>

Every guide has its examples beside the text.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/images/docs-dark.webp">
  <img src=".github/images/docs-light.webp" alt="A page of the documentation, with the list of guides on the left and an example to copy">
</picture>

[MIT](LICENSE). Studio includes the fonts [Funnel](https://github.com/Dicotype/Funnel) and [Geist Mono](https://github.com/vercel/geist-font), under the SIL Open Font License.
