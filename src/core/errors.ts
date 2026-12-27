export type CubbyErrorCode =
  | "INVALID_PATH"
  | "INVALID_VALUE"
  | "TYPE_MISMATCH"
  | "VALUE_TOO_LARGE"
  | "DATABASE_BUSY"
  | "NEWER_SCHEMA"
  | "CLOSED"
  /** The database itself failed: disk full, corrupt file, no connection, not a CubbyDB file. */
  | "DATABASE_ERROR"
  /** Encrypted data opened with a missing or wrong key, or a key given for data that is not encrypted. */
  | "WRONG_KEY"
  | "UNSUPPORTED_NODE";

export class CubbyError extends Error {
  readonly code: CubbyErrorCode;

  constructor(code: CubbyErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "CubbyError";
    this.code = code;
  }
}
