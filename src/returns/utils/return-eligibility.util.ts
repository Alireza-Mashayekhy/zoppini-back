import { OrderStatus } from 'src/order/entities/order.entity';

import {
  ACTIVE_RESERVED_RETURN_STATUSES,
  FINALIZED_RETURN_STATUSES,
  RETURN_EXPIRED_MESSAGE_EN,
  RETURN_EXPIRED_MESSAGE_FA,
  RETURN_WINDOW_MS,
  ReturnStatus,
} from '../returns.enums';

export const RETURNABLE_ORDER_STATUSES: readonly OrderStatus[] = [
  OrderStatus.PAID,
  OrderStatus.SHIPPED,
  OrderStatus.DELIVERED,
];

export interface ReturnWindowEvaluation {
  isWithinWindow: boolean;
  isExpired: boolean;
  createdAtIso: string;
  expiresAtIso: string;
  remainingMs: number;
  expiredMessageFa: string | null;
  expiredMessageEn: string | null;
}

export function evaluateOrderReturnWindow(
  orderCreatedAt: Date | string,
  now: Date = new Date(),
): ReturnWindowEvaluation {
  const createdDate =
    orderCreatedAt instanceof Date ? orderCreatedAt : new Date(orderCreatedAt);
  const createdAtMs = createdDate.getTime();
  const nowMs = now.getTime();

  if (!Number.isFinite(createdAtMs)) {
    return {
      isWithinWindow: false,
      isExpired: true,
      createdAtIso: '',
      expiresAtIso: '',
      remainingMs: 0,
      expiredMessageFa: RETURN_EXPIRED_MESSAGE_FA,
      expiredMessageEn: RETURN_EXPIRED_MESSAGE_EN,
    };
  }

  const expiresAtMs = createdAtMs + RETURN_WINDOW_MS;
  const isWithinWindow = nowMs <= expiresAtMs;
  const remainingMs = Math.max(0, expiresAtMs - nowMs);

  return {
    isWithinWindow,
    isExpired: !isWithinWindow,
    createdAtIso: new Date(createdAtMs).toISOString(),
    expiresAtIso: new Date(expiresAtMs).toISOString(),
    remainingMs,
    expiredMessageFa: isWithinWindow ? null : RETURN_EXPIRED_MESSAGE_FA,
    expiredMessageEn: isWithinWindow ? null : RETURN_EXPIRED_MESSAGE_EN,
  };
}

export function isOrderStatusEligibleForReturn(
  status: OrderStatus | string,
): boolean {
  return (RETURNABLE_ORDER_STATUSES as readonly string[]).includes(
    String(status),
  );
}

export interface ItemReturnRecordInput {
  returnRequestId: number;
  trackingCode: string;
  status: ReturnStatus;
  requestedQuantity: number;
  acceptedQuantity: number | null;
  rejectedQuantity: number | null;
  createdAt: Date | string;
}

export interface OrderItemReturnQuantitySummary {
  purchasedQuantity: number;
  returnedQuantity: number;
  pendingQuantity: number;
  releasedRejectedQuantity: number;
  remainingReturnableQuantity: number;
  relatedReturns: Array<{
    returnRequestId: number;
    trackingCode: string;
    status: ReturnStatus;
    requestedQuantity: number;
    acceptedQuantity: number | null;
    rejectedQuantity: number | null;
    createdAt: string;
  }>;
  latestReturn: {
    returnRequestId: number;
    trackingCode: string;
    status: ReturnStatus;
    requestedQuantity: number;
    acceptedQuantity: number | null;
    rejectedQuantity: number | null;
    createdAt: string;
  } | null;
}

export function computeOrderItemReturnQuantities(
  purchasedQuantityInput: number,
  records: ItemReturnRecordInput[],
): OrderItemReturnQuantitySummary {
  const purchasedQuantity = Math.max(
    0,
    Math.floor(Number(purchasedQuantityInput) || 0),
  );

  let returnedQuantity = 0;
  let pendingQuantity = 0;
  let releasedRejectedQuantity = 0;

  const sortedRecords = [...records].sort((a, b) => {
    const timeDiff =
      new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    if (timeDiff !== 0) return timeDiff;
    return b.returnRequestId - a.returnRequestId;
  });

  for (const record of sortedRecords) {
    const reqQty = Math.max(
      0,
      Math.floor(Number(record.requestedQuantity) || 0),
    );
    const accQty = Math.max(
      0,
      Math.floor(Number(record.acceptedQuantity) || 0),
    );
    const rejQty = Math.max(
      0,
      Math.floor(Number(record.rejectedQuantity) || 0),
    );

    if (ACTIVE_RESERVED_RETURN_STATUSES.includes(record.status)) {
      pendingQuantity += reqQty;
    } else if (FINALIZED_RETURN_STATUSES.includes(record.status)) {
      returnedQuantity += accQty;
      releasedRejectedQuantity += rejQty;
    } else if (record.status === ReturnStatus.RETURN_REJECTED) {
      releasedRejectedQuantity += reqQty;
    }
  }

  const remainingReturnableQuantity = Math.max(
    0,
    purchasedQuantity - returnedQuantity - pendingQuantity,
  );

  const normalizedRelated = sortedRecords.map(record => ({
    returnRequestId: record.returnRequestId,
    trackingCode: record.trackingCode,
    status: record.status,
    requestedQuantity: record.requestedQuantity,
    acceptedQuantity: record.acceptedQuantity,
    rejectedQuantity: record.rejectedQuantity,
    createdAt: new Date(record.createdAt).toISOString(),
  }));

  return {
    purchasedQuantity,
    returnedQuantity,
    pendingQuantity,
    releasedRejectedQuantity,
    remainingReturnableQuantity,
    relatedReturns: normalizedRelated,
    latestReturn: normalizedRelated[0] ?? null,
  };
}
