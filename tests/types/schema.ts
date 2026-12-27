// Checked by `npm run typecheck`, never run: a missing error fails as an unused directive.
import { CubbyDB, RemoteDB } from "../../src/core/index.js";

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const is = <Expected>() => <Actual>(_value: Actual, _same: Equal<Actual, Expected>) => {};

interface User {
  balance: number;
  name?: string;
  items: string[];
  team: { name: string; ranks: { at: number }[] };
  counts: Record<string, number>;
  extra: unknown;
}

export async function typed(db: CubbyDB<{ users: User; scores: number }>, id: string) {
  const users = db.table("users");
  is<User | undefined>()(await users.get("ann"), true);
  is<User | undefined>()(await users.get(id), true);
  is<number | undefined>()(await users.get("ann.balance"), true);
  is<number | undefined>()(await users.get(`${id}.balance`), true);
  is<string | undefined>()(await users.get("ann.name"), true);
  is<string | undefined>()(await users.get("ann.items.0"), true);
  is<number | undefined>()(await users.get("ann.team.ranks.0.at"), true);
  is<number | undefined>()(await users.get("ann.counts.kills"), true);
  is<unknown>()(await users.get("ann.extra.anything"), true);
  is<string | undefined>()(await users.get<string>(["example.com", "name"]), true);
  is<User>()((await users.list({ sort: "balance", desc: true })).entries[0]!.value, true);
  is<User>()((await users.history("ann"))[0]!.value, true);
  await users.set("ann.name", "Ann");
  await users.add("ann.balance", 5);
  await users.sub("ann.balance", 5);
  await users.add(`${id}.counts.kills`, 1);
  is<string[]>()(await users.push("ann.items", "sword"), true);
  is<number>()(await users.update("ann.balance", (n = 0) => n * 2), true);
  await db.table("scores").add(id, 1);
  await users.watch("ann.balance", (value) => is<number | undefined>()(value, true));
  await users.watch(({ value }) => is<User | undefined>()(value, true));
  await db.transaction((tx) => {
    is<number | undefined>()(tx.table("users").get("ann.balance"), true);
    // @ts-expect-error wrong type
    tx.table("users").set("ann.balance", "many");
  });
  // The main table was not described, so it takes anything.
  await db.set("anything", 1);

  // @ts-expect-error no such table
  db.table("user");
  // @ts-expect-error no such field
  await users.get("ann.balanse");
  // @ts-expect-error no such field, further in
  await users.get("ann.team.nam");
  // @ts-expect-error wrong type
  await users.set("ann.balance", "many");
  // @ts-expect-error not the whole user
  await users.set("ann", { balance: 1 });
  // @ts-expect-error not a number
  await users.add("ann.name", 1);
  // @ts-expect-error not a list
  await users.push("ann.balance", 1);
  // @ts-expect-error wrong item
  await users.push("ann.items", 1);
}

export async function untyped(db: CubbyDB, id: string) {
  is<unknown>()(await db.get("a.b"), true);
  is<number | undefined>()(await db.get<number>("a.b"), true);
  is<string | undefined>()(await db.get<string>(id), true);
  is<string[]>()(await db.push("a.list", "x"), true);
  is<{ n: number }>()((await db.list<{ n: number }>()).entries[0]!.value, true);
  await db.table("any").set("a.b", { c: 1 });
  await db.update<number>("n", (n = 0) => n + 1);
  await db.watch<number>("n", (n) => is<number | undefined>()(n, true));
}

export async function together(file: CubbyDB<{ main: User }>, server: RemoteDB<{ main: User }>) {
  is<number | undefined>()(await file.get("ann.balance"), true);
  await server.transaction(async (tx) => {
    is<number>()(await tx.add("ann.balance", 1), true);
    // @ts-expect-error no such field
    await tx.get("ann.nope");
  });
  await file.sync(server);
}
