import { NextResponse } from 'next/server';
import { handleRouteError } from '@/lib/http';
import { requireAuth } from '@/lib/services/auth';
import { addToCart } from '@/lib/services/cart';
import { addToCartSchema } from '@/lib/validation/commerce';

export async function POST(request: Request) {
  try {
    const auth = await requireAuth(request);
    const body = await request.json();
    const input = addToCartSchema.parse(body);
    const cart = await addToCart(auth.sub, input);
    return NextResponse.json({ cart }, { status: 200 });
  } catch (err) {
    return handleRouteError(err);
  }
}
