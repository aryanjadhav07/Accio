import { NextResponse } from 'next/server';
import { handleRouteError } from '@/lib/http';
import { requireAuth } from '@/lib/services/auth';
import { previewOrder } from '@/lib/services/order';

export async function POST(request: Request) {
  try {
    const auth = await requireAuth(request);
    const preview = await previewOrder(auth.sub);
    return NextResponse.json(preview, { status: 200 });
  } catch (err) {
    return handleRouteError(err);
  }
}
