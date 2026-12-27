import { NextResponse } from 'next/server';
import { handleRouteError } from '@/lib/http';
import { authCookieOptions, signupUser } from '@/lib/services/auth';
import { signupSchema } from '@/lib/validation/auth';

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const input = signupSchema.parse(body);
    const result = await signupUser(input);

    const response = NextResponse.json(result, { status: 201 });
    response.cookies.set({ ...authCookieOptions(), value: result.token });
    return response;
  } catch (err) {
    return handleRouteError(err);
  }
}
