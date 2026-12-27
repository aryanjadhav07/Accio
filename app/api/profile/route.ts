import { NextResponse } from 'next/server';
import { handleRouteError } from '@/lib/http';
import { requireAuth } from '@/lib/services/auth';
import { getProfile, updateProfile } from '@/lib/services/profile';
import { profileUpdateSchema } from '@/lib/validation/auth';

export async function GET(request: Request) {
  try {
    const auth = await requireAuth(request);
    const profile = await getProfile(auth.sub);
    return NextResponse.json({ profile }, { status: 200 });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function PATCH(request: Request) {
  try {
    const auth = await requireAuth(request);
    const body = await request.json();
    const input = profileUpdateSchema.parse(body);
    const profile = await updateProfile(auth.sub, input);
    return NextResponse.json({ profile }, { status: 200 });
  } catch (err) {
    return handleRouteError(err);
  }
}
