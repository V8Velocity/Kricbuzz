import { z } from 'zod';

export const AppErrorCodeSchema = z.enum([
  'VALIDATION_ERROR',
  'PAYLOAD_TOO_LARGE',
  'NOT_FOUND',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'CONFLICT',
  'RATE_LIMITED',
  'MODERATION_BLOCKED',
  'MODERATION_UNAVAILABLE',
  'PREDICTION_CLOSED',
  'PREDICTION_STALE_EDITION',
  'PREDICTION_DUPLICATE',
  'SERVICE_UNAVAILABLE',
  'INTERNAL_ERROR',
]);

export type AppErrorCode = z.infer<typeof AppErrorCodeSchema>;

export const ApiErrorDetailSchema = z.object({
  path: z.string(),
  message: z.string(),
});

export const ApiErrorResponseSchema = z.object({
  error: z.object({
    code: AppErrorCodeSchema,
    message: z.string(),
    details: z.array(ApiErrorDetailSchema).optional(),
    retryable: z.boolean().optional(),
  }),
});

export type ApiErrorResponse = z.infer<typeof ApiErrorResponseSchema>;

export const ERROR_HTTP_STATUS: Record<AppErrorCode, number> = {
  VALIDATION_ERROR: 400,
  PAYLOAD_TOO_LARGE: 413,
  NOT_FOUND: 404,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  MODERATION_BLOCKED: 422,
  MODERATION_UNAVAILABLE: 503,
  PREDICTION_CLOSED: 409,
  PREDICTION_STALE_EDITION: 409,
  PREDICTION_DUPLICATE: 409,
  SERVICE_UNAVAILABLE: 503,
  INTERNAL_ERROR: 500,
};

export class AppError extends Error {
  public readonly code: AppErrorCode;
  public readonly statusCode: number;
  public readonly details?: Array<{ path: string; message: string }>;
  public readonly retryable?: boolean;

  constructor(
    code: AppErrorCode,
    message: string,
    options?: {
      statusCode?: number;
      details?: Array<{ path: string; message: string }>;
      retryable?: boolean;
      cause?: unknown;
    },
  ) {
    super(message, { cause: options?.cause });
    this.name = 'AppError';
    this.code = code;
    this.statusCode = options?.statusCode ?? ERROR_HTTP_STATUS[code];
    this.details = options?.details;
    this.retryable = options?.retryable;
  }

  public toJSON(): ApiErrorResponse {
    return {
      error: {
        code: this.code,
        message: this.message,
        ...(this.details && this.details.length > 0 ? { details: this.details } : {}),
        ...(this.retryable !== undefined ? { retryable: this.retryable } : {}),
      },
    };
  }
}
