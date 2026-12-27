import type { NextFunction, Request, Response } from 'express';
import type { Logger } from 'pino';
import { ZodError } from 'zod';
import { AppError } from '@krikbuzz/shared';

export function notFoundHandler(_req: Request, _res: Response, next: NextFunction): void {
  next(new AppError('NOT_FOUND', 'The requested API endpoint does not exist.'));
}

export function createErrorHandler(logger: Logger) {
  return (err: unknown, req: Request, res: Response, _next: NextFunction): void => {
    if (err instanceof AppError) {
      res.status(err.statusCode).json(err.toJSON());
      return;
    }

    if (err instanceof ZodError) {
      const appErr = new AppError('VALIDATION_ERROR', 'Request validation failed.', {
        details: err.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      });
      res.status(appErr.statusCode).json(appErr.toJSON());
      return;
    }

    const bodyParserErr = err as { type?: string; status?: number; statusCode?: number } | null;
    if (
      bodyParserErr &&
      (bodyParserErr.type === 'entity.too.large' ||
        bodyParserErr.status === 413 ||
        bodyParserErr.statusCode === 413)
    ) {
      const payloadErr = new AppError('PAYLOAD_TOO_LARGE', 'Request payload exceeds size limit.');
      res.status(payloadErr.statusCode).json(payloadErr.toJSON());
      return;
    }

    if (
      err instanceof SyntaxError &&
      typeof (err as SyntaxError & { status?: number }).status === 'number' &&
      (err as SyntaxError & { status?: number }).status === 400
    ) {
      const appErr = new AppError('VALIDATION_ERROR', 'Malformed JSON request body.');
      res.status(appErr.statusCode).json(appErr.toJSON());
      return;
    }

    // Never log request bodies, auth headers, or raw tokens
    logger.error(
      {
        err: err instanceof Error ? { name: err.name, message: err.message } : String(err),
        method: req.method,
        path: req.path,
      },
      'Unhandled server error',
    );

    const internal = new AppError('INTERNAL_ERROR', 'An unexpected server error occurred.');
    res.status(internal.statusCode).json(internal.toJSON());
  };
}
