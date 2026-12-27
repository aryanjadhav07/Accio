import { NextResponse } from 'next/server';
import { handleRouteError } from '@/lib/http';
import { requireAuth } from '@/lib/services/auth';
import { listOrders, placeOrder } from '@/lib/services/order';
import { placeOrderSchema } from '@/lib/validation/commerce';

export async function GET(request: Request) {
  try {
    const auth = await requireAuth(request);
    const orders = await listOrders(auth.sub);
    return NextResponse.json({ orders }, { status: 200 });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(request: Request) {
  try {
    const auth = await requireAuth(request);
    const body = await request.json();
    const input = placeOrderSchema.parse(body);
    const order = await placeOrder(auth.sub, input);
    return NextResponse.json({ order }, { status: 201 });
  } catch (err) {
    return handleRouteError(err);
  }
}
