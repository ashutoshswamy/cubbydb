# Changelog

## 0.1.3 - 2027-01-02

### Added

- `renameTable(from, to)`.
- Studio: after 10 wrong passwords within 15 minutes, an address has to wait. Behind nginx, this needs the `X-Forwarded-For` header; see [Accounts](https://cubbydb.ashutoshswamy.in/docs/studio#accounts).

### Changed

- When a key expires, its earlier values are forgotten with it. Before, `history()` still returned them.
- Notes about deleted and expired keys are removed after a while instead of being kept forever. Sync still passes on deletions that are older than that. Update every device that syncs: 0.1.2 and older keep such keys if they were away for more than 30 days.
- Sorting by an indexed field is now fast for text too, such as dates.

### Fixed

- Waiting for another process's lock no longer blocks the whole program.
- `import()` keeps tables that have no entries.

## 0.1.2 - 2026-12-28

### Added

- Typed tables: `new CubbyDB<{ users: User }>()` checks tables, paths and values.
- `list()` can sort by a field, and `index()` makes filters and sorting fast. Older files are upgraded when opened, and older versions then refuse to open them.
- `watch()` reports changes, also those made by another process.
- `update`, `sub`, `count`, `clear`, `tables`, `dropTable`, `cache` and `limit`.
- `sessionStore()` for express-session and `keyvStore()` for Keyv.
- Import from Enmap, Keyv, other JSON, and CSV.
- `npm create cubbydb`.

## 0.1.1 - 2026-12-27

- Links to the repository and the npm package.

## 0.1.0 - 2026-12-27

- First release.
