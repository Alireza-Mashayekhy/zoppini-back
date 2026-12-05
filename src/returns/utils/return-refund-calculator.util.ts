export interface OrderFinancialSnapshot {
  finalPrice: number;
  shippingCost: number;
  items: Array<{
    id: number;
    quantity: number;
    price: number;
    originalPrice?: number | null;
    totalPrice: number;
    isPromotionReward?: boolean;
  }>;
}

export interface EffectiveOrderLineAllocation {
  orderItemId: number;
  purchasedQuantity: number;
  unitOriginalPrice: number;
  effectiveLinePaidTotal: number;
  effectiveUnitPaidPrice: number;
}

export interface RefundItemCalculationInput {
  returnItemId: number;
  orderItemId: number;
  productTitle: string;
  acceptedQuantity: number;
  previouslyRefundedQuantityForOrderItem: number;
}

export interface RefundItemCalculationResult {
  returnItemId: number;
  orderItemId: number;
  productTitle: number | string;
  acceptedQuantity: number;
  unitNetPaidPrice: number;
  refundAmount: number;
}

export interface ReturnRefundCalculationOutput {
  orderNetGoodsCap: number;
  alreadyRefundedForOrder: number;
  remainingOrderRefundableBefore: number;
  totalRefundAmount: number;
  remainingOrderRefundableAfter: number;
  items: Array<{
    returnItemId: number;
    orderItemId: number;
    productTitle: string;
    acceptedQuantity: number;
    unitNetPaidPrice: number;
    refundAmount: number;
  }>;
}

function roundMoney(value: unknown): number {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.round(num));
}

/**
 * تخصیص دقیق مبلغ خالص پرداختی کالاها (بدون هزینه ارسال و با لحاظ تمامی تخفیف‌های
 * ردیفی، پروموشن، هدیه خرید اول و کد تخفیف سطح سفارش) روی ردیف‌های سفارش.
 */
export function allocateOrderLinesNetPaid(
  order: OrderFinancialSnapshot,
): Map<number, EffectiveOrderLineAllocation> {
  const finalPrice = roundMoney(order.finalPrice);
  const shippingCost = roundMoney(order.shippingCost);
  const orderNetGoodsCap = Math.max(0, finalPrice - shippingCost);

  const rawLines = order.items.map(item => {
    const qty = Math.max(0, Math.floor(Number(item.quantity) || 0));
    const unitOriginal = roundMoney(item.originalPrice ?? item.price);
    const rawTotal = item.isPromotionReward
      ? 0
      : roundMoney(
          item.totalPrice !== undefined && item.totalPrice !== null
            ? item.totalPrice
            : roundMoney(item.price) * qty,
        );
    return {
      orderItemId: item.id,
      purchasedQuantity: qty,
      unitOriginalPrice: unitOriginal,
      rawTotal,
    };
  });

  const sumRawLines = rawLines.reduce((sum, line) => sum + line.rawTotal, 0);
  const result = new Map<number, EffectiveOrderLineAllocation>();

  if (sumRawLines === 0 || orderNetGoodsCap === 0) {
    for (const line of rawLines) {
      result.set(line.orderItemId, {
        orderItemId: line.orderItemId,
        purchasedQuantity: line.purchasedQuantity,
        unitOriginalPrice: line.unitOriginalPrice,
        effectiveLinePaidTotal: 0,
        effectiveUnitPaidPrice: 0,
      });
    }
    return result;
  }

  if (sumRawLines <= orderNetGoodsCap) {
    for (const line of rawLines) {
      result.set(line.orderItemId, {
        orderItemId: line.orderItemId,
        purchasedQuantity: line.purchasedQuantity,
        unitOriginalPrice: line.unitOriginalPrice,
        effectiveLinePaidTotal: line.rawTotal,
        effectiveUnitPaidPrice:
          line.purchasedQuantity > 0
            ? Math.round(line.rawTotal / line.purchasedQuantity)
            : 0,
      });
    }
    return result;
  }

  // کد تخفیف سطح سفارش خارج از item.totalPrice ذخیره شده است؛ سرشکن دقیق به نسبت سهم هر ردیف
  const nonZeroIndices = rawLines
    .map((line, index) => (line.rawTotal > 0 ? index : -1))
    .filter(index => index >= 0);

  let remainingCap = orderNetGoodsCap;

  rawLines.forEach((line, idx) => {
    if (line.rawTotal <= 0) {
      result.set(line.orderItemId, {
        orderItemId: line.orderItemId,
        purchasedQuantity: line.purchasedQuantity,
        unitOriginalPrice: line.unitOriginalPrice,
        effectiveLinePaidTotal: 0,
        effectiveUnitPaidPrice: 0,
      });
      return;
    }

    const isLastNonZero = idx === nonZeroIndices[nonZeroIndices.length - 1];
    const allocated = isLastNonZero
      ? remainingCap
      : Math.min(
          remainingCap,
          Math.round((orderNetGoodsCap * line.rawTotal) / sumRawLines),
        );

    remainingCap = Math.max(0, remainingCap - allocated);

    result.set(line.orderItemId, {
      orderItemId: line.orderItemId,
      purchasedQuantity: line.purchasedQuantity,
      unitOriginalPrice: line.unitOriginalPrice,
      effectiveLinePaidTotal: allocated,
      effectiveUnitPaidPrice:
        line.purchasedQuantity > 0
          ? Math.round(allocated / line.purchasedQuantity)
          : 0,
    });
  });

  return result;
}

/**
 * محاسبه سهم دقیق واحدهای k1..k2 از کل مبلغ ردیف بدون خطای گرد کردن تجمعی.
 * برای هر افراز دلخواه از کل تعداد خریداری‌شده، مجموع مبالغ دقیقاً برابر کل مبلغ ردیف می‌شود.
 */
export function calculateCumulativeSliceAmount(
  effectiveLinePaidTotal: number,
  purchasedQuantity: number,
  previousUnits: number,
  addedUnits: number,
): number {
  const total = roundMoney(effectiveLinePaidTotal);
  const qty = Math.max(0, Math.floor(Number(purchasedQuantity) || 0));
  const prev = Math.max(0, Math.floor(Number(previousUnits) || 0));
  const added = Math.max(0, Math.floor(Number(addedUnits) || 0));

  if (qty <= 0 || added <= 0 || total <= 0) {
    return 0;
  }

  const clampedStart = Math.min(prev, qty);
  const clampedEnd = Math.min(clampedStart + added, qty);

  const cumulativeStart = Math.round((total * clampedStart) / qty);
  const cumulativeEnd = Math.round((total * clampedEnd) / qty);

  return Math.max(0, cumulativeEnd - cumulativeStart);
}

/**
 * محاسبه نهایی و قطعی مبلغ بازگشت وجه به کیف پول (فقط سمت سرور).
 * - هزینه ارسال بازگردانده نمی‌شود.
 * - تخفیف‌های کالا، پروموشن، هدیه خرید اول و کد تخفیف لحاظ می‌شوند.
 * - بازگشت‌های قبلی همان ردیف و سقف کل سفارش بررسی و اعمال می‌شوند.
 */
export function calculateReturnRefund(params: {
  order: OrderFinancialSnapshot;
  alreadyRefundedForOrder: number;
  items: RefundItemCalculationInput[];
}): ReturnRefundCalculationOutput {
  const allocations = allocateOrderLinesNetPaid(params.order);
  const orderNetGoodsCap = [...allocations.values()].reduce(
    (sum, item) => sum + item.effectiveLinePaidTotal,
    0,
  );
  const alreadyRefunded = roundMoney(params.alreadyRefundedForOrder);
  const remainingOrderRefundableBefore = Math.max(
    0,
    orderNetGoodsCap - alreadyRefunded,
  );

  let runningRemaining = remainingOrderRefundableBefore;
  const prevUnitsTracker = new Map<number, number>();

  const itemResults = params.items.map(item => {
    const allocation = allocations.get(item.orderItemId);
    const acceptedQty = Math.max(
      0,
      Math.floor(Number(item.acceptedQuantity) || 0),
    );

    if (!allocation || acceptedQty <= 0 || runningRemaining <= 0) {
      return {
        returnItemId: item.returnItemId,
        orderItemId: item.orderItemId,
        productTitle: item.productTitle,
        acceptedQuantity: acceptedQty,
        unitNetPaidPrice: allocation?.effectiveUnitPaidPrice ?? 0,
        refundAmount: 0,
      };
    }

    const basePrev =
      prevUnitsTracker.get(item.orderItemId) ??
      Math.max(
        0,
        Math.floor(Number(item.previouslyRefundedQuantityForOrderItem) || 0),
      );

    const rawItemRefund = calculateCumulativeSliceAmount(
      allocation.effectiveLinePaidTotal,
      allocation.purchasedQuantity,
      basePrev,
      acceptedQty,
    );

    const cappedRefund = Math.min(rawItemRefund, runningRemaining);
    runningRemaining = Math.max(0, runningRemaining - cappedRefund);
    prevUnitsTracker.set(item.orderItemId, basePrev + acceptedQty);

    return {
      returnItemId: item.returnItemId,
      orderItemId: item.orderItemId,
      productTitle: item.productTitle,
      acceptedQuantity: acceptedQty,
      unitNetPaidPrice:
        acceptedQty > 0
          ? Math.round(cappedRefund / acceptedQty)
          : allocation.effectiveUnitPaidPrice,
      refundAmount: cappedRefund,
    };
  });

  const totalRefundAmount = itemResults.reduce(
    (sum, row) => sum + row.refundAmount,
    0,
  );

  return {
    orderNetGoodsCap,
    alreadyRefundedForOrder: alreadyRefunded,
    remainingOrderRefundableBefore,
    totalRefundAmount,
    remainingOrderRefundableAfter: Math.max(
      0,
      remainingOrderRefundableBefore - totalRefundAmount,
    ),
    items: itemResults,
  };
}
