import { NextResponse } from 'next/server';
import { handleRouteError } from '@/lib/http';
import { authCookieOptions, loginUser } from '@/lib/services/auth';
import { loginSchema } from '@/lib/validation/auth';

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const input = loginSchema.parse(body);
    const result = await loginUser(input);

    const response = NextResponse.json(result, { status: 200 });
    response.cookies.set({ ...authCookieOptions(), value: result.token });
    return response;
  } catch (err) {
    return handleRouteError(err);
  }
}
