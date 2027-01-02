```sh
npx cubbydb studio ./data/cubby.sqlite
```

<!-- live -->

Studio opens in your browser. Fields that most entries share get a column of their own, so you can compare them at a glance. From there you can:

- search keys, or keys and values, and filter by field
- edit any value as JSON, with mistakes marked before you save
- add, rename and delete tables and entries, and set when an entry expires
- bring back an earlier version of an entry
- export, import and download a backup

It works while your app is running. Changes appear by themselves and light up briefly.

Press <kbd>/</kbd> to search, <kbd>↑</kbd> <kbd>↓</kbd> to move through the list, and <kbd>Ctrl</kbd> or <kbd>⌘</kbd> + <kbd>S</kbd> to save.

Instead of a file, you can give a `postgres://` or `mysql://` URL. For an encrypted database, set `CUBBYDB_KEY`. Add `--read-only` to look without being able to change anything.

## When your app changes the same entry

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="/studio/conflict-dark.webp">
  <img src="/studio/conflict-light.webp" alt="Your version and the saved version of an entry, side by side" width="2560" height="1440" loading="lazy">
</picture>

Nothing is overwritten until you choose.

## Studio on a server

Studio only listens on the machine it runs on. To reach one on a server, tunnel to it with the same port on both ends, then open the printed link:

```sh
ssh -L 5111:127.0.0.1:5111 you@server
```

## Accounts

Without accounts, whoever has the one-time link from the terminal can edit. Add an account, and everyone must sign in instead:

```sh
npx cubbydb user add ./data/cubby.sqlite ann
npx cubbydb user add ./data/cubby.sqlite vic --role viewer
```

Viewers can look and export but not change anything. Removing an account or changing its password ends its sessions at once.

To reach Studio at a public address, put a reverse proxy with HTTPS in front of it. Studio itself still only listens on your machine:

```sh
npx cubbydb studio ./data/cubby.sqlite --port 5111 --public-url https://studio.example.com
```

```nginx
studio.example.com {
  reverse_proxy 127.0.0.1:5111
}
```

With nginx, also add `proxy_set_header Host $host;`, `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;` and `proxy_buffering off;`.

After 10 wrong passwords within 15 minutes, an address has to wait. Studio takes the address from the `X-Forwarded-For` header, so your proxy must set it; Caddy does so by itself.
