import { NextResponse } from 'next/server';
import { z, ZodError } from 'zod';
import { AppError } from './errors';

export function handleRouteError(err: unknown): NextResponse {
  if (err instanceof AppError) {
    return NextResponse.json(
      {
        error: err.code,
        message: err.message,
        ...(err.details !== undefined ? { details: err.details } : {}),
      },
      { status: err.status }
    );
  }

  if (err instanceof ZodError) {
    return NextResponse.json(
      {
        error: 'VALIDATION_ERROR',
        message: 'Invalid request body.',
        details: z.flattenError(err),
      },
      { status: 400 }
    );
  }

  if (err instanceof SyntaxError) {
    return NextResponse.json(
      { error: 'INVALID_JSON', message: 'Request body must be valid JSON.' },
      { status: 400 }
    );
  }

  console.error('Unhandled route error:', err);
  return NextResponse.json(
    { error: 'INTERNAL_ERROR', message: 'Unexpected server error.' },
    { status: 500 }
  );
}
