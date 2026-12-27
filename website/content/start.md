## Install

You need Node.js 22.16 or newer, or a current version of Bun or Deno. Nothing is compiled, so there are no build tools to set up.

```sh
npm install cubbydb
```

## Save something

Save this as `app.mjs` and run `node app.mjs`:

```js app.mjs
// or: const { CubbyDB } = require("cubbydb")
import { CubbyDB } from "cubbydb";

const db = new CubbyDB({ path: "./data/cubby.sqlite" });

await db.set("ann", { balance: 500, items: ["sword"] });
await db.add("ann.balance", 100);
await db.push("ann.items", "shield");

console.log(await db.get("ann"));
// { balance: 600, items: [ 'sword', 'shield' ] }

await db.close();
```

## Look at it

```sh
npx cubbydb studio ./data/cubby.sqlite
```

[Studio](/docs/studio) opens in your browser with the entry you just saved. Leave it open while your app runs and changes appear by themselves.

## Before you deploy

> **CubbyDB saves to a file on disk.** Hosts that wipe local files on restart or deploy (Vercel, Netlify, AWS Lambda, Heroku, and Render or Railway without a volume) will lose your data. There, use [Postgres or MySQL](/docs/servers) instead of a file.

Keep your data out of Git by adding this to `.gitignore`:

```gitignore
*.sqlite
*.sqlite-wal
*.sqlite-shm
```
