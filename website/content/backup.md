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

## Moving from quick.db

Stop your bot, then import its file. The original is not changed. quick.db's default table becomes `main`.

```sh
npx cubbydb import ./data/cubby.sqlite ./json.sqlite
```
