import { NextResponse } from 'next/server';
import { handleRouteError } from '@/lib/http';
import { requireAuth } from '@/lib/services/auth';
import { cancelOrder } from '@/lib/services/order';
import { uuidParamSchema } from '@/lib/validation/commerce';

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireAuth(request);
    const { id } = await context.params;
    const orderId = uuidParamSchema.parse(id);
    const order = await cancelOrder(auth.sub, orderId);
    return NextResponse.json({ order }, { status: 200 });
  } catch (err) {
    return handleRouteError(err);
  }
}
