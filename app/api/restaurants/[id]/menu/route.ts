import { NextResponse } from 'next/server';
import { handleRouteError } from '@/lib/http';
import { requireAuth } from '@/lib/services/auth';
import { getMenu } from '@/lib/services/catalog';
import { menuQuerySchema } from '@/lib/validation/commerce';

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireAuth(request);
    const { id } = await context.params;
    const params = Object.fromEntries(new URL(request.url).searchParams.entries());
    const filters = menuQuerySchema.parse(params);
    const result = await getMenu(auth.sub, id, filters);
    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    return handleRouteError(err);
  }
}
