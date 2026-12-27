## Turn it on

```js
const db = new CubbyDB({
  path: "./data/secret.sqlite",
  encryptionKey: process.env.CUBBYDB_KEY,
});
```

## What is protected

Values and their history are encrypted with AES-256-GCM. **Keys, table names, sizes and times are not**, so do not put secrets in keys. If you lose the encryption key, the data cannot be recovered. Exports are not encrypted. With sync, each side uses its own key; a server without one stores readable values.

## Encrypt an existing database

To encrypt an existing database, export it and import it into a new one:

```sh
npx cubbydb export old.sqlite data.json
CUBBYDB_KEY="a long passphrase" npx cubbydb import new.sqlite data.json
```
