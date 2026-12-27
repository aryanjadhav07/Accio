import { NextResponse } from 'next/server';
import { handleRouteError } from '@/lib/http';
import { requireAuth } from '@/lib/services/auth';
import { clearCart, viewCart } from '@/lib/services/cart';

export async function GET(request: Request) {
  try {
    const auth = await requireAuth(request);
    const cart = await viewCart(auth.sub);
    return NextResponse.json({ cart }, { status: 200 });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function DELETE(request: Request) {
  try {
    const auth = await requireAuth(request);
    const cart = await clearCart(auth.sub);
    return NextResponse.json({ cart }, { status: 200 });
  } catch (err) {
    return handleRouteError(err);
  }
}
