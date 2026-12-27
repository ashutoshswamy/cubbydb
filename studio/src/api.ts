export interface Entry {
  key: string;
  value: unknown;
  version: number;
  createdAt: number;
  updatedAt: number;
  expiresAt: number | null;
}

/** An earlier value of an entry. */
export interface Version {
  version: number;
  value: unknown;
  savedAt: number;
  replacedAt: number;
}

export interface ImportResult {
  added: number;
  replaced: number;
  skipped: number;
  unchanged: number;
}

export interface Preview {
  key: string;
  preview: string;
  type: string;
  updatedAt: number;
  expiresAt: number | null;
}

export interface Page {
  entries: Preview[];
  cursor?: string;
}

export interface Info {
  /** The file path or server address. */
  database: string;
  isFile: boolean;
  user?: string;
  readOnly: boolean;
  tables: { name: string; count: number }[];
}

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    /** On a conflict: what the entry holds now, or null if it was deleted. */
    readonly current: Entry | null = null,
  ) {
    super(message);
  }
}

async function call<T>(method: string, path: string, body?: object, signal?: AbortSignal): Promise<T> {
  let response: Response;
  let result;
  try {
    response = await fetch(`/api/${path}`, {
      method,
      signal: signal ?? null,
      ...(body && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
    });
    result = await response.json();
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ApiError("OFFLINE", "Studio's server is not responding. Check that it is still running in your terminal.");
  }
  if (!response.ok) throw new ApiError(result.error.code, result.error.message, result.current);
  return result;
}

const tablePath = (table: string) => `tables/${encodeURIComponent(table)}`;
const entryPath = (table: string, key: string) => `${tablePath(table)}/entries/${encodeURIComponent(key)}`;

export const api = {
  info: () => call<Info>("GET", "tables"),
  createTable: (name: string) => call("POST", "tables", { name }),
  renameTable: (table: string, name: string) => call("PATCH", tablePath(table), { name }),
  deleteTable: (table: string) => call("DELETE", tablePath(table)),
  search(table: string, options: { q: string; inValues: boolean; where?: string | undefined; limit?: number; cursor?: string }, signal?: AbortSignal) {
    const query = new URLSearchParams({ q: options.q, inValues: String(options.inValues), limit: String(options.limit ?? 100) });
    if (options.where) query.set("where", options.where);
    if (options.cursor !== undefined) query.set("cursor", options.cursor);
    return call<Page>("GET", `${tablePath(table)}/entries?${query}`, undefined, signal);
  },
  entry: (table: string, key: string) => call<Entry>("GET", entryPath(table, key)),
  /** `expectedVersion` is null when the entry must not exist yet. */
  save: (table: string, key: string, body: { json: string; expectedVersion: number | null; expiresAt?: number | null }) =>
    call<Entry>("PUT", entryPath(table, key), body),
  deleteEntry: (table: string, key: string, version: number) =>
    call("DELETE", `${entryPath(table, key)}?expectedVersion=${version}`),
  history: async (table: string, key: string) =>
    (await call<{ versions: Version[] }>("GET", `${entryPath(table, key)}/history`)).versions,
  restore: (table: string, key: string, version: number, expectedVersion: number | null) =>
    call<Entry>("POST", `${entryPath(table, key)}/history`, { version, expectedVersion }),
  import: (json: string, existing: "replace" | "skip", preview: boolean) =>
    call<ImportResult>("POST", "import", { json, existing, preview }),
  signIn: (name: string, password: string) => call("POST", "session", { name, password }),
  signOut: () => call("DELETE", "session"),
};
