export type AiBlameErrorCode =
  | 'NOT_A_GIT_REPO'
  | 'FILE_NOT_FOUND'
  | 'PATH_OUTSIDE_REPO'
  | 'CONFIG_ERROR'
  | 'GIT_ERROR'
  | 'BINARY_FILE'
  | 'INVALID_ARGS';

export class AiBlameError extends Error {
  public readonly code: AiBlameErrorCode;
  public readonly exitCode: number;

  public constructor(code: AiBlameErrorCode, message: string, exitCode = 1) {
    super(message);
    this.name = 'AiBlameError';
    this.code = code;
    this.exitCode = exitCode;
  }
}

export function isAiBlameError(err: unknown): err is AiBlameError {
  return err instanceof AiBlameError;
}
