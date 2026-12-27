'use client';

import { useChat } from '@ai-sdk/react';
import { DefaultChatTransport, type UIMessage } from 'ai';
import {
  AlertTriangle,
  CheckCircle2,
  LogOut,
  Send,
  Square,
  User,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  CartPanel,
  type CartViewData,
  type OrderSummary,
  type PreviewSummary,
} from './cart-panel';
import { ToolTrace } from './tool-trace';

interface ProfileSummary {
  address: string;
  city: string;
  diet: string;
  allergens: string[];
  default_budget: number | null;
}

interface ChatMetadata {
  pendingToken?: string;
  pendingPreview?: {
    confirmation_id: string;
    subtotal: number;
    requires_high_value_ack: boolean;
    reasons: string[];
    stage: 'preview' | 'high_value_prompted';
  };
  placedOrder?: {
    order_id: string;
    status: string;
    subtotal: number;
    eta_minutes: number;
    delivery_address: string;
  };
  errorKind?: 'rate_limit' | 'tool_error' | 'model_error';
}

type GenieMessage = UIMessage<ChatMetadata>;

const STARTER_PROMPTS = [
  'Order something spicy under ₹350 that arrives fast',
  'Show me open restaurants with Jain-friendly dishes',
  'Something nice',
];

export function ChatWorkspace({
  userEmail,
  initialProfile,
}: {
  userEmail: string;
  initialProfile: ProfileSummary;
}) {
  const router = useRouter();
  const [input, setInput] = useState('');
  const [cart, setCart] = useState<CartViewData | null>(null);
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [preview, setPreview] = useState<PreviewSummary | null>(null);
  const [panelBusy, setPanelBusy] = useState(false);
  const [panelError, setPanelError] = useState<string | null>(null);
  const [confirmedIds, setConfirmedIds] = useState<Set<string>>(new Set());
  const [secondConfirmIds, setSecondConfirmIds] = useState<Set<string>>(new Set());
  const bottomRef = useRef<HTMLDivElement>(null);

  const transport = useMemo(
    () => new DefaultChatTransport<GenieMessage>({ api: '/api/chat' }),
    []
  );

  const refreshState = useCallback(async () => {
    try {
      const [cartRes, ordersRes] = await Promise.all([
        fetch('/api/cart', { cache: 'no-store' }),
        fetch('/api/orders', { cache: 'no-store' }),
      ]);
      if (cartRes.ok) {
        const d = await cartRes.json();
        setCart(d.cart);
        if (!d.cart || d.cart.items.length === 0) {
          setPreview(null);
        }
      }
      if (ordersRes.ok) {
        const d = await ordersRes.json();
        setOrders(d.orders ?? []);
      }
    } catch {
      // Transient refresh errors are non-fatal; next action retries.
    }
  }, []);

  const { messages, sendMessage, status, error, stop, clearError } =
    useChat<GenieMessage>({
      transport,
      onFinish: ({ message }) => {
        if (message.metadata?.pendingPreview) {
          const p = message.metadata.pendingPreview;
          setPreview({
            confirmation_id: p.confirmation_id,
            subtotal: p.subtotal,
            requires_high_value_ack: p.requires_high_value_ack,
            high_value_reasons: p.reasons,
          });
          if (p.stage === 'high_value_prompted') {
            setSecondConfirmIds((prev) => new Set(prev).add(p.confirmation_id));
          }
        }
        if (message.metadata?.placedOrder) {
          setPreview(null);
        }
        void refreshState();
      },
    });

  useEffect(() => {
    let active = true;
    Promise.all([
      fetch('/api/cart', { cache: 'no-store' }),
      fetch('/api/orders', { cache: 'no-store' }),
    ])
      .then(async ([cartRes, ordersRes]) => {
        if (!active) return;
        if (cartRes.ok) {
          const d = await cartRes.json();
          if (active) setCart(d.cart);
        }
        if (ordersRes.ok) {
          const d = await ordersRes.json();
          if (active) setOrders(d.orders ?? []);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, status]);

  const isStreaming = status === 'submitted' || status === 'streaming';

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || isStreaming) return;
    setInput('');
    clearError();
    setPanelError(null);
    await sendMessage({ text: trimmed });
  }

  async function handlePreviewFromPanel() {
    setPanelBusy(true);
    setPanelError(null);
    try {
      const res = await fetch('/api/orders/preview', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        setPanelError(data.message ?? data.error ?? 'Preview failed.');
        return;
      }
      setPreview({
        confirmation_id: data.confirmation_id,
        subtotal: data.subtotal,
        requires_high_value_ack: Boolean(data.requires_high_value_ack),
        high_value_reasons: data.high_value_reasons ?? [],
        eta_minutes: data.eta_minutes,
        delivery_address: data.delivery_address,
      });
    } catch {
      setPanelError('Could not preview order.');
    } finally {
      setPanelBusy(false);
    }
  }

  async function handleConfirmOrder(
    confirmationId: string,
    requiresHighValueAck: boolean
  ) {
    // High-value orders require a second explicit click in the UI.
    if (requiresHighValueAck && !secondConfirmIds.has(confirmationId)) {
      setSecondConfirmIds((prev) => new Set(prev).add(confirmationId));
      setPanelError(
        'High-value or over-budget order: click Confirm again to place it.'
      );
      return;
    }

    setPanelBusy(true);
    setPanelError(null);
    try {
      const res = await fetch('/api/chat/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          confirmation_id: confirmationId,
          acknowledge_high_value: requiresHighValueAck,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setPanelError(
          data.reason ?? data.message ?? data.error ?? 'Order confirmation failed.'
        );
        return;
      }
      setConfirmedIds((prev) => new Set(prev).add(confirmationId));
      setPreview(null);
      await refreshState();
    } catch {
      setPanelError('Network error while placing order.');
    } finally {
      setPanelBusy(false);
    }
  }

  async function handleClearCart() {
    setPanelBusy(true);
    setPanelError(null);
    try {
      const res = await fetch('/api/cart', { method: 'DELETE' });
      if (res.ok) {
        setPreview(null);
        await refreshState();
      }
    } finally {
      setPanelBusy(false);
    }
  }

  async function handleCancelOrder(orderId: string) {
    setPanelBusy(true);
    setPanelError(null);
    try {
      const res = await fetch(`/api/orders/${orderId}/cancel`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) {
        setPanelError(data.message ?? data.error ?? 'Could not cancel order.');
      }
      await refreshState();
    } finally {
      setPanelBusy(false);
    }
  }

  async function handleLogout() {
    await fetch('/api/auth/logout', { method: 'POST' });
    router.push('/login');
    router.refresh();
  }

  return (
    <div className="flex h-screen flex-col bg-neutral-50">
      <header className="flex items-center justify-between border-b border-neutral-200 bg-white px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/" className="text-sm font-bold text-orange-600">
            Twiggy Genie
          </Link>
          <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-[11px] font-medium text-neutral-700">
            {initialProfile.city}
          </span>
          <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
            {initialProfile.diet}
          </span>
          {initialProfile.allergens.length > 0 && (
            <span className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-medium text-red-700">
              No: {initialProfile.allergens.join(', ')}
            </span>
          )}
          {initialProfile.default_budget !== null && (
            <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700">
              Budget: ₹{initialProfile.default_budget}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 text-xs">
          <span className="hidden text-neutral-400 sm:inline">{userEmail}</span>
          <Link
            href="/profile"
            className="flex items-center gap-1 rounded-lg border border-neutral-200 px-2.5 py-1.5 font-medium text-neutral-700 hover:bg-neutral-50"
          >
            <User className="h-3.5 w-3.5" />
            Profile
          </Link>
          <button
            type="button"
            onClick={handleLogout}
            className="flex items-center gap-1 rounded-lg border border-neutral-200 px-2.5 py-1.5 font-medium text-neutral-700 hover:bg-neutral-50"
          >
            <LogOut className="h-3.5 w-3.5" />
            Logout
          </button>
        </div>
      </header>

      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[1fr_340px]">
        <main className="flex min-h-0 flex-col">
          <div className="flex-1 space-y-4 overflow-y-auto px-4 py-6 sm:px-6">
            {messages.length === 0 && (
              <div className="mx-auto max-w-xl py-10 text-center">
                <h1 className="text-2xl font-semibold tracking-tight text-neutral-900">
                  What are you craving today?
                </h1>
                <p className="mt-2 text-sm text-neutral-500">
                  Genie calls Twiggy&apos;s MCP server with your profile guardrails
                  enforced in code. Orders are never placed until you confirm.
                </p>
                <div className="mt-6 flex flex-wrap justify-center gap-2">
                  {STARTER_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => void sendMessage({ text: prompt })}
                      className="rounded-full border border-neutral-200 bg-white px-3.5 py-1.5 text-xs font-medium text-neutral-700 shadow-sm hover:border-orange-300 hover:text-orange-700"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((msg) => {
              const isUser = msg.role === 'user';
              const pending = msg.metadata?.pendingPreview;
              const isConfirmed =
                pending && confirmedIds.has(pending.confirmation_id);
              const needsSecond =
                pending &&
                pending.requires_high_value_ack &&
                secondConfirmIds.has(pending.confirmation_id);

              return (
                <div
                  key={msg.id}
                  className={`mx-auto flex max-w-2xl flex-col gap-2 ${
                    isUser ? 'items-end' : 'items-start'
                  }`}
                >
                  <div className="w-full space-y-2">
                    {msg.parts.map((part, idx) => {
                      if (part.type === 'text') {
                        return (
                          <div
                            key={idx}
                            className={`whitespace-pre-wrap rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                              isUser
                                ? 'ml-auto w-fit max-w-[85%] bg-orange-600 text-white'
                                : 'max-w-[92%] border border-neutral-200 bg-white text-neutral-800 shadow-sm'
                            }`}
                          >
                            {part.text}
                          </div>
                        );
                      }

                      if (
                        part.type.startsWith('tool-') ||
                        part.type === 'dynamic-tool'
                      ) {
                        const toolPart = part as {
                          type: string;
                          toolName?: string;
                          state: string;
                          input?: unknown;
                          output?: unknown;
                          errorText?: string;
                        };
                        const name =
                          toolPart.toolName ??
                          part.type.replace(/^tool-/, '');
                        return (
                          <div key={idx} className="max-w-[92%]">
                            <ToolTrace
                              toolName={name}
                              state={toolPart.state}
                              input={toolPart.input}
                              output={toolPart.output}
                              errorText={toolPart.errorText}
                            />
                          </div>
                        );
                      }

                      return null;
                    })}

                    {pending && !isConfirmed && (
                      <div className="max-w-[92%] rounded-xl border border-orange-200 bg-orange-50 p-3 text-xs">
                        <p className="font-semibold text-orange-900">
                          Order preview ready — ₹{pending.subtotal}
                        </p>
                        {pending.requires_high_value_ack && (
                          <p className="mt-1 text-amber-800">
                            {pending.reasons.join(' ')}
                          </p>
                        )}
                        <button
                          type="button"
                          disabled={panelBusy}
                          onClick={() =>
                            void handleConfirmOrder(
                              pending.confirmation_id,
                              pending.requires_high_value_ack
                            )
                          }
                          className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-orange-600 px-3 py-1.5 font-medium text-white hover:bg-orange-700 disabled:opacity-60"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          {pending.requires_high_value_ack
                            ? needsSecond
                              ? `Confirm High-Value Order (₹${pending.subtotal})`
                              : `Review & Confirm High-Value (₹${pending.subtotal})`
                            : `Confirm Order (₹${pending.subtotal})`}
                        </button>
                      </div>
                    )}

                    {msg.metadata?.placedOrder && (
                      <div className="max-w-[92%] rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
                        <p className="font-semibold">
                          Order placed — {msg.metadata.placedOrder.status} (₹
                          {msg.metadata.placedOrder.subtotal})
                        </p>
                        <p className="mt-0.5 font-mono text-[11px] text-emerald-700">
                          ID: {msg.metadata.placedOrder.order_id}
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}

            {error && (
              <div className="mx-auto flex max-w-2xl items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <div className="flex-1">
                  <p className="font-medium">
                    {/429|rate\s*limit|quota/i.test(error.message)
                      ? 'Rate limit reached — please wait a few seconds and retry.'
                      : error.message}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={clearError}
                  className="font-medium underline"
                >
                  Dismiss
                </button>
              </div>
            )}

            <div ref={bottomRef} />
          </div>

          <form
            onSubmit={handleSubmit}
            className="border-t border-neutral-200 bg-white px-4 py-3"
          >
            <div className="mx-auto flex max-w-2xl items-center gap-2">
              <input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder='Try "order something spicy under ₹300" or "make it two"…'
                disabled={isStreaming}
                className="flex-1 rounded-xl border border-neutral-300 px-3.5 py-2.5 text-sm outline-none focus:border-orange-500 focus:ring-2 focus:ring-orange-100 disabled:bg-neutral-50"
              />
              {isStreaming ? (
                <button
                  type="button"
                  onClick={stop}
                  className="flex items-center gap-1.5 rounded-xl bg-neutral-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-neutral-800"
                >
                  <Square className="h-3.5 w-3.5" />
                  Stop
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!input.trim()}
                  className="flex items-center gap-1.5 rounded-xl bg-orange-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-orange-700 disabled:opacity-50"
                >
                  <Send className="h-3.5 w-3.5" />
                  Send
                </button>
              )}
            </div>
          </form>
        </main>

        <div className="hidden min-h-0 lg:block">
          <CartPanel
            cart={cart}
            orders={orders}
            preview={preview}
            busy={panelBusy}
            error={panelError}
            onRefresh={() => void refreshState()}
            onClearCart={() => void handleClearCart()}
            onPreview={() => void handlePreviewFromPanel()}
            onConfirm={(id, high) => void handleConfirmOrder(id, high)}
            onCancelOrder={(id) => void handleCancelOrder(id)}
          />
        </div>
      </div>
    </div>
  );
}
