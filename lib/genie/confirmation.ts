import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';

export type PendingStage = 'preview' | 'high_value_prompted';

export interface PendingConfirmationState {
  user_id: string;
  confirmation_id: string;
  subtotal: number;
  requires_high_value_ack: boolean;
  reasons: string[];
  stage: PendingStage;
}

export type ServerOrderDecision =
  | { action: 'none' }
  | { action: 'place'; confirmation_id: string; acknowledge_high_value: false }
  | { action: 'place_high_value'; confirmation_id: string; acknowledge_high_value: true }
  | {
      action: 'ask_second_confirm';
      pending: PendingConfirmationState;
      message: string;
    };

// Strict allowlist so phrases like "yes, also add naan" or "yesterday" never place an order.
const AFFIRMATIVE_RE =
  /^(?:yes|yep|yeah|sure|ok|okay|confirm|proceed|go\s+ahead|place\s+(?:it|the\s+order|order)|confirm\s+(?:it|the\s+order|order)|order\s+it|yes\s*,?\s*(?:please|confirm|go\s+ahead|place\s+(?:it|the\s+order)|order\s+it)|please\s+(?:confirm|place\s+(?:it|the\s+order)))[.!]*$/i;

export function isExplicitAffirmative(text: string): boolean {
  const normalized = text.trim();
  if (!normalized || normalized.length > 60) return false;
  return AFFIRMATIVE_RE.test(normalized);
}

function getHmacSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error('JWT_SECRET must be set and at least 32 characters long.');
  }
  return secret;
}

// HMAC-sign pending confirmation state so clients cannot spoof high-value acknowledgement.
export function signPendingState(state: PendingConfirmationState): string {
  const payload = Buffer.from(JSON.stringify(state)).toString('base64url');
  const sig = createHmac('sha256', getHmacSecret())
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyPendingState(
  token: string,
  expectedUserId: string
): PendingConfirmationState | null {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, providedSig] = parts;
  if (!payload || !providedSig) return null;

  const expectedSig = createHmac('sha256', getHmacSecret())
    .update(payload)
    .digest('base64url');
  const a = Buffer.from(providedSig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(payload, 'base64url').toString('utf8')
    ) as PendingConfirmationState;
    if (
      parsed.user_id !== expectedUserId ||
      typeof parsed.confirmation_id !== 'string' ||
      typeof parsed.subtotal !== 'number' ||
      typeof parsed.requires_high_value_ack !== 'boolean' ||
      (parsed.stage !== 'preview' && parsed.stage !== 'high_value_prompted')
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function decideServerOrderAction(params: {
  latestUserText: string;
  userId: string;
  previousPendingToken?: string | null;
}): ServerOrderDecision {
  if (!isExplicitAffirmative(params.latestUserText)) {
    return { action: 'none' };
  }
  if (!params.previousPendingToken) {
    return { action: 'none' };
  }

  const pending = verifyPendingState(params.previousPendingToken, params.userId);
  if (!pending) {
    return { action: 'none' };
  }

  if (pending.stage === 'preview') {
    if (pending.requires_high_value_ack) {
      const reasonsText =
        pending.reasons.length > 0
          ? pending.reasons.join(' ')
          : `Order total ₹${pending.subtotal} is above the limit.`;
      return {
        action: 'ask_second_confirm',
        pending: { ...pending, stage: 'high_value_prompted' },
        message: `${reasonsText} Please confirm one more time — reply "yes" again or click "Confirm High-Value Order" to place this ₹${pending.subtotal} order.`,
      };
    }
    return {
      action: 'place',
      confirmation_id: pending.confirmation_id,
      acknowledge_high_value: false,
    };
  }

  // Second explicit confirmation received for a high-value or over-budget order.
  return {
    action: 'place_high_value',
    confirmation_id: pending.confirmation_id,
    acknowledge_high_value: true,
  };
}
