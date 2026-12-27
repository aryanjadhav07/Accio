import { NextResponse } from 'next/server';
import { handleRouteError } from '@/lib/http';
import { requireAuth } from '@/lib/services/auth';
import { trackOrder } from '@/lib/services/order';
import { uuidParamSchema } from '@/lib/validation/commerce';

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireAuth(request);
    const { id } = await context.params;
    const orderId = uuidParamSchema.parse(id);
    const order = await trackOrder(auth.sub, orderId);
    return NextResponse.json({ order }, { status: 200 });
  } catch (err) {
    return handleRouteError(err);
  }
}
