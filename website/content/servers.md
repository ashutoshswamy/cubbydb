## Connect

`RemoteDB` has the same methods and stores data in your own database server. Use it when several servers share data, or when the host has no permanent disk.

```sh
# for MySQL, take mysql2 instead of pg
npm install cubbydb pg
```

```js
import { RemoteDB } from "cubbydb";

const db = new RemoteDB({ url: process.env.DATABASE_URL });
await db.add("visits", 1);
```

## MySQL logins

MySQL 8 may refuse to log in with an error that mentions `caching_sha2_password` or `allowPublicKeyRetrieval`. The connection is not encrypted, and `mysql2` will not send your password that way.

Turn on TLS by adding `ssl={}` to the address. This checks the server's certificate, so it must come from a public authority.

```sh
export DATABASE_URL='mysql://user:password@db.example.com/app?ssl={}'
```

If the database runs on the same machine, you can allow the login without TLS instead. Do not do this over a network: someone in between could recover your password.

```sh
export DATABASE_URL='mysql://user:password@127.0.0.1/app?allowPublicKeyRetrieval=true'
```

## What to expect

It needs MySQL 8 or a current Postgres, and creates its tables (all named `cubby_…`) on first use. On serverless hosts, create it outside the handler and pass `connections: 1`.

Two things differ from a file: `transaction` takes an async callback, and `backup` is left to your server's own tools.

```js
await db.transaction(async (tx) => {
  await tx.sub("ann.balance", 50);
  await tx.add("bo.balance", 50);
});
```

Writes take turns across all clients, which keeps `add` and transactions exact but limits speed to a few writes per network round trip. It suits bots and small apps, not heavy traffic.

## Sync

Work on a local file and exchange changes with a server, for example between your laptop and a VPS:

```js
const remote = new RemoteDB({ url: process.env.DATABASE_URL });
await db.sync(remote); // { pushed: 3, pulled: 1 }
setInterval(() => db.sync(remote).catch(console.error), 60_000);
```

Or run `npx cubbydb sync ./data/cubby.sqlite "$DATABASE_URL"`.

If both sides changed the same key, the later change wins, going by each computer's clock. The other value stays in the history of the side where it was replaced. This works on whole keys, so two devices adding to the same counter will not add up. Use `RemoteDB` directly for that.

A device can stay away for as long as you like: what was deleted in the meantime is deleted there too, unless it was changed there.
