// src/rahkaran/rahkaran-payment-mapping.ts
import { PaymentGateway } from 'src/payment/entities/payment.entity';

/**
 * نگاشت روش پرداخت سایت به «رسید» فاکتور راهکاران.
 *
 * ── مشکل ──────────────────────────────────────────────────────────────────
 * تا قبل از این ماژول، `createSalesInvoice` برای *همهٔ* سفارش‌ها صرف‌نظر از
 * روش پرداخت، فقط یک رسید `Cash` می‌فرستاد؛ یعنی خریدهای اعتباری دیجی‌پی،
 * تارا و اسنپ‌پی هم به‌صورت فروش نقدی در راهکاران ثبت می‌شدند.
 *
 * ── راه‌حل (ایزوله و سازگار با عقب) ───────────────────────────────────────
 * - درگاه‌های اعتباری (دیجی‌پی/تارا/اسنپ‌پی) → رسید `ThirdPartyCoupon` با
 *   فيلدهای تسویه‌ی شخص ثالث:
 *     • `settlementMethodGroupId` (مجموعهٔ روش تسویه، ثابت = ۳۱)
 *     • `settlementMethodId` (روش تسویه‌ی درگاه: اسنپ‌پی ۲۱، دیجی‌پی ۲۲، تارا ۲۳)
 *     • `settlementPolicyId` (سیاست تسویه، ثابت = ۲۵)
 *     • `attr.Count` (ثابت = ۱)
 *     • `attr.id` (شناسهٔ کیف پول شخص ثالث: اسنپ‌پی ۱، دیجی‌پی ۲، تارا ۳)
 * - زرین‌پال/ملت/سفارش بدون ردیف پرداخت → همان رسد `Cash` قبلی (بدون تغییر).
 * - پرداخت ترکیبی: مبلغِ تسویه‌شده از درگاه اعتباری (`payments.amount`، ریال)
 *   به ThirdPartyCoupon می‌رود و باقیمانده (سهم کیف پول داخلی/اعتبار باشگاه)
 *   به‌صورت Cash می‌ماند؛ جمع رسیده‌ها همیشه برابر مبلغ فاکتور است.
 *
 * این فایل عمداً «خالص» است (بدون تزریق وابستگی و بدون دسترسی به DB) تا
 * منطق نگاشت بدون mock کردن NestJS قابل تست باشد.
 */

/** کلیدهای رسیدی که راهکاران در `receipts` فاکتور می‌پذیرد. */
export type RahkaranReceiptKey = 'Cash' | 'ThirdPartyCoupon';

export interface RahkaranInvoiceReceipt {
  key: RahkaranReceiptKey;
  /** مبلغ به ریال */
  amount: number;
  /**
   * فقط برای رسید ThirdPartyCoupon: فيلدهای تسویه‌ی شخص ثالث بر اساس
   * قرارداد راهکاران. رسید Cash این مقادیر را ندارد.
   */
  settlementMethodGroupId?: number;
  settlementMethodId?: number;
  settlementPolicyId?: number;
  attr: Record<string, unknown>;
}

/** خلاصهٔ پرداخت موفق سفارش که از ردیف `payments` استخراج می‌شود. */
export interface RahkaranGatewayPaymentInfo {
  gateway: PaymentGateway;
  /**
   * مبلغ واقعاً تسویه‌شده از طریق درگاه به ریال (`payments.amount`).
   *
   * همهٔ درگاه‌ها مبلغ ورودی را ریالی می‌گیرند
   * (finalPrice − walletPayment − clubCreditPayment) × ۱۰، پس این ستون
   * همیشه ریال است؛ نه مبلغ کل فاکتور.
   */
  amountRial: number;

  /**
   * شمارهٔ تراکنش/مرجع واقعی درگاه (ترجیحاً `saleReferenceId` درگاه؛
   * در نبودش شناسهٔ تیکت/تراکنش خودمان که درگاه آن را می‌شناسد).
   * هرگز مقدار تصادفی تولید نمی‌شود.
   */
  referenceNumber: string | null;

  /** تأمین‌کنندهٔ اعتبار دیجی‌پی (`creditProvider`)، در صورت وجود. */
  creditProvider?: string | null;

  /** نوع خرید اعلامی دیجی‌پی در callback (`digipayPurchaseType`). */
  digipayPurchaseType?: number | null;

  /** ابزار تأییدشدهٔ دیجی‌پی در verify (`digipayPaymentGateway`). */
  digipayPaymentGateway?: number | null;
}

/**
 * درگاه‌هایی که «اعتبار شخص ثالث» محسوب می‌شوند و باید با
 * ThirdPartyCoupon در راهکاران ثبت شوند.
 *
 * زرین‌پال و ملت عمداً در این مجموعه نیستند: آن‌ها درگاه بانکی/نقدی‌اند و
 * باید همان مسیر قبلی (Cash) را طی کنند.
 */
export const RAHKARAN_CREDIT_GATEWAYS: ReadonlySet<PaymentGateway> = new Set([
  PaymentGateway.DIGIPAY,
  PaymentGateway.TARA,
  PaymentGateway.SNAPPAY,
]);

/**
 * نگاشت درگاه اعتباری → فيلدهای تسویه‌ی شخص ثالث راهکاران:
 *   - `attrId`: شناسهٔ کیف پول شخص ثالث (اسنپ‌پی ۱، دیجی‌پی ۲، تارا ۳)
 *   - `settlementMethodId`: روش تسویه‌ی درگاه (اسنپ‌پی ۲۱، دیجی‌پی ۲۲، تارا ۲۳)
 *
 * این مقادیر عمداً به‌صورت شناسهٔ عددی انتخاب شده‌اند چون بقیهٔ کنتراکت
 * SaveInvoice راهکاران (productId، unitId، inventoryId، settlementPolicyId و …)
 * همه شناسهٔ عددی‌اند. اگر در تست یا محیط‌های دیگر راهکاران مقدار دیگری
 * بخواهد، بدون تغییر کد از متغیرهای محیطی زیر قابل تغییر است:
 *   RAHKARAN_ATTR_ID_SNAPPAY / RAHKARAN_ATTR_ID_DIGIPAY / RAHKARAN_ATTR_ID_TARA
 *   RAHKARAN_SETTLEMENT_METHOD_SNAPPAY / …_DIGIPAY / …_TARA
 */
export interface RahkaranThirdPartySettlement {
  /** attr.id — شناسهٔ کیف پول شخص ثالث */
  attrId: number;
  /** settlementMethodId — روش تسویه‌ی درگاه */
  settlementMethodId: number;
}

export type RahkaranThirdPartySettlements = Record<
  'snappay' | 'digipay' | 'tara',
  RahkaranThirdPartySettlement
>;

/** مقادیر پیش‌فرض تسویه‌ی شخص ثالث راهکاران. */
export const DEFAULT_THIRD_PARTY_SETTLEMENTS: RahkaranThirdPartySettlements = {
  snappay: { attrId: 1, settlementMethodId: 21 },
  digipay: { attrId: 2, settlementMethodId: 22 },
  tara: { attrId: 3, settlementMethodId: 23 },
};

/**
 * فیلدهای ثابت رسید ThirdPartyCoupon در راهکاران:
 * - `settlementMethodGroupId`: مجموعهٔ روش تسویه (ثابت)
 * - `settlementPolicyId`: سیاست تسویه (ثابت)
 * - `attr.Count`: تعداد واحد (ثابت)
 */
export const THIRD_PARTY_SETTLEMENT_METHOD_GROUP_ID = 31;
export const THIRD_PARTY_SETTLEMENT_POLICY_ID = 25;
export const THIRD_PARTY_COUNT = 1;

/**
 * تخصیص مقادیر تسویه از متغیرهای محیطی (با مقادیر پیش‌فرض DEFAULT).
 * مقادیر عددی است؛ مقدار نامعتبر/خطا به مقدمِ default برمی‌گردد.
 */
export function resolveSettlementsFromEnv(
  get?: (key: string) => string | undefined,
): RahkaranThirdPartySettlements {
  const num = (value: string | undefined, fallback: number): number => {
    if (value === undefined || value === '') return fallback;
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  };

  return {
    snappay: {
      attrId: num(
        get?.('RAHKARAN_ATTR_ID_SNAPPAY'),
        DEFAULT_THIRD_PARTY_SETTLEMENTS.snappay.attrId,
      ),
      settlementMethodId: num(
        get?.('RAHKARAN_SETTLEMENT_METHOD_SNAPPAY'),
        DEFAULT_THIRD_PARTY_SETTLEMENTS.snappay.settlementMethodId,
      ),
    },
    digipay: {
      attrId: num(
        get?.('RAHKARAN_ATTR_ID_DIGIPAY'),
        DEFAULT_THIRD_PARTY_SETTLEMENTS.digipay.attrId,
      ),
      settlementMethodId: num(
        get?.('RAHKARAN_SETTLEMENT_METHOD_DIGIPAY'),
        DEFAULT_THIRD_PARTY_SETTLEMENTS.digipay.settlementMethodId,
      ),
    },
    tara: {
      attrId: num(
        get?.('RAHKARAN_ATTR_ID_TARA'),
        DEFAULT_THIRD_PARTY_SETTLEMENTS.tara.attrId,
      ),
      settlementMethodId: num(
        get?.('RAHKARAN_SETTLEMENT_METHOD_TARA'),
        DEFAULT_THIRD_PARTY_SETTLEMENTS.tara.settlementMethodId,
      ),
    },
  };
}

export type RahkaranReceiptStrategy =
  /** رفتار قدیمی: کل فاکتور یک رسد Cash */
  | 'cash_full'
  /** درگاه اعتباری: ThirdPartyCoupon (+ Cash برای باقیماندهٔ ترکیبی) */
  | 'third_party_coupon';

/** خلاصهٔ طبقه‌بندی برای لاگ ساختاریافته و ممیزی. */
export interface RahkaranPaymentClassification {
  strategy: RahkaranReceiptStrategy;
  gateway: string | null;
  /** مقدار attr.id که در payload ارسال می‌شود */
  attrId: number | null;
  couponAmountRial: number;
  cashAmountRial: number;
  invoiceTotalRial: number;
  referenceNumber: string | null;
  /** true اگر مبلغ درگاه از مبلغ فاکتور بزرگ‌تر بود و clamp شد */
  amountClamped: boolean;
  /** true اگر ردیف پرداختِ موفق سفارش پیدا نشد */
  paymentRowFound: boolean;
}

export interface BuildInvoiceReceiptsInput {
  /** مبلغ نهایی فاکتور به ریال (همان receiptAmount قدیمی = finalPrice × ۱۰) */
  finalPriceRial: number;
  payment: RahkaranGatewayPaymentInfo | null;
  settlements: RahkaranThirdPartySettlements;
  /** توضیح پایه (مثل `Order ORD-…`) برای attr رسید Cash */
  description: string;
}

export interface BuildInvoiceReceiptsResult {
  receipts: RahkaranInvoiceReceipt[];
  classification: RahkaranPaymentClassification;
}

function buildCashReceipt(
  amount: number,
  description: string,
): RahkaranInvoiceReceipt {
  return {
    key: 'Cash',
    amount,
    // دقیقاً همان ساختار قدیمی؛ فیلدهای trackingNumber/bankAccountRef/
    // terminalNumber/PaymentProvider در یکپارچه‌سازی فعلی وجود ندارند و
    // عمداً مقدار فرضی برایشان ساخته نمی‌شود.
    attr: {
      DESCRIPTION: description,
    },
  };
}

function buildThirdPartyCouponReceipt(input: {
  amount: number;
  settlement: RahkaranThirdPartySettlement;
}): RahkaranInvoiceReceipt {
  return {
    key: 'ThirdPartyCoupon',
    settlementMethodGroupId: THIRD_PARTY_SETTLEMENT_METHOD_GROUP_ID,
    settlementMethodId: input.settlement.settlementMethodId,
    settlementPolicyId: THIRD_PARTY_SETTLEMENT_POLICY_ID,
    amount: input.amount,
    attr: {
      Count: THIRD_PARTY_COUNT,
      id: input.settlement.attrId,
    },
  };
}

function settlementFor(
  gateway: PaymentGateway,
  settlements: RahkaranThirdPartySettlements,
): RahkaranThirdPartySettlement {
  switch (gateway) {
    case PaymentGateway.SNAPPAY:
      return settlements.snappay;
    case PaymentGateway.DIGIPAY:
      return settlements.digipay;
    case PaymentGateway.TARA:
      return settlements.tara;
    default:
      // فقط برای type-safety؛ مسیر فراخوانی نباید اینجا برسد.
      return DEFAULT_THIRD_PARTY_SETTLEMENTS.digipay;
  }
}

/**
 * ساخت رسیدهای فاکتور راهکاران بر اساس روش پرداخت واقعی سفارش.
 *
 * تضمین‌ها:
 * - جمع `amount` رسیده‌ها همیشه برابر `finalPriceRial` است (تغییر نکردن
 *   جمع فاکتور).
 * - در نبود ردیف پرداخت یا برای درگاه‌های نقدی، خروجی دقیقاً همان رفتار
 *   قدیمی (یک رسد Cash به مبلغ کل) است.
 */
export function buildInvoiceReceipts(
  input: BuildInvoiceReceiptsInput,
): BuildInvoiceReceiptsResult {
  const invoiceTotal = Number(input.finalPriceRial) || 0;
  const payment = input.payment;

  const baseClassification: RahkaranPaymentClassification = {
    strategy: 'cash_full',
    gateway: payment?.gateway ?? null,
    attrId: null,
    couponAmountRial: 0,
    cashAmountRial: invoiceTotal,
    invoiceTotalRial: invoiceTotal,
    referenceNumber: payment?.referenceNumber ?? null,
    amountClamped: false,
    paymentRowFound: Boolean(payment),
  };

  // مسیر قدیمی: بدون ردیف پرداخت، مبلغ صفر، یا درگاه نقدی (زرین‌پال/ملت)
  if (
    !payment ||
    payment.amountRial <= 0 ||
    !RAHKARAN_CREDIT_GATEWAYS.has(payment.gateway)
  ) {
    return {
      receipts: [buildCashReceipt(invoiceTotal, input.description)],
      classification: baseClassification,
    };
  }

  /*
   * مبلغ کوپن = مبلغ واقعاً تسویه‌شده از درگاه اعتباری (نه لزوماً کل فاکتور؛
   * سفارش ترکیبی با کیف پول/اعتبار باشگاه سهم دیگری دارد). اگر دادهٔ خراب
   * مبلغ درگاه را بیشتر از فاکتور نشان دهد، به سقف فاکتور clamp می‌شود و
   * رویداد `amountClamped` برای ممیزی علامت می‌خورد.
   */
  const couponAmount = Math.min(Number(payment.amountRial), invoiceTotal);

  const settlement = settlementFor(payment.gateway, input.settlements);

  const classification: RahkaranPaymentClassification = {
    ...baseClassification,
    strategy: 'third_party_coupon',
    attrId: settlement.attrId,
    couponAmountRial: couponAmount,
    cashAmountRial: Math.max(0, invoiceTotal - couponAmount),
    amountClamped: couponAmount !== Number(payment.amountRial),
  };

  const receipts: RahkaranInvoiceReceipt[] = [
    buildThirdPartyCouponReceipt({
      amount: couponAmount,
      settlement,
    }),
  ];

  // سهم کیف پول داخلی / اعتبار باشگاه (و هر باقیماندهٔ دیگری) همچنان Cash
  const remainder = invoiceTotal - couponAmount;

  if (remainder > 0) {
    receipts.push(buildCashReceipt(remainder, input.description));
  }

  return { receipts, classification };
}
