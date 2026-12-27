import { NextResponse } from 'next/server';
import { handleRouteError } from '@/lib/http';
import { createEvalUserAndToken } from '@/lib/services/eval-token';
import { evalTokenSchema } from '@/lib/validation/auth';

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const input = evalTokenSchema.parse(body);
    const result = await createEvalUserAndToken(input);
    return NextResponse.json({ token: result.token }, { status: 200 });
  } catch (err) {
    return handleRouteError(err);
  }
}
