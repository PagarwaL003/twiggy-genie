/**
 * The one error type the commerce domain throws. MCP tools and REST routes turn
 * it into the same JSON shape, so any agent can read what went wrong and what
 * to do next:
 *   { code, message, next_action?, safe_alternatives?, ...details }
 * Codes are stable; messages are written for both people and LLMs.
 */
export class TwiggyError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly extra: { next_action?: string; safe_alternatives?: unknown[]; [key: string]: unknown } = {},
    readonly httpStatus = 400,
  ) {
    super(message);
    this.name = "TwiggyError";
  }

  toJSON() {
    return { code: this.code, message: this.message, ...this.extra };
  }
}

export const notFound = (what: string, id: string, next_action?: string) =>
  new TwiggyError("NOT_FOUND", `No ${what} with id "${id}" was found for this account.`, { next_action }, 404);
