import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished } from "vitest";

/** A database path in a folder that is removed after the test. Concurrent tests must pass their own hook. */
export function tempFile(finished: typeof onTestFinished = onTestFinished): string {
  const dir = mkdtempSync(join(tmpdir(), "cubby-"));
  finished(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return join(dir, "cubby.sqlite");
}
