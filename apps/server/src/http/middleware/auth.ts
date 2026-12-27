import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { AppError, type UserRole } from '@krikbuzz/shared';
import type { AppDatabase } from '../../db/client.js';
import { authenticateBearerToken, type AuthenticatedContext } from '../../services/authService.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AuthenticatedContext;
    }
  }
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header) {
    return null;
  }
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match?.[1] ?? null;
}

/**
 * Attaches req.auth if a valid Bearer session is provided; never blocks anonymous requests.
 */
export function createOptionalAuthMiddleware(db: AppDatabase): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const token = extractBearerToken(req);
      if (!token) {
        next();
        return;
      }
      const authContext = await authenticateBearerToken(db, token);
      if (authContext) {
        req.auth = authContext;
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

/**
 * Requires a valid, unexpired, non-revoked Bearer token. Responds 401 otherwise.
 */
export function createRequireAuthMiddleware(db: AppDatabase): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const token = extractBearerToken(req);
      if (!token) {
        next(new AppError('UNAUTHORIZED', 'Authentication required.'));
        return;
      }

      const authContext = await authenticateBearerToken(db, token);
      if (!authContext) {
        next(new AppError('UNAUTHORIZED', 'Invalid, expired, or revoked authentication token.'));
        return;
      }

      req.auth = authContext;
      next();
    } catch (err) {
      next(err);
    }
  };
}

/**
 * Enforces explicit server-side role authorization after requireAuth.
 */
export function requireRole(...allowedRoles: UserRole[]): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.auth) {
      next(new AppError('UNAUTHORIZED', 'Authentication required.'));
      return;
    }

    if (!allowedRoles.includes(req.auth.user.role)) {
      next(new AppError('FORBIDDEN', 'You do not have permission to perform this action.'));
      return;
    }

    next();
  };
}
