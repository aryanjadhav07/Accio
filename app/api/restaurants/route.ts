import { NextResponse } from 'next/server';
import { handleRouteError } from '@/lib/http';
import { requireAuth } from '@/lib/services/auth';
import { searchRestaurants } from '@/lib/services/catalog';
import { restaurantSearchQuerySchema } from '@/lib/validation/commerce';

export async function GET(request: Request) {
  try {
    const auth = await requireAuth(request);
    const params = Object.fromEntries(new URL(request.url).searchParams.entries());
    const filters = restaurantSearchQuerySchema.parse(params);
    const result = await searchRestaurants(auth.sub, filters);
    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    return handleRouteError(err);
  }
}
