## History and undo

```js
await db.delete("ann");
await db.undo("ann"); // back again

// newest first
const versions = await db.history("ann");
await db.restore("ann", versions[0].version);
```

`undo` also gives a deleted key its expiry back. If that time has passed, the key stays gone and `undo` returns `false`.

The last 10 values of every key are kept. Changing only the expiry does not count as a new value. Change that with the `history` option; 0 turns it off. The setting is saved in the database.

Deleted values stay in the history too. If something must really be gone, call `clearHistory(key)` after deleting it. When a key expires, its last value is not kept, but the ones before it are.

In Studio, open an entry and press the clock to see its earlier versions.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="/studio/past-dark.webp">
  <img src="/studio/past-light.webp" alt="An open entry with an earlier version unfolded below it and a button to restore it" width="2560" height="1440" loading="lazy">
</picture>

## Expiring keys

```js
// gone in 10 minutes
await db.set("code_ann", "492817", {
  ttl: 10 * 60 * 1000,
});
// keep it after all
await db.expire("code_ann", null);
```

Times are in milliseconds. Changing part of a value keeps its expiry; replacing the whole value with `set` clears it.
