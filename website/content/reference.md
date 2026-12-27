## Methods

| Method | What it does |
| --- | --- |
| `get(path)` | Returns the value, or `undefined` if it is missing |
| `set(path, value)` | Creates or replaces; creates missing parent objects |
| `delete(path)` | Removes a key or one field; returns whether it existed |
| `has(path)` | True even when the stored value is `null` |
| `add(path, number)` | Adds, starting from 0; returns the new total |
| `push(path, value)` | Appends, starting from an empty list; returns the new list |
| `pull(path, value)` | Removes every equal list item; returns the new list |
| `list({ prefix, limit, cursor, where })` | Returns `{ entries, cursor }` in key order, 100 at a time by default |
| `expire(key, ms)`, `ttl(key)` | Makes a key disappear later, or tells how long it has left |
| `history(key)` | Earlier values, newest first |
| `undo(key)`, `restore(key, version)` | Brings an earlier value back, even after `delete` |
| `clearHistory(key)` | Forgets the earlier values |
| `table(name)` | The same methods on a separate table |
| `transaction(fn)` | Saves every change, or none |
| `export()`, `import(data)` | Everything as plain data, and back |
| `backup(path)` | Copies the file, even while it is in use |
| `sync(remote)` | Exchanges changes with a Postgres or MySQL database |
| `close()` | Releases the file or connections |

All of them return promises except `table()`. In TypeScript, name the type you expect: `await db.get<number>("ann.balance")`.

## Options

`new CubbyDB(options)` and `new RemoteDB(options)`:

| Option | Meaning | For | Default |
| --- | --- | --- | --- |
| `path` | Where the file lives; missing folders are created | `CubbyDB` | `./cubby.sqlite` |
| `url` | A `postgres://` or `mysql://` address | `RemoteDB` | required |
| `connections` | Most connections kept open | `RemoteDB` | 5 |
| `history` | Earlier values kept for each key; 0 turns it off | both | 10 |
| `maxValueBytes` | Largest value allowed, as JSON | both | 5 MB |
| `encryptionKey` | Encrypts values; at least 12 characters | both | none |

## Command line

`<db>` is a CubbyDB file, or a `postgres://` or `mysql://` URL.

| Command | What it does |
| --- | --- |
| `cubbydb studio [db]` | Opens Studio; without a name, it opens `./cubby.sqlite` |
| `cubbydb backup <file> <new file>` | Copies a database, even while it is in use |
| `cubbydb export <db> [file]` | Writes everything as JSON to a file, or to the screen |
| `cubbydb import <db> <file>` | Adds data from a JSON export or a quick.db file |
| `cubbydb sync <file> <url>` | Exchanges changes between a local file and a server |
| `cubbydb user add <db> <name>` | Adds a Studio account, or changes its password or role |
| `cubbydb user remove <db> <name>` | Removes a Studio account |
| `cubbydb user list <db>` | Lists Studio accounts |

| Flag | Effect | For |
| --- | --- | --- |
| `--read-only` | Look, but do not allow changes | `studio` |
| `--port <number>` | Choose the port (default 5111, or any free one) | `studio` |
| `--no-open` | Print the link without opening a browser | `studio` |
| `--public-url <url>` | Allow use through a reverse proxy; needs an [account](/docs/studio#accounts) | `studio` |
| `--skip-existing` | Keep the current value of keys that already exist | `import` |
| `--dry-run` | Only count what would change | `import` |
| `--role <role>` | `viewer` or `editor` (default) | `user add` |

| Environment variable | Meaning |
| --- | --- |
| `CUBBYDB_KEY` | Encryption key of the database |
| `CUBBYDB_REMOTE_KEY` | Encryption key of the server, for `sync` |
| `CUBBYDB_PASSWORD` | Password for `user add`, instead of being asked |

## Values

Anything that is valid JSON, up to 5 MB each (change it with `maxValueBytes`). `Date` objects come back as ISO strings. `undefined`, functions, `BigInt`, `NaN`, class instances and circular objects throw an error instead of being silently changed.

Store Discord IDs and other long numbers as strings, because JavaScript rounds numbers above 9,007,199,254,740,991.

## Errors

Every error is a `CubbyError` with a `code`:

| Code | Meaning |
| --- | --- |
| `INVALID_PATH` | The path, key or table name is not allowed |
| `INVALID_VALUE` | The value is not valid JSON |
| `TYPE_MISMATCH` | The stored value is the wrong type, or a transaction was misused |
| `VALUE_TOO_LARGE` | The value is over the size limit |
| `DATABASE_BUSY` | Another process held the file for 5 seconds |
| `NEWER_SCHEMA` | A newer CubbyDB wrote the file |
| `CLOSED` | The database or transaction has finished |
| `DATABASE_ERROR` | The database failed: full disk, damaged file, no connection, or not a CubbyDB file |
| `WRONG_KEY` | The encryption key is missing, wrong, or given for a database that is not encrypted |
| `UNSUPPORTED_NODE` | Node.js is too old |
