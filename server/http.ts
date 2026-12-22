import type { NextFunction, Request, Response } from 'express';

/** Helpers HTTP partagés par les routes /api/v1. */

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function badRequest(message: string, code = 'bad_request'): ApiError {
  return new ApiError(400, code, message);
}

export function unauthorized(message = 'Authentification requise.'): ApiError {
  return new ApiError(401, 'unauthorized', message);
}

export function tooMany(message: string, retryAfterSec: number): ApiError {
  const err = new ApiError(429, 'rate_limited', message);
  (err as ApiError & { retryAfter?: number }).retryAfter = retryAfterSec;
  return err;
}

/** Gestionnaire d'erreurs central — toute ApiError ou erreur inattendue. */
export function apiErrorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (err instanceof ApiError) {
    const retryAfter = (err as ApiError & { retryAfter?: number }).retryAfter;
    if (retryAfter) res.setHeader('Retry-After', String(retryAfter));
    res.status(err.status).json({ error: err.message, code: err.code });
    return;
  }
  console.error('[api/v1] erreur inattendue:', err);
  res.status(500).json({ error: 'Erreur interne.', code: 'internal' });
}

/** Wrapper pour routes async (propage les rejets vers le gestionnaire). */
export function wrap(
  fn: (req: Request, res: Response) => Promise<void>
): (req: Request, res: Response, next: NextFunction) => void {
  return (req, res, next) => {
    fn(req, res).catch(next);
  };
}
