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
 * - درگاه‌های اعتباری (دیجی‌پی/تارا/اسنپ‌پی) → رسید `ThirdPartyCoupon`
 *   با `couponType` (شناسهٔ نوع کوپن در راهکاران)، `number` (شمارهٔ تراکنش
 *   واقعی درگاه — هیچ‌وقت عدد تصادفی) و `description`.
 * - زرین‌پال/ملت/سفارش بدون ردیف پرداخت → همان رسید `Cash` قبلی (بدون تغییر).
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

/** برچسب فارسی درگاه برای description رسید ThirdPartyCoupon. */
const CREDIT_GATEWAY_LABELS_FA: Record<PaymentGateway, string> = {
  [PaymentGateway.DIGIPAY]: 'دیجی‌پی',
  [PaymentGateway.TARA]: 'تارا',
  [PaymentGateway.SNAPPAY]: 'اسنپ‌پی',
  [PaymentGateway.ZARINPAL]: 'زرین‌پال',
  [PaymentGateway.MELLAT]: 'ملت',
};

export interface RahkaranCouponTypeMapping {
  snappay: string;
  digipay: string;
  tara: string;
}

/**
 * نگاشت پیش‌فرض درگاه → شناسهٔ نوع کیف پول شخص ثالث راهکاران:
 *   ۱ = کیف پول اسنپ پی، ۲ = کیف پول دیجی پی، ۳ = کیف پول تارا
 *
 * شناسهٔ عددی به‌عنوان پیش‌فرض انتخاب شده چون بقیهٔ کنتراکت SaveInvoice
 * راهکاران (productId، unitId، inventoryId، settlementPolicyId و …) همه
 * شناسهٔ عددی‌اند. اگر در تست، راهکاران مقدار دیگری (مثل عنوان دقیق) را
 * بخواهد، بدون تغییر کد از متغیرهای محیطی زیر قابل تغییر است:
 *   RAHKARAN_COUPON_TYPE_SNAPPAY / RAHKARAN_COUPON_TYPE_DIGIPAY /
 *   RAHKARAN_COUPON_TYPE_TARA
 */
export const DEFAULT_COUPON_TYPES: RahkaranCouponTypeMapping = {
  snappay: '1',
  digipay: '2',
  tara: '3',
};

export function resolveCouponTypesFromEnv(
  get?: (key: string) => string | undefined,
): RahkaranCouponTypeMapping {
  return {
    snappay:
      get?.('RAHKARAN_COUPON_TYPE_SNAPPAY') || DEFAULT_COUPON_TYPES.snappay,
    digipay:
      get?.('RAHKARAN_COUPON_TYPE_DIGIPAY') || DEFAULT_COUPON_TYPES.digipay,
    tara: get?.('RAHKARAN_COUPON_TYPE_TARA') || DEFAULT_COUPON_TYPES.tara,
  };
}

export type RahkaranReceiptStrategy =
  /** رفتار قدیمی: کل فاکتور یک رسید Cash */
  | 'cash_full'
  /** درگاه اعتباری: ThirdPartyCoupon (+ Cash برای باقیماندهٔ ترکیبی) */
  | 'third_party_coupon';

/** خلاصهٔ طبقه‌بندی برای لاگ ساختاریافته و ممیزی. */
export interface RahkaranPaymentClassification {
  strategy: RahkaranReceiptStrategy;
  gateway: string | null;
  /** مقدار couponType که در payload ارسال می‌شود (شناسهٔ راهکاران یا override محیطی) */
  couponType: string | null;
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
  couponTypes: RahkaranCouponTypeMapping;
  /** توضیح پایه (مثل `Order ORD-…`) برای attr رسیدها */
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
  couponType: string;
  referenceNumber: string;
  description: string;
}): RahkaranInvoiceReceipt {
  return {
    key: 'ThirdPartyCoupon',
    amount: input.amount,
    attr: {
      couponType: input.couponType,
      number: input.referenceNumber,
      description: input.description,
    },
  };
}

function couponTypeFor(
  gateway: PaymentGateway,
  couponTypes: RahkaranCouponTypeMapping,
): string {
  switch (gateway) {
    case PaymentGateway.SNAPPAY:
      return couponTypes.snappay;
    case PaymentGateway.DIGIPAY:
      return couponTypes.digipay;
    case PaymentGateway.TARA:
      return couponTypes.tara;
    default:
      // فقط برای type-safety؛ مسیر فراخوانی نباید اینجا برسد.
      return DEFAULT_COUPON_TYPES.digipay;
  }
}

function couponDescription(
  payment: RahkaranGatewayPaymentInfo,
  baseDescription: string,
): string {
  const label = CREDIT_GATEWAY_LABELS_FA[payment.gateway] ?? payment.gateway;

  if (payment.gateway === PaymentGateway.DIGIPAY && payment.creditProvider) {
    return `خرید اعتباری دیجی‌پی (${payment.creditProvider}) — ${baseDescription}`;
  }

  return `خرید اعتباری ${label} — ${baseDescription}`;
}

/**
 * ساخت رسیدهای فاکتور راهکاران بر اساس روش پرداخت واقعی سفارش.
 *
 * تضمین‌ها:
 * - جمع `amount` رسیده‌ها همیشه برابر `finalPriceRial` است (تغییر نکردن
 *   جمع فاکتور).
 * - در نبود ردیف پرداخت یا برای درگاه‌های نقدی، خروجی دقیقاً همان رفتار
 *   قدیمی (یک رسید Cash به مبلغ کل) است.
 */
export function buildInvoiceReceipts(
  input: BuildInvoiceReceiptsInput,
): BuildInvoiceReceiptsResult {
  const invoiceTotal = Number(input.finalPriceRial) || 0;
  const payment = input.payment;

  const baseClassification: RahkaranPaymentClassification = {
    strategy: 'cash_full',
    gateway: payment?.gateway ?? null,
    couponType: null,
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

  const classification: RahkaranPaymentClassification = {
    ...baseClassification,
    strategy: 'third_party_coupon',
    couponType: couponTypeFor(payment.gateway, input.couponTypes),
    couponAmountRial: couponAmount,
    cashAmountRial: Math.max(0, invoiceTotal - couponAmount),
    amountClamped: couponAmount !== Number(payment.amountRial),
  };

  const receipts: RahkaranInvoiceReceipt[] = [
    buildThirdPartyCouponReceipt({
      amount: couponAmount,
      couponType: classification.couponType as string,
      referenceNumber: payment.referenceNumber ?? '',
      description: couponDescription(payment, input.description),
    }),
  ];

  // سهم کیف پول داخلی / اعتبار باشگاه (و هر باقیماندهٔ دیگری) همچنان Cash
  const remainder = invoiceTotal - couponAmount;

  if (remainder > 0) {
    receipts.push(buildCashReceipt(remainder, input.description));
  }

  return { receipts, classification };
}
