// src/rahkaran/rahkaran-payment-mapping.service.ts
import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  serializeError,
  structuredLog,
} from 'src/common/logging/structured-logger';
import {
  Payment,
  PaymentPurpose,
  PaymentStatus,
} from 'src/payment/entities/payment.entity';
import { In, Repository } from 'typeorm';

import {
  buildInvoiceReceipts,
  RahkaranGatewayPaymentInfo,
  RahkaranInvoiceReceipt,
  RahkaranPaymentClassification,
  resolveCouponTypesFromEnv,
} from './rahkaran-payment-mapping';

/**
 * حداقلِ داده‌ای که برای نگاشت پرداخت لازم است؛ هم Order کامل و هم
 * RahkaranSyncableOrder (مسیر scheduler/retry) این ساختار را برآورده می‌کنند.
 */
export interface RahkaranPaymentMappedOrder {
  id: number;
  orderNumber: string;
  finalPrice: number;
}

/**
 * تشخیص روش پرداخت سفارش از ردیف واقعی `payments` و ساخت رسیدهای
 * ThirdPartyCoupon / Cash برای فاکتور راهکاران.
 *
 * نقطه‌ای که اطلاعات روش پرداخت «گم» می‌شد همین‌جا بود: `syncPaidOrder` و
 * `syncOrderToRahkaran` فقط موجودیت Order را پاس می‌دادند و هیچ‌کس ستون
 * `gateway` و `saleReferenceId` ردیف `payments` را نگاه نمی‌کرد؛ در نتیجه
 * `createSalesInvoice` همه‌چیز را Cash می‌فرستاد.
 *
 * این سرویس همان رفتار قدیمی را برای زرین‌پال/ملت/سفارش بدون ردیف پرداخت
 * حفظ می‌کند و فقط برای درگاه‌های اعتباری رسید ThirdPartyCoupon می‌سازد.
 *
 * Kill switch عملیاتی: `RAHKARAN_PAYMENT_MAPPING_ENABLED=false` → دقیقاً
 * رفتار قبلی (Cash کامل) بدون نیاز به rollback کد.
 */
@Injectable()
export class RahkaranPaymentMappingService {
  private readonly logger = new Logger(RahkaranPaymentMappingService.name);

  constructor(
    @InjectRepository(Payment)
    private readonly paymentRepo: Repository<Payment>,
  ) {}

  /**
   * رسیدهای فاکتور را بر اساس پرداخت واقعی سفارش می‌سازد.
   *
   * خروجی `undefined` یعنی «نگاشت غیرفعال است؛ رفتار قدیمی Cash کامل» —
   * همین مقدار در هر خطای داخلی هم برگردانده می‌شود تا ثبت فاکتور مسدود
   * نشود (خطا لاگ می‌شود، نه بلعیده‌شدن بی‌صدا).
   */
  async resolveInvoiceReceipts(
    order: RahkaranPaymentMappedOrder,
    ctx?: { correlationId?: string; attempt?: number },
  ): Promise<RahkaranInvoiceReceipt[] | undefined> {
    if (!this.isEnabled()) {
      this.logger.log(
        structuredLog('rahkaran.payment.mapping_disabled', {
          correlationId: ctx?.correlationId,
          orderId: order.id,
          orderNumber: order.orderNumber,
          note: 'RAHKARAN_PAYMENT_MAPPING_ENABLED=false — رسید Cash قدیمی استفاده می‌شود.',
        }),
      );

      return undefined;
    }

    try {
      const payment = await this.findSuccessfulOrderPayment(order.id, ctx);

      const gatewayInfo = payment ? this.toGatewayPaymentInfo(payment) : null;

      const { receipts, classification } = buildInvoiceReceipts({
        finalPriceRial: Number(order.finalPrice) * 10,
        payment: gatewayInfo,
        couponTypes: resolveCouponTypesFromEnv(key => this.configValue(key)),
        description: `Order ${order.orderNumber}`,
      });

      this.logClassification(order, classification, ctx);

      if (classification.amountClamped) {
        this.logger.warn(
          structuredLog('rahkaran.payment.amount_clamped', {
            correlationId: ctx?.correlationId,
            orderId: order.id,
            orderNumber: order.orderNumber,
            gateway: classification.gateway,
            gatewayAmountRial: gatewayInfo?.amountRial ?? null,
            invoiceTotalRial: classification.invoiceTotalRial,
            note: 'مبلغ ردیف پرداخت از مبلغ فاکتور بزرگ‌تر بود؛ به سقف فاکتور محدود شد.',
          }),
        );
      }

      return receipts;
    } catch (error) {
      /*
       * نگاشتِ ناموفق نباید سفارش را به‌اشتباه Cash ثبت کند (خطای مالی
       * ماندگار). خطا به بالا پرتاب می‌شود تا مسیر ردیابی، تلاش را failed
       * کرده و scheduler بعد از رفع مشکل با طبقه‌بندی درست دوباره بفرستد.
       */
      this.logger.error(
        structuredLog('rahkaran.payment.mapping_failed', {
          correlationId: ctx?.correlationId,
          orderId: order.id,
          orderNumber: order.orderNumber,
          attempt: ctx?.attempt,
          error: serializeError(error),
        }),
      );

      throw error;
    }
  }

  /** ردیف پرداختِ موفقِ سفارش (purpose=order و وضعیت تأییدشده) را می‌یابد. */
  private async findSuccessfulOrderPayment(
    orderId: number,
    ctx?: { correlationId?: string },
  ): Promise<Payment | null> {
    /*
     * اسنپ‌پی روی مسیر موفق عمداً SUCCESS (بعد از settle) می‌گذارد و روی
     * verify VERIFIED؛ بقیهٔ درگاه‌ها SUCCESS می‌گذارند. SETTLED هم برای
     * سازگاری با داده‌های آینده پوشش داده می‌شود.
     */
    const candidates = await this.paymentRepo.find({
      where: {
        orderId,
        purpose: PaymentPurpose.ORDER,
        status: In([
          PaymentStatus.SUCCESS,
          PaymentStatus.VERIFIED,
          PaymentStatus.SETTLED,
        ]),
      },
      order: { id: 'DESC' },
    });

    if (!candidates.length) {
      this.logger.log(
        structuredLog('rahkaran.payment.no_payment_row', {
          correlationId: ctx?.correlationId,
          orderId,
          note: 'ردیف پرداخت موفق درگاهی پیدا نشد (مثلاً پرداخت کامل با کیف پول/اعتبار باشگاه) — رسید Cash قدیمی.',
        }),
      );

      return null;
    }

    if (candidates.length > 1) {
      this.logger.warn(
        structuredLog('rahkaran.payment.multiple_matches', {
          correlationId: ctx?.correlationId,
          orderId,
          matches: candidates.length,
          note: 'بیشتر از یک پرداخت موفق برای سفارش؛ جدیدترین ردیف ملاک است. لطفاً از نظر تطبیق بررسی شود.',
        }),
      );
    }

    const payment = candidates[0];

    if (!(Number(payment.amount) > 0)) {
      this.logger.warn(
        structuredLog('rahkaran.payment.zero_amount_row', {
          correlationId: ctx?.correlationId,
          orderId,
          paymentId: payment.id,
          gateway: payment.gateway,
          note: 'مبلغ ردیف پرداخت صفر است؛ مثل نبودِ ردیف پرداخت رفتار می‌شود.',
        }),
      );

      return null;
    }

    return payment;
  }

  /** ردیف Payment را به ساختار خالص نگاشت تبدیل می‌کند (با زنجیرهٔ fallback مرجع). */
  private toGatewayPaymentInfo(payment: Payment): RahkaranGatewayPaymentInfo {
    return {
      gateway: payment.gateway,
      amountRial: Number(payment.amount),
      referenceNumber: this.resolveReferenceNumber(payment),
      creditProvider: payment.creditProvider,
      digipayPurchaseType: payment.digipayPurchaseType,
      digipayPaymentGateway: payment.digipayPaymentGateway,
    };
  }

  /**
   * شمارهٔ تراکنش واقعی درگاه — هرگز مقدار تصادفی.
   *
   * ترتیب برتری: کد مرجع رسمی درگاه (saleReferenceId) → شمارهٔ کانال تارا →
   * شناسهٔ تیکت/تراکنش خودمان که درگاه آن را می‌شناسد (providerId) → refId.
   */
  private resolveReferenceNumber(payment: Payment): string | null {
    const candidates: Array<string | null | undefined> = [
      payment.saleReferenceId,
      payment.channelRefNumber,
      payment.providerId,
      payment.refId,
    ];

    for (const candidate of candidates) {
      const value = candidate?.toString().trim();

      if (value) {
        return value;
      }
    }

    return null;
  }

  private logClassification(
    order: RahkaranPaymentMappedOrder,
    classification: RahkaranPaymentClassification,
    ctx?: { correlationId?: string; attempt?: number },
  ): void {
    this.logger.log(
      structuredLog('rahkaran.payment.classification', {
        correlationId: ctx?.correlationId,
        orderId: order.id,
        orderNumber: order.orderNumber,
        attempt: ctx?.attempt,
        strategy: classification.strategy,
        gateway: classification.gateway,
        couponType: classification.couponType,
        couponAmountRial: classification.couponAmountRial,
        cashAmountRial: classification.cashAmountRial,
        invoiceTotalRial: classification.invoiceTotalRial,
        referenceNumber: classification.referenceNumber,
        amountClamped: classification.amountClamped,
        paymentRowFound: classification.paymentRowFound,
      }),
    );
  }

  private isEnabled(): boolean {
    return this.configValue('RAHKARAN_PAYMENT_MAPPING_ENABLED') !== 'false';
  }

  private configValue(key: string): string | undefined {
    // تزریق مستقیم ConfigService برای این کلاس لازم نیست؛ همان خواندن process.env
    // که dotenv در بوت NestJS پر می‌کند و تست‌پذیری ساده‌تر است.
    return process.env[key];
  }
}
