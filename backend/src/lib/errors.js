export class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (msg, details) => new AppError(400, 'VALIDATION_ERROR', msg, details);
export const unauthorized = (msg = 'Authentication required') => new AppError(401, 'UNAUTHENTICATED', msg);
export const forbidden = (msg = 'You do not have permission to do this') => new AppError(403, 'FORBIDDEN', msg);
export const notFound = (msg = 'Not found') => new AppError(404, 'NOT_FOUND', msg);
export const conflict = (msg, code = 'CONFLICT') => new AppError(409, code, msg);

/** Turn a Supabase/PostgREST error into an AppError without leaking internals. */
export function dbError(error, context = 'Database operation failed') {
  if (!error) return null;
  console.error(`[db] ${context}:`, error.message ?? error);
  if (error.code === '23505') return conflict('This record already exists', 'DUPLICATE');
  if (error.code === '23514') return badRequest('A value is not allowed for this field');
  if (error.code === '23503') return badRequest('A referenced record does not exist');
  if (error.code === '22P02') return badRequest('Invalid identifier format');
  return new AppError(500, 'INTERNAL_ERROR', context);
}

export function must({ data, error }, context) {
  if (error) throw dbError(error, context);
  return data;
}
