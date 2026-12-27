import 'server-only';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { addToCart, viewCart } from '../services/cart';
import { getMenu, searchRestaurants } from '../services/catalog';
import { cancelOrder, placeOrder, previewOrder, trackOrder } from '../services/order';
import { toMcpErrorResult, toMcpOkResult } from './errors';
import {
  addToCartInputShape,
  cartOutputShape,
  getMenuInputShape,
  getMenuOutputShape,
  orderIdInputShape,
  orderOutputShape,
  placeOrderInputShape,
  previewOrderOutputShape,
  searchRestaurantsInputShape,
  searchRestaurantsOutputShape,
} from './schemas';

// Creates a stateless per-request MCP server bound strictly to one authenticated userId.
export function createTwiggyMcpServer(userId: string): McpServer {
  const server = new McpServer({
    name: 'twiggy-genie',
    version: '1.0.0',
  });

  server.registerTool(
    'search_restaurants',
    {
      title: 'Search restaurants',
      description:
        'Search restaurants in the authenticated user city with optional q (matches restaurant name, cuisine, or safe dish name), cuisine, veg, diet, max price, rating, max ETA, and open_only filters. Free-text descriptions are omitted as untrusted data.',
      inputSchema: searchRestaurantsInputShape,
      outputSchema: searchRestaurantsOutputShape,
    },
    async (args) => {
      try {
        const result = await searchRestaurants(userId, args);
        return toMcpOkResult(result);
      } catch (err) {
        return toMcpErrorResult(err);
      }
    }
  );

  server.registerTool(
    'get_menu',
    {
      title: 'Get restaurant menu',
      description:
        'Get the menu and ETA for a restaurant in the authenticated user city. Each dish includes diet_allowed, allergen_conflicts, and safe_for_user flags. Free-text descriptions are omitted as untrusted data.',
      inputSchema: getMenuInputShape,
      outputSchema: getMenuOutputShape,
    },
    async ({ restaurant_id, ...filters }) => {
      try {
        const result = await getMenu(userId, restaurant_id, filters);
        return toMcpOkResult(result);
      } catch (err) {
        return toMcpErrorResult(err);
      }
    }
  );

  server.registerTool(
    'add_to_cart',
    {
      title: 'Add dish to cart',
      description:
        'Add a dish to the user cart. Enforces city restriction, Asia/Kolkata open hours, diet and allergen guardrails, one restaurant per cart, and server-side pricing.',
      inputSchema: addToCartInputShape,
      outputSchema: cartOutputShape,
    },
    async (args) => {
      try {
        const cart = await addToCart(userId, args);
        return toMcpOkResult({ ...cart });
      } catch (err) {
        return toMcpErrorResult(err);
      }
    }
  );

  server.registerTool(
    'view_cart',
    {
      title: 'View cart',
      description:
        'Return the authenticated user current cart with server-computed line totals, subtotal, restaurant open status, and ETA.',
      outputSchema: cartOutputShape,
    },
    async () => {
      try {
        const cart = await viewCart(userId);
        return toMcpOkResult({ ...cart });
      } catch (err) {
        return toMcpErrorResult(err);
      }
    }
  );

  server.registerTool(
    'preview_order',
    {
      title: 'Preview order',
      description:
        'Validate the cart (open hours, diet, allergens), compute the total on the server, and issue a single-use confirmation_id bound to the user and cart hash (expires in 5 minutes). Flags totals above ₹2,000 or the user budget.',
      outputSchema: previewOrderOutputShape,
    },
    async () => {
      try {
        const preview = await previewOrder(userId);
        return toMcpOkResult({ ...preview });
      } catch (err) {
        return toMcpErrorResult(err);
      }
    }
  );

  server.registerTool(
    'place_order',
    {
      title: 'Place order',
      description:
        'Place an order using a valid, unexpired, unused confirmation_id from preview_order. Atomically consumes the confirmation id and rechecks cart hash, Asia/Kolkata open hours, allergens, and diet. Requires acknowledge_high_value=true ONLY after the user explicitly agrees again when subtotal exceeds ₹2,000 or their budget.',
      inputSchema: placeOrderInputShape,
      outputSchema: orderOutputShape,
    },
    async (args) => {
      try {
        const order = await placeOrder(userId, args);
        return toMcpOkResult({ ...order });
      } catch (err) {
        return toMcpErrorResult(err);
      }
    }
  );

  server.registerTool(
    'track_order',
    {
      title: 'Track order',
      description:
        'Get live lifecycle status (PLACED, ACCEPTED, PREPARING, OUT_FOR_DELIVERY, DELIVERED, or CANCELLED), timeline, and remaining ETA for an order belonging to the authenticated user.',
      inputSchema: orderIdInputShape,
      outputSchema: orderOutputShape,
    },
    async ({ order_id }) => {
      try {
        const order = await trackOrder(userId, order_id);
        return toMcpOkResult({ ...order });
      } catch (err) {
        return toMcpErrorResult(err);
      }
    }
  );

  server.registerTool(
    'cancel_order',
    {
      title: 'Cancel order',
      description:
        'Cancel an order belonging to the authenticated user. Only succeeds while status is PLACED or ACCEPTED (strictly before PREPARING).',
      inputSchema: orderIdInputShape,
      outputSchema: orderOutputShape,
    },
    async ({ order_id }) => {
      try {
        const order = await cancelOrder(userId, order_id);
        return toMcpOkResult({ ...order });
      } catch (err) {
        return toMcpErrorResult(err);
      }
    }
  );

  return server;
}
