import { NextResponse } from 'next/server';
import { handleRouteError } from '@/lib/http';
import { requireAuth } from '@/lib/services/auth';
import { removeFromCart, updateCartItemQuantity } from '@/lib/services/cart';
import { updateCartItemSchema } from '@/lib/validation/commerce';

export async function PATCH(
  request: Request,
  context: { params: Promise<{ dishId: string }> }
) {
  try {
    const auth = await requireAuth(request);
    const { dishId } = await context.params;
    const body = await request.json();
    const input = updateCartItemSchema.parse(body);
    const cart = await updateCartItemQuantity(auth.sub, dishId, input.quantity);
    return NextResponse.json({ cart }, { status: 200 });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ dishId: string }> }
) {
  try {
    const auth = await requireAuth(request);
    const { dishId } = await context.params;
    const cart = await removeFromCart(auth.sub, dishId);
    return NextResponse.json({ cart }, { status: 200 });
  } catch (err) {
    return handleRouteError(err);
  }
}
