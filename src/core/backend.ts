import type { Engine } from "./engine.js";
import type { Step } from "./steps.js";

/** A database that can run steps: a local file, or a Postgres or MySQL server. */
export interface Backend {
  engine: Engine;
  /** The file path or address, without any password. */
  location: string;
  read<T>(step: Step<T>): Promise<T>;
  /** Runs in a write transaction: everything is saved, or nothing. */
  write<T>(step: Step<T>): Promise<T>;
  /** Sees one unchanging state, without holding up writers. */
  snapshot<T>(step: Step<T>): Promise<T>;
  close(): Promise<void>;
}
