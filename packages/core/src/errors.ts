/**
 * Typed domain and operational error codes with remediation guidance.
 */

export type RebadgeErrorCode =
  | "E_INVALID_NAME"
  | "E_DUPLICATE_ALIAS"
  | "E_SELF_OVERLAP"
  | "E_UNSAFE_REGEX"
  | "E_AMBIGUOUS_POLICY"
  | "E_CONFIG_INVALID"
  | "E_CONFIG_NOT_FOUND"
  | "E_PRESET_NOT_FOUND"
  | "E_PLAN_NOT_FOUND"
  | "E_PLAN_INVALID"
  | "E_PLAN_DRIFT"
  | "E_REVIEW_REQUIRED"
  | "E_ACTION_ADVISORIES"
  | "E_DIRTY_WORKTREE"
  | "E_PATH_ESCAPE"
  | "E_RENAME_COLLISION"
  | "E_APPLY_FAILED"
  | "E_UNDO_FAILED"
  | "E_VERIFY_FAILED"
  | "E_SYNC_FAILED"
  | "E_UNKNOWN_CLUSTER"
  | "E_USAGE"
  | "E_INTERNAL";

export interface RebadgeErrorDetails {
  readonly code: RebadgeErrorCode;
  readonly message: string;
  readonly remediation: string;
  readonly retryable?: boolean;
  readonly pointer?: string;
  readonly meta?: Readonly<Record<string, unknown>>;
}

export class RebadgeError extends Error {
  readonly code: RebadgeErrorCode;
  readonly remediation: string;
  readonly retryable: boolean;
  readonly pointer: string | undefined;
  readonly meta: Readonly<Record<string, unknown>> | undefined;
  readonly docsAnchor: string;

  constructor(details: RebadgeErrorDetails) {
    super(details.message);
    this.name = "RebadgeError";
    this.code = details.code;
    this.remediation = details.remediation;
    this.retryable = details.retryable ?? false;
    this.pointer = details.pointer;
    this.meta = details.meta;
    this.docsAnchor = `docs/errors.md#${details.code.toLowerCase()}`;
  }

  toJSON(): {
    code: RebadgeErrorCode;
    message: string;
    remediation: string;
    retryable: boolean;
    docsAnchor: string;
    pointer?: string;
    meta?: Readonly<Record<string, unknown>>;
  } {
    return {
      code: this.code,
      message: this.message,
      remediation: this.remediation,
      retryable: this.retryable,
      docsAnchor: this.docsAnchor,
      ...(this.pointer !== undefined ? { pointer: this.pointer } : {}),
      ...(this.meta !== undefined ? { meta: this.meta } : {}),
    };
  }
}

/**
 * Stable CLI exit codes per plans/09-cli-and-dx.md.
 */
export const EXIT_CODES = {
  SUCCESS: 0,
  UNEXPECTED_ERROR: 1,
  USAGE_OR_CONFIG: 2,
  REVIEW_REQUIRED: 3,
  VERIFICATION_FAILED: 4,
  PLAN_DRIFT: 5,
  ACTION_ADVISORIES: 6,
} as const;

export type ExitCode = (typeof EXIT_CODES)[keyof typeof EXIT_CODES];
