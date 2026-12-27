'use client';

import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  RefreshCw,
  ShoppingBag,
  Trash2,
  XCircle,
} from 'lucide-react';

export interface CartViewData {
  restaurant: {
    id: string;
    name: string;
    city: string;
    open_hours: string;
    is_open_now: boolean;
    distance_km: number;
  } | null;
  items: Array<{
    dish_id: string;
    name: string;
    quantity: number;
    unit_price: number;
    line_total: number;
    veg_type: string;
    spice_level: number;
  }>;
  item_count: number;
  subtotal: number;
  eta_minutes: number | null;
}

export interface OrderSummary {
  order_id: string;
  restaurant_id: string;
  status: string;
  subtotal: number;
  eta_minutes: number;
  remaining_eta_minutes: number;
  can_cancel: boolean;
  delivery_address: string;
}

export interface PreviewSummary {
  confirmation_id: string;
  subtotal: number;
  requires_high_value_ack: boolean;
  high_value_reasons: string[];
  eta_minutes?: number;
  delivery_address?: string;
}

interface CartPanelProps {
  cart: CartViewData | null;
  orders: OrderSummary[];
  preview: PreviewSummary | null;
  busy: boolean;
  error: string | null;
  onRefresh: () => void;
  onClearCart: () => void;
  onPreview: () => void;
  onConfirm: (confirmationId: string, acknowledgeHighValue: boolean) => void;
  onCancelOrder: (orderId: string) => void;
}

export function CartPanel({
  cart,
  orders,
  preview,
  busy,
  error,
  onRefresh,
  onClearCart,
  onPreview,
  onConfirm,
  onCancelOrder,
}: CartPanelProps) {
  return (
    <aside className="flex h-full flex-col border-l border-neutral-200 bg-white">
      <div className="flex items-center justify-between border-b border-neutral-200 px-4 py-3">
        <div className="flex items-center gap-2">
          <ShoppingBag className="h-4 w-4 text-orange-600" />
          <h2 className="text-sm font-semibold text-neutral-900">Live Cart</h2>
          {cart && cart.item_count > 0 && (
            <span className="rounded-full bg-orange-100 px-2 py-0.5 text-xs font-medium text-orange-700">
              {cart.item_count}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={onRefresh}
          title="Refresh cart and orders"
          className="rounded-lg p-1.5 text-neutral-500 hover:bg-neutral-100 hover:text-neutral-800"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
        </button>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        {error && (
          <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {!cart || cart.items.length === 0 ? (
          <div className="rounded-xl border border-dashed border-neutral-200 bg-neutral-50 p-6 text-center text-xs text-neutral-500">
            Your cart is empty. Ask Genie to search restaurants and add a safe
            dish.
          </div>
        ) : (
          <div className="space-y-3">
            {cart.restaurant && (
              <div className="rounded-xl bg-neutral-50 p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-neutral-900">
                    {cart.restaurant.name}
                  </p>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                      cart.restaurant.is_open_now
                        ? 'bg-emerald-100 text-emerald-700'
                        : 'bg-red-100 text-red-700'
                    }`}
                  >
                    {cart.restaurant.is_open_now ? 'Open' : 'Closed'}
                  </span>
                </div>
                <p className="mt-1 flex items-center gap-1 text-xs text-neutral-500">
                  <Clock className="h-3 w-3" />
                  {cart.eta_minutes} min ETA • {cart.restaurant.distance_km} km
                </p>
              </div>
            )}

            <ul className="divide-y divide-neutral-100 rounded-xl border border-neutral-200 bg-white">
              {cart.items.map((item) => (
                <li
                  key={item.dish_id}
                  className="flex items-start justify-between gap-2 px-3 py-2.5 text-xs"
                >
                  <div>
                    <p className="font-medium text-neutral-900">{item.name}</p>
                    <p className="text-neutral-500">
                      {item.quantity} × ₹{item.unit_price} • {item.veg_type} •
                      spice {item.spice_level}/5
                    </p>
                  </div>
                  <span className="font-semibold text-neutral-900">
                    ₹{item.line_total}
                  </span>
                </li>
              ))}
            </ul>

            <div className="flex items-center justify-between rounded-xl bg-neutral-900 px-3 py-2.5 text-sm text-white">
              <span>Server subtotal</span>
              <span className="font-semibold">₹{cart.subtotal}</span>
            </div>

            {preview && (
              <div className="space-y-2 rounded-xl border border-orange-200 bg-orange-50 p-3 text-xs">
                <p className="font-semibold text-orange-900">
                  Ready to confirm — ₹{preview.subtotal}
                </p>
                {preview.requires_high_value_ack && (
                  <div className="rounded-lg border border-amber-300 bg-amber-100 p-2 text-amber-900">
                    {preview.high_value_reasons.join(' ')} Second explicit
                    confirmation required.
                  </div>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    onConfirm(
                      preview.confirmation_id,
                      preview.requires_high_value_ack
                    )
                  }
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-orange-600 px-3 py-2 font-medium text-white hover:bg-orange-700 disabled:opacity-60"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {preview.requires_high_value_ack
                    ? `Confirm High-Value Order (₹${preview.subtotal})`
                    : `Confirm Order (₹${preview.subtotal})`}
                </button>
              </div>
            )}

            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={onPreview}
                className="flex-1 rounded-lg border border-orange-300 bg-white px-3 py-2 text-xs font-medium text-orange-700 hover:bg-orange-50 disabled:opacity-60"
              >
                Preview Order
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={onClearCart}
                title="Clear cart"
                className="rounded-lg border border-neutral-200 px-3 py-2 text-xs text-neutral-600 hover:bg-neutral-50 disabled:opacity-60"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        <div className="border-t border-neutral-200 pt-4">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-500">
            Recent Orders
          </h3>
          {orders.length === 0 ? (
            <p className="text-xs text-neutral-400">No orders placed yet.</p>
          ) : (
            <div className="space-y-2">
              {orders.slice(0, 5).map((o) => (
                <div
                  key={o.order_id}
                  className="rounded-xl border border-neutral-200 p-2.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] font-medium text-neutral-800">
                      {o.order_id.slice(0, 8)}…
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        o.status === 'CANCELLED'
                          ? 'bg-red-100 text-red-700'
                          : o.status === 'DELIVERED'
                            ? 'bg-emerald-100 text-emerald-700'
                            : 'bg-blue-100 text-blue-700'
                      }`}
                    >
                      {o.status}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-neutral-500">
                    <span>
                      ₹{o.subtotal} •{' '}
                      {o.remaining_eta_minutes > 0
                        ? `${o.remaining_eta_minutes}m left`
                        : 'done'}
                    </span>
                    {o.can_cancel && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => onCancelOrder(o.order_id)}
                        className="flex items-center gap-1 font-medium text-red-600 hover:underline disabled:opacity-50"
                      >
                        <XCircle className="h-3 w-3" />
                        Cancel
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
