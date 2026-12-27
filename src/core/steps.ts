// Database logic is written once, as generators that yield queries. The local
// file runs them synchronously and Postgres or MySQL run them asynchronously.

export type Param = string | number | null;

export interface Query {
  /** Uses `?` for parameters and double quotes for names, in every dialect. */
  sql: string;
  params: Param[];
}

export interface Result {
  rows: unknown[];
  changes: number;
}

export type Step<T> = Generator<Query, T, Result>;

export function* select<T>(sql: string, ...params: Param[]): Step<T[]> {
  return (yield { sql, params }).rows as T[];
}

export function* run(sql: string, ...params: Param[]): Step<number> {
  return (yield { sql, params }).changes;
}

export function runSync<T>(step: Step<T>, execute: (query: Query) => Result): T {
  let next = step.next();
  while (!next.done) next = step.next(execute(next.value));
  return next.value;
}

export async function runAsync<T>(step: Step<T>, execute: (query: Query) => Promise<Result>): Promise<T> {
  let next = step.next();
  while (!next.done) next = step.next(await execute(next.value));
  return next.value;
}
