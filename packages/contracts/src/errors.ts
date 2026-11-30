import type { ApiError, Diagnostic, ErrorCode } from "./model/common.js";

export interface AgentHubErrorOptions {
  details?: unknown;
  diagnostics?: Diagnostic[];
  cause?: unknown;
}

export class AgentHubError extends Error {
  readonly code: ErrorCode;
  readonly details?: unknown;
  readonly diagnostics?: Diagnostic[];

  constructor(
    code: ErrorCode,
    message: string,
    options?: AgentHubErrorOptions,
  ) {
    super(
      message,
      options?.cause !== undefined ? { cause: options.cause } : undefined,
    );
    this.name = "AgentHubError";
    this.code = code;
    if (options?.details !== undefined) {
      this.details = options.details;
    }
    if (options?.diagnostics !== undefined) {
      this.diagnostics = options.diagnostics;
    }
    Object.setPrototypeOf(this, new.target.prototype);
  }

  toApiError(): ApiError {
    return {
      error: {
        code: this.code,
        message: this.message,
        ...(this.details !== undefined ? { details: this.details } : {}),
        ...(this.diagnostics !== undefined
          ? { diagnostics: this.diagnostics }
          : {}),
      },
    };
  }
}
