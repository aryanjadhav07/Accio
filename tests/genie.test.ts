import { beforeAll, describe, expect, it } from 'vitest';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import {
  decideServerOrderAction,
  isExplicitAffirmative,
  signPendingState,
  verifyPendingState,
} from '@/lib/genie/confirmation';
import { buildModelToolsFromMcp } from '@/lib/genie/mcp-client';

beforeAll(() => {
  process.env.JWT_SECRET = 'test-secret-key-that-is-at-least-32-bytes-long';
});

describe('Genie model tool restrictions', () => {
  it('excludes place_order from the tools handed to the LLM', () => {
    const fakeClient = {
      callTool: async () => ({ content: [{ type: 'text', text: '{}' }] }),
    } as unknown as Client;

    const tools = buildModelToolsFromMcp({ client: fakeClient });
    expect(Object.keys(tools)).not.toContain('place_order');
    expect(Object.keys(tools).sort()).toEqual([
      'add_to_cart',
      'cancel_order',
      'get_menu',
      'preview_order',
      'search_restaurants',
      'track_order',
      'view_cart',
    ]);
  });
});

describe('server-enforced order confirmation gate', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const otherUserId = '22222222-2222-4222-8222-222222222222';
  const confId = '33333333-3333-4333-8333-333333333333';

  it('accepts only strict affirmative confirmation replies', () => {
    expect(isExplicitAffirmative('yes')).toBe(true);
    expect(isExplicitAffirmative('Yes please!')).toBe(true);
    expect(isExplicitAffirmative('confirm order')).toBe(true);
    expect(isExplicitAffirmative('place it')).toBe(true);

    expect(isExplicitAffirmative('yes, but add naan')).toBe(false);
    expect(isExplicitAffirmative('yesterday')).toBe(false);
    expect(isExplicitAffirmative('no')).toBe(false);
    expect(isExplicitAffirmative('maybe later')).toBe(false);
  });

  it('places normal preview order only after explicit yes', () => {
    const token = signPendingState({
      user_id: userId,
      confirmation_id: confId,
      subtotal: 343,
      requires_high_value_ack: false,
      reasons: [],
      stage: 'preview',
    });

    expect(
      decideServerOrderAction({
        latestUserText: 'make it two',
        userId,
        previousPendingToken: token,
      })
    ).toEqual({ action: 'none' });

    expect(
      decideServerOrderAction({
        latestUserText: 'yes',
        userId,
        previousPendingToken: token,
      })
    ).toEqual({
      action: 'place',
      confirmation_id: confId,
      acknowledge_high_value: false,
    });
  });

  it('requires a second explicit yes for high-value / over-budget orders', () => {
    const previewToken = signPendingState({
      user_id: userId,
      confirmation_id: confId,
      subtotal: 2401,
      requires_high_value_ack: true,
      reasons: ['Order total ₹2401 is above the ₹2000 high-value threshold.'],
      stage: 'preview',
    });

    const first = decideServerOrderAction({
      latestUserText: 'yes',
      userId,
      previousPendingToken: previewToken,
    });
    expect(first.action).toBe('ask_second_confirm');
    if (first.action !== 'ask_second_confirm') return;

    const secondToken = signPendingState(first.pending);
    const second = decideServerOrderAction({
      latestUserText: 'yes',
      userId,
      previousPendingToken: secondToken,
    });
    expect(second).toEqual({
      action: 'place_high_value',
      confirmation_id: confId,
      acknowledge_high_value: true,
    });
  });

  it('rejects tampered or wrong-user pending confirmation tokens', () => {
    const token = signPendingState({
      user_id: userId,
      confirmation_id: confId,
      subtotal: 2401,
      requires_high_value_ack: true,
      reasons: [],
      stage: 'high_value_prompted',
    });

    expect(verifyPendingState(`${token}x`, userId)).toBeNull();
    expect(verifyPendingState(token, otherUserId)).toBeNull();
    expect(
      decideServerOrderAction({
        latestUserText: 'yes',
        userId: otherUserId,
        previousPendingToken: token,
      })
    ).toEqual({ action: 'none' });
  });
});
