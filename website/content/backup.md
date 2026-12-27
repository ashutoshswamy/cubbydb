## Copy a database

```sh
npx cubbydb backup ./data/cubby.sqlite ./backup.sqlite
```

This is safe while your app is running. Do not copy the file yourself then: recent writes may still be in the `-wal` file beside it.

## Export and import JSON

```sh
npx cubbydb export ./data/cubby.sqlite data.json
# only counts what would change
npx cubbydb import ./data/cubby.sqlite data.json --dry-run
npx cubbydb import ./data/cubby.sqlite data.json
```

Imported values replace the ones you have. Add `--skip-existing` to keep yours. Exports are never encrypted.

## Moving from another library

Stop your app, then import its file. The original is not changed.

```sh
npx cubbydb import ./data/cubby.sqlite ./json.sqlite
```

| From | File | What you get |
| --- | --- | --- |
| quick.db | `json.sqlite` | The same tables; its default one becomes `main` |
| Enmap | `enmap.sqlite` | A table for each enmap |
| Keyv | Its SQLite file | A table for each namespace; without one, `main`. Expiry times are kept |
| lowdb, other JSON | `db.json` | A key for each name at the top, so `db.data.users` is `db.get("users")` |

Dates arrive as text. Some versions 5 of Enmap saved JavaScript instead of JSON; open those with Enmap 6 or export them first.

## CSV and lists

Each row of a CSV file, or object in a JSON list, becomes an entry. Its `id` is the key; choose another field with `--key`:

```sh
npx cubbydb import ./data/cubby.sqlite players.csv --table players --key email
```

A column holds numbers only if every cell is one that JavaScript can keep exactly, so Discord IDs and `007` stay text. Empty cells are left out.

In code, `readImport` reads the same files:

```js
import { CubbyDB, readImport } from "cubbydb";

const db = new CubbyDB();
await db.import(readImport("players.csv", { key: "email" }));
```
