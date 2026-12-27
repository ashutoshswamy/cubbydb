## When not to use it

CubbyDB is for bots, prototypes and small self-hosted tools. For billing ledgers, heavily relational data, or many writes per second from several servers, use [Postgres](https://www.postgresql.org) directly.

## Several processes

They can share one file on the same machine. One writes at a time and the others wait, for up to 5 seconds. Do not put the file on a network drive.

## Large tables

A field filter and a search in values read through the whole table. Give `list` a `prefix` to keep that short.

## The ExperimentalWarning

Some Node.js versions, including 22, print one because the built-in SQLite module is not marked stable yet. It is harmless.
