## Cache a slow result

`cache` returns the saved value of a key. If there is none, it calls your function and saves the result for that many milliseconds.

```js
const weather = await db.table("cache").cache(
  "london",
  10 * 60 * 1000,
  async () => (await fetch(url)).json(),
);
```

Calls made at the same time wait for one result. If your function fails, nothing is saved.

## Limit how often

`limit` counts one use of a key and tells you whether it is allowed:

```js
const { allowed, resetIn } = await db
  .table("limits")
  .limit(userId, { max: 5, per: 60_000 });

if (!allowed) {
  const seconds = Math.ceil(resetIn / 1000);
  return `Try again in ${seconds} seconds.`;
}
```

The period starts with the first use and then begins again, so 5 uses at its end and 5 at the start of the next can follow each other closely. All processes that share the database share the count. Give limits a table of their own; a key that holds other data is refused.

## Sessions in Express

```js
import session from "express-session";
import { CubbyDB, sessionStore } from "cubbydb";

const db = new CubbyDB();

app.use(session({
  store: sessionStore(session, db.table("sessions")),
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
}));
```

Sessions expire with their cookie, or after a day if it has no end. Signing out removes the session without keeping it in the history.

## Keyv

Libraries that accept a [Keyv](https://keyv.org) store can save to CubbyDB:

```js
import Keyv from "keyv";
import { CubbyDB, keyvStore } from "cubbydb";

const db = new CubbyDB();
const keyv = new Keyv({ store: keyvStore(db.table("cache")) });
```

It works with Keyv 5 and 6. Give it a table of its own, because `keyv.clear()` empties it. If you use namespaces, call `keyvStore` once for each Keyv.
