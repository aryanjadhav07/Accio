import type { OrderStatus } from '../constants';

// Elapsed-time thresholds (seconds since order creation) for serverless-safe status simulation.
export const LIFECYCLE_THRESHOLDS: ReadonlyArray<{
  status: Exclude<OrderStatus, 'CANCELLED'>;
  minSeconds: number;
}> = [
  { status: 'PLACED', minSeconds: 0 },
  { status: 'ACCEPTED', minSeconds: 30 },
  { status: 'PREPARING', minSeconds: 90 },
  { status: 'OUT_FOR_DELIVERY', minSeconds: 240 },
  { status: 'DELIVERED', minSeconds: 420 },
];

export function computeOrderStatus(
  storedStatus: OrderStatus,
  createdAt: Date,
  now: Date = new Date()
): OrderStatus {
  if (storedStatus === 'CANCELLED') return 'CANCELLED';
  const elapsedSeconds = Math.max(
    0,
    Math.floor((now.getTime() - createdAt.getTime()) / 1000)
  );

  let derived: OrderStatus = 'PLACED';
  for (const step of LIFECYCLE_THRESHOLDS) {
    if (elapsedSeconds >= step.minSeconds) {
      derived = step.status;
    }
  }
  return derived;
}

export function canCancelOrder(status: OrderStatus): boolean {
  return status === 'PLACED' || status === 'ACCEPTED';
}

export function computeRemainingEtaMinutes(
  status: OrderStatus,
  etaMinutes: number,
  createdAt: Date,
  now: Date = new Date()
): number {
  if (status === 'DELIVERED' || status === 'CANCELLED') return 0;
  const elapsedMinutes = Math.floor(
    Math.max(0, now.getTime() - createdAt.getTime()) / 60_000
  );
  return Math.max(1, etaMinutes - elapsedMinutes);
}

export function buildOrderTimeline(
  currentStatus: OrderStatus,
  createdAt: Date,
  cancelledAt: Date | null
): Array<{ status: OrderStatus; at: string | null; reached: boolean }> {
  if (currentStatus === 'CANCELLED') {
    return [
      { status: 'PLACED', at: createdAt.toISOString(), reached: true },
      {
        status: 'CANCELLED',
        at: cancelledAt ? cancelledAt.toISOString() : null,
        reached: true,
      },
    ];
  }

  const currentIdx = LIFECYCLE_THRESHOLDS.findIndex(
    (s) => s.status === currentStatus
  );
  return LIFECYCLE_THRESHOLDS.map((step, idx) => ({
    status: step.status,
    at:
      idx <= currentIdx
        ? new Date(createdAt.getTime() + step.minSeconds * 1000).toISOString()
        : null,
    reached: idx <= currentIdx,
  }));
}
