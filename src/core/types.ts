// Types that check paths and values against the type a database was given.
import type { Path } from "./path.js";

/** The type of one field. `never` if there is no such field. */
type Field<V, K extends string> =
  unknown extends V ? unknown
  : V extends readonly (infer Item)[] ? (K extends `${number}` ? Item : never)
  : V extends object ? (K extends keyof V ? V[K] : K extends `${infer N extends number}` ? (N extends keyof V ? V[N] : never) : never)
  : never;

type Inside<V, Rest extends string> = Rest extends `${infer K}.${infer More}` ? Inside<Field<V, K>, More> : Field<V, Rest>;

/** The type at a path. A plain `string` is taken to be a key. */
export type At<V, P extends string> = string extends P ? V : P extends `${infer _Key}.${infer Rest}` ? Inside<V, Rest> : V;

/** A path that is checked. Databases without a type have none. */
export type Typed<V> = unknown extends V ? never : string;
/** A path that is not checked: any path without a type, and only arrays with one. */
export type Loose<V> = unknown extends V ? Path : Exclude<Path, string>;

/** `P` itself, or a message that no path matches. */
export type HasField<V, P extends string> = [At<V, P>] extends [never] ? `There is no field at ${P}` : P;
export type HasNumber<V, P extends string> = [NonNullable<At<V, P>>] extends [number] ? HasField<V, P> : unknown extends At<V, P> ? P : `There is no number at ${P}`;
export type HasList<V, P extends string> = [NonNullable<At<V, P>>] extends [readonly unknown[]] ? HasField<V, P> : unknown extends At<V, P> ? P : `There is no list at ${P}`;
export type ItemOf<V, P extends string> = NonNullable<At<V, P>> extends readonly (infer Item)[] ? Item : unknown;

/** The type of the table used when no other is named. */
export type Main<S> = S extends { main: infer V } ? V : unknown;
