import { ZodError } from 'zod';
import { AppError } from '../errors';

const NEXT_ACTIONS: Record<string, string> = {
  ALLERGEN_CONFLICT:
    'Do not add this dish. Tell the user which allergen conflicted and offer safe alternatives using get_menu with safe_only=true.',
  DIET_VIOLATION:
    'Do not add this dish. Tell the user it violates their diet and suggest safe alternatives using get_menu with safe_only=true.',
  RESTAURANT_CLOSED:
    'Tell the user the restaurant is closed right now (Asia/Kolkata hours) and offer an open restaurant via search_restaurants with open_only=true.',
  OUT_OF_CITY:
    'Tell the user this restaurant is outside their delivery city and search within their city via search_restaurants.',
  DIFFERENT_RESTAURANT:
    'Ask the user whether to replace their current cart (then call add_to_cart with replace_cart=true) or keep ordering from the current restaurant.',
  EMPTY_CART:
    'Add at least one safe dish with add_to_cart before calling preview_order.',
  CONFIRMATION_NOT_FOUND:
    'Call preview_order to obtain a fresh confirmation_id for the current user and cart.',
  CONFIRMATION_EXPIRED:
    'Confirmation IDs expire after 5 minutes. Call preview_order again and ask the user to confirm before calling place_order.',
  CONFIRMATION_ALREADY_USED:
    'This confirmation_id was already used. Call track_order to view the existing order or preview_order for a new order.',
  CONFIRMATION_UNAVAILABLE:
    'Call preview_order again and ask the user to confirm before calling place_order.',
  CART_CHANGED:
    'Your cart changed after preview_order. Call preview_order again, show the updated summary, and get user confirmation before calling place_order.',
  HIGH_VALUE_ACK_REQUIRED:
    'Ask the user to explicitly agree to the high total or budget override. Only after they agree again, retry place_order with acknowledge_high_value=true.',
  CANNOT_CANCEL_ORDER:
    'Orders can only be cancelled before PREPARING. Inform the user of the current order status.',
  ORDER_NOT_FOUND:
    'Verify the order_id belongs to the authenticated user.',
  DISH_NOT_FOUND:
    'Check the dish_id using get_menu and try again.',
  RESTAURANT_NOT_FOUND:
    'Check the restaurant_id using search_restaurants and try again.',
  VALIDATION_ERROR:
    'Correct the invalid tool arguments and retry.',
};

export function toMcpErrorResult(err: unknown) {
  if (err instanceof AppError) {
    const payload = {
      ok: false,
      error: err.code,
      reason: err.message,
      next_action: NEXT_ACTIONS[err.code] ?? 'Explain the error clearly to the user.',
      ...(err.details !== undefined ? { details: err.details } : {}),
    };
    return {
      isError: true as const,
      content: [{ type: 'text' as const, text: JSON.stringify(payload) }],
    };
  }

  if (err instanceof ZodError) {
    const payload = {
      ok: false,
      error: 'VALIDATION_ERROR',
      reason: err.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; '),
      next_action: NEXT_ACTIONS.VALIDATION_ERROR,
    };
    return {
      isError: true as const,
      content: [{ type: 'text' as const, text: JSON.stringify(payload) }],
    };
  }

  console.error('Unhandled MCP tool error:', err);
  return {
    isError: true as const,
    content: [
      {
        type: 'text' as const,
        text: JSON.stringify({
          ok: false,
          error: 'INTERNAL_ERROR',
          reason: 'An unexpected error occurred while executing the tool.',
          next_action: 'Retry once or inform the user.',
        }),
      },
    ],
  };
}

export function toMcpOkResult<T extends Record<string, unknown>>(data: T) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data) }],
    structuredContent: data,
  };
}
