/** An error the daemon's local API answers with its status (and, for some routes, a code). */
export class HttpError extends Error {
  status: number;
  /** RL-43, RL-44: a code for the error body. */
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    if (code !== undefined) this.code = code;
  }
}
