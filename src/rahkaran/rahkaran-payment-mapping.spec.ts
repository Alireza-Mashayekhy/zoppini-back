// src/rahkaran/rahkaran-payment-mapping.spec.ts
import { of } from 'rxjs';
import { Payment, PaymentGateway } from 'src/payment/entities/payment.entity';

import { RahkaranService } from './rahkaran.service';
import {
  buildInvoiceReceipts,
  DEFAULT_COUPON_TYPES,
  RahkaranGatewayPaymentInfo,
  RahkaranInvoiceReceipt,
  resolveCouponTypesFromEnv,
} from './rahkaran-payment-mapping';
import { RahkaranPaymentMappingService } from './rahkaran-payment-mapping.service';

/**
 * مبالغ مرجع: فاکتور ۱٬۲۵۰٬۰۰۰ تومان = ۱۲٬۵۰۰٬۰۰۰ ریال (همان سفارش spec
 * اصلی rahkaran.service.spec.ts برای مقایسه‌پذیری اعداد).
 */
const INVOICE_TOTAL_RIAL = 12_500_000;
const DESCRIPTION = 'Order ORD-12345678-1234';

function gatewayInfo(
  overrides: Partial<RahkaranGatewayPaymentInfo> & {
    gateway: PaymentGateway;
  },
): RahkaranGatewayPaymentInfo {
  return {
    amountRial: INVOICE_TOTAL_RIAL,
    referenceNumber: 'REF-123456',
    ...overrides,
  };
}

describe('buildInvoiceReceipts (payment method → Rahkaran receipt)', () => {
  it('maps SnappPay to ThirdPartyCoupon with coupon type 1 and the real transaction number', () => {
    const { receipts, classification } = buildInvoiceReceipts({
      finalPriceRial: INVOICE_TOTAL_RIAL,
      payment: gatewayInfo({ gateway: PaymentGateway.SNAPPAY }),
      couponTypes: DEFAULT_COUPON_TYPES,
      description: DESCRIPTION,
    });

    expect(receipts).toHaveLength(1);
    expect(receipts[0]).toEqual({
      key: 'ThirdPartyCoupon',
      amount: INVOICE_TOTAL_RIAL,
      attr: {
        couponType: '1',
        number: 'REF-123456',
        description: `خرید اعتباری اسنپ‌پی — ${DESCRIPTION}`,
      },
    });
    expect(classification.strategy).toBe('third_party_coupon');
    expect(classification.couponType).toBe('1');
    expect(classification.amountClamped).toBe(false);
  });

  it('maps DigiPay to ThirdPartyCoupon with coupon type 2 and the credit provider in the description', () => {
    const { receipts, classification } = buildInvoiceReceipts({
      finalPriceRial: INVOICE_TOTAL_RIAL,
      payment: gatewayInfo({
        gateway: PaymentGateway.DIGIPAY,
        creditProvider: 'فnama',
      }),
      couponTypes: DEFAULT_COUPON_TYPES,
      description: DESCRIPTION,
    });

    expect(receipts[0]).toMatchObject({
      key: 'ThirdPartyCoupon',
      amount: INVOICE_TOTAL_RIAL,
      attr: {
        couponType: '2',
        number: 'REF-123456',
      },
    });
    expect(receipts[0].attr.description).toContain('دیجی‌پی (فnama)');
    expect(classification.couponType).toBe('2');
  });

  it('maps Tara to ThirdPartyCoupon with coupon type 3', () => {
    const { receipts, classification } = buildInvoiceReceipts({
      finalPriceRial: INVOICE_TOTAL_RIAL,
      payment: gatewayInfo({ gateway: PaymentGateway.TARA }),
      couponTypes: DEFAULT_COUPON_TYPES,
      description: DESCRIPTION,
    });

    expect(receipts[0]).toMatchObject({
      key: 'ThirdPartyCoupon',
      attr: { couponType: '3', number: 'REF-123456' },
    });
    expect(classification.couponType).toBe('3');
  });

  it('keeps Zarinpal on the legacy full-cash receipt', () => {
    const { receipts, classification } = buildInvoiceReceipts({
      finalPriceRial: INVOICE_TOTAL_RIAL,
      payment: gatewayInfo({ gateway: PaymentGateway.ZARINPAL }),
      couponTypes: DEFAULT_COUPON_TYPES,
      description: DESCRIPTION,
    });

    expect(receipts).toEqual([
      {
        key: 'Cash',
        amount: INVOICE_TOTAL_RIAL,
        attr: { DESCRIPTION: DESCRIPTION },
      },
    ]);
    expect(classification.strategy).toBe('cash_full');
    expect(classification.cashAmountRial).toBe(INVOICE_TOTAL_RIAL);
  });

  it('keeps Mellat on the legacy full-cash receipt (bank gateway is not third-party credit)', () => {
    const { receipts } = buildInvoiceReceipts({
      finalPriceRial: INVOICE_TOTAL_RIAL,
      payment: gatewayInfo({ gateway: PaymentGateway.MELLAT }),
      couponTypes: DEFAULT_COUPON_TYPES,
      description: DESCRIPTION,
    });

    expect(receipts).toHaveLength(1);
    expect(receipts[0].key).toBe('Cash');
    expect(receipts[0].amount).toBe(INVOICE_TOTAL_RIAL);
  });

  it('falls back to the legacy full-cash receipt when the order has no successful gateway payment row (wallet/club-credit only)', () => {
    const { receipts, classification } = buildInvoiceReceipts({
      finalPriceRial: INVOICE_TOTAL_RIAL,
      payment: null,
      couponTypes: DEFAULT_COUPON_TYPES,
      description: DESCRIPTION,
    });

    expect(receipts).toEqual([
      {
        key: 'Cash',
        amount: INVOICE_TOTAL_RIAL,
        attr: { DESCRIPTION: DESCRIPTION },
      },
    ]);
    expect(classification.paymentRowFound).toBe(false);
    expect(classification.strategy).toBe('cash_full');
  });

  it('splits a mixed order: credit-provider share as ThirdPartyCoupon, wallet share as Cash, totals preserved', () => {
    // سفارش ترکیبی: ۸٬۰۰۰٬۰۰۰ ریال دیجی‌پی + ۴٬۵۰۰٬۰۰۰ ریال کیف پول/باشگاه
    const gatewayShare = 8_000_000;
    const walletShare = INVOICE_TOTAL_RIAL - gatewayShare;

    const { receipts, classification } = buildInvoiceReceipts({
      finalPriceRial: INVOICE_TOTAL_RIAL,
      payment: gatewayInfo({
        gateway: PaymentGateway.DIGIPAY,
        amountRial: gatewayShare,
      }),
      couponTypes: DEFAULT_COUPON_TYPES,
      description: DESCRIPTION,
    });

    expect(receipts).toHaveLength(2);
    expect(receipts[0]).toMatchObject({
      key: 'ThirdPartyCoupon',
      amount: gatewayShare,
      attr: { couponType: '2' },
    });
    expect(receipts[1]).toMatchObject({
      key: 'Cash',
      amount: walletShare,
    });

    const total = receipts.reduce((sum, r) => sum + r.amount, 0);
    expect(total).toBe(INVOICE_TOTAL_RIAL);
    expect(classification.couponAmountRial).toBe(gatewayShare);
    expect(classification.cashAmountRial).toBe(walletShare);
  });

  it('clamps an oversized gateway amount to the invoice total and never produces a negative cash receipt', () => {
    const { receipts, classification } = buildInvoiceReceipts({
      finalPriceRial: INVOICE_TOTAL_RIAL,
      payment: gatewayInfo({
        gateway: PaymentGateway.TARA,
        amountRial: INVOICE_TOTAL_RIAL + 500,
      }),
      couponTypes: DEFAULT_COUPON_TYPES,
      description: DESCRIPTION,
    });

    expect(receipts).toHaveLength(1);
    expect(receipts[0].amount).toBe(INVOICE_TOTAL_RIAL);
    expect(classification.amountClamped).toBe(true);
    expect(classification.cashAmountRial).toBe(0);
  });

  it('uses the env-provided coupon type value verbatim (ID or title) without inventing one', () => {
    const { receipts } = buildInvoiceReceipts({
      finalPriceRial: INVOICE_TOTAL_RIAL,
      payment: gatewayInfo({ gateway: PaymentGateway.SNAPPAY }),
      couponTypes: resolveCouponTypesFromEnv(() => 'کیف پول اسنپ پی'),
      description: DESCRIPTION,
    });

    expect(receipts[0].attr.couponType).toBe('کیف پول اسنپ پی');
  });

  it('defaults coupon types to the Rahkaran wallet IDs 1/2/3', () => {
    expect(resolveCouponTypesFromEnv()).toEqual({
      snappay: '1',
      digipay: '2',
      tara: '3',
    });
  });
});

describe('RahkaranPaymentMappingService', () => {
  const ORDER = {
    id: 42,
    orderNumber: 'ORD-12345678-1234',
    finalPrice: 1_250_000, // تومان
  };

  type PaymentRow = Partial<Payment> & {
    id: number;
    gateway: PaymentGateway;
  };

  function buildService(rows: PaymentRow[]): RahkaranPaymentMappingService {
    const repo = { find: jest.fn().mockResolvedValue(rows) } as any;
    const service = new RahkaranPaymentMappingService(repo);
    (service as any).logger = {
      log: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
      debug: jest.fn(),
    };

    return service;
  }

  afterEach(() => {
    delete process.env.RAHKARAN_PAYMENT_MAPPING_ENABLED;
    delete process.env.RAHKARAN_COUPON_TYPE_SNAPPAY;
  });

  it('resolves the successful snappay payment row into a ThirdPartyCoupon receipt', async () => {
    const service = buildService([
      {
        id: 7,
        orderId: ORDER.id,
        gateway: PaymentGateway.SNAPPAY,
        purpose: 'order' as any,
        status: 'success' as any,
        amount: 12_500_000,
        saleReferenceId: 'SNP-SETTLE-1',
        providerId: 'Z42TABC',
        refId: 'Z42TABC',
      },
    ]);

    const receipts = await service.resolveInvoiceReceipts(ORDER, {
      correlationId: 'rah-inv-test',
    });

    expect(receipts).toHaveLength(1);
    expect(receipts![0]).toMatchObject({
      key: 'ThirdPartyCoupon',
      amount: 12_500_000,
      attr: { couponType: '1', number: 'SNP-SETTLE-1' },
    });
  });

  it('resolves the newest successful payment row when several exist and still classifies correctly', async () => {
    const service = buildService([
      {
        id: 9,
        gateway: PaymentGateway.TARA,
        amount: 12_500_000,
        saleReferenceId: 'RRN-NEW',
      },
      {
        id: 3,
        gateway: PaymentGateway.TARA,
        amount: 12_500_000,
        saleReferenceId: 'RRN-OLD',
      },
    ]);

    const receipts = await service.resolveInvoiceReceipts(ORDER);

    expect(receipts![0].attr.number).toBe('RRN-NEW');
    expect(receipts![0].attr.couponType).toBe('3');
  });

  it('falls back through the reference chain (saleReferenceId → channelRefNumber → providerId → refId)', async () => {
    const service = buildService([
      {
        id: 5,
        gateway: PaymentGateway.TARA,
        amount: 12_500_000,
        channelRefNumber: 'CH-1',
        providerId: 'PROV-1',
        refId: 'REF-1',
      },
    ]);

    const receipts = await service.resolveInvoiceReceipts(ORDER);

    expect(receipts![0].attr.number).toBe('CH-1');
  });

  it('treats an order without a successful payment row (wallet-only) as legacy full cash', async () => {
    const service = buildService([]);

    const receipts = await service.resolveInvoiceReceipts(ORDER);

    expect(receipts).toEqual([
      {
        key: 'Cash',
        amount: 12_500_000,
        attr: { DESCRIPTION: `Order ${ORDER.orderNumber}` },
      },
    ]);
  });

  it('treats a zero-amount payment row as no gateway payment (legacy cash)', async () => {
    const service = buildService([
      {
        id: 11,
        gateway: PaymentGateway.DIGIPAY,
        amount: 0,
      },
    ]);

    const receipts = await service.resolveInvoiceReceipts(ORDER);

    expect(receipts).toHaveLength(1);
    expect(receipts![0].key).toBe('Cash');
  });

  it('returns undefined (legacy cash) when the mapping kill switch is off', async () => {
    process.env.RAHKARAN_PAYMENT_MAPPING_ENABLED = 'false';
    const service = buildService([
      {
        id: 13,
        gateway: PaymentGateway.SNAPPAY,
        amount: 12_500_000,
      },
    ]);

    const receipts = await service.resolveInvoiceReceipts(ORDER);

    expect(receipts).toBeUndefined();
    expect((service as any).paymentRepo.find).not.toHaveBeenCalled();
  });

  it('throws on repository errors so the order is never silently misclassified as cash', async () => {
    const repo = {
      find: jest.fn().mockRejectedValue(new Error('db down')),
    } as any;
    const service = new RahkaranPaymentMappingService(repo);
    (service as any).logger = {
      log: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    };

    await expect(service.resolveInvoiceReceipts(ORDER)).rejects.toThrow(
      'db down',
    );
  });

  it('propagates digipay metadata into the classification log payload', async () => {
    const service = buildService([
      {
        id: 17,
        gateway: PaymentGateway.DIGIPAY,
        amount: 12_500_000,
        saleReferenceId: 'TRK-9',
        creditProvider: 'فnama',
        digipayPurchaseType: 5,
        digipayPaymentGateway: 4,
      },
    ]);

    const receipts = await service.resolveInvoiceReceipts(ORDER);

    expect(receipts![0].attr.couponType).toBe('2');

    const loggedEvents = ((service as any).logger.log.mock.calls as unknown[][])
      .map(call => call[0])
      .filter(arg => typeof arg === 'string' && arg.includes('classification'))
      .map(arg => JSON.parse(arg as string));

    expect(loggedEvents[0]).toMatchObject({
      event: 'rahkaran.payment.classification',
      gateway: 'digipay',
      referenceNumber: 'TRK-9',
      couponType: '2',
      strategy: 'third_party_coupon',
    });
  });
});

describe('RahkaranService + payment mapping (SaveInvoice payload)', () => {
  const BASE_URL = 'https://rahkaran.test';

  const order = {
    id: 42,
    orderNumber: 'ORD-12345678-1234',
    finalPrice: 1_250_000,
    shippingCost: 0,
    user: { phone: '09120000000' },
    items: [
      {
        quantity: 2,
        price: 625_000,
        variant: { sku: 'SKU-1' },
      },
    ],
  };

  function buildRahkaranService(
    mappingService?: RahkaranPaymentMappingService,
  ): { service: RahkaranService; httpService: { request: jest.Mock } } {
    const configService = {
      get: (key: string) =>
        ({
          RAHKARAN_BASE_URL: BASE_URL,
          RAHKARAN_USERNAME: 'zoppini-user',
          RAHKARAN_PASSWORD: 'pw',
          RAHKARAN_MACHINE_NAME: 'MACHINE-1',
          RAHKARAN_AUTO_LOGIN: 'false',
        })[key],
    };

    const httpService = { request: jest.fn() };

    httpService.request.mockImplementation((config: any) => {
      const url: string = config.url;

      if (url.includes('/CustomerService.svc/customer?')) {
        return of({
          data: {
            result: [{ Id: 77, mobile: '09120000000' }],
            metadata: { isSuccessfull: true, errorMessage: null },
          },
          headers: {},
        });
      }

      if (url.includes('getProductByBarcode')) {
        return of({
          data: {
            result: {
              product: {
                productId: 501,
                RetailUnitRef: 2,
                unitRef: 1,
                fee: 6_250_000,
                productName: 'انگشتر',
              },
            },
            metadata: { isSuccessfull: true, errorMessage: null },
          },
          headers: {},
        });
      }

      if (url.includes('GetRemainingQuantityInfo')) {
        return of({
          data: {
            result: [
              {
                StoreID: 20,
                StoreName: 'خرده‌فروشی',
                RemainingQuantity: 3,
                RetailReserveQuantity: 0,
                InventoryReserveQuantity: 0,
                InventoryPhysicalQuantity: 3,
                AllowNegativeSales: false,
                MaxNegativeSales: null,
                AllowNegativeReserves: false,
                MaxNegativeReserves: null,
              },
            ],
            metadata: { isSuccessfull: true, errorMessage: null },
          },
          headers: {},
        });
      }

      if (url.includes('SaveInvoice')) {
        return of({
          data: {
            result: { id: 900, number: 'INV-900' },
            metadata: { isSuccessfull: true, errorMessage: null },
          },
          headers: {},
        });
      }

      return of({ data: {}, headers: {} });
    });

    const service = new RahkaranService(
      httpService as any,
      configService as any,
      {} as any,
      mappingService,
    );

    (service as any).state = {
      sessionId: 'sess-123',
      cookie: 'auth-cookie=value',
      cashRegister: {
        cashierId: 1,
        userId: 1,
        cashRegisterId: 10,
        cashierTitle: 'صندوق‌دار',
        cashRegisterTitle: 'صندوق',
        retailSessionId: 99,
        sessionNumber: '99',
        retailInteriorSectionId: null,
        retailInteriorSectionTitle: '',
        retailInteriorSectionType: 0,
        hasSupervisor: false,
        retailShopID: 5,
        kioskIP: null,
      },
      authenticatedAt: new Date(),
      lastTickAt: null,
    };

    return { service, httpService };
  }

  function stubMapping(
    receipts?: RahkaranInvoiceReceipt[],
  ): RahkaranPaymentMappingService {
    return {
      resolveInvoiceReceipts: jest.fn().mockResolvedValue(receipts),
    } as any;
  }

  function savePayload(httpService: { request: jest.Mock }): any {
    return httpService.request.mock.calls
      .map(call => call[0])
      .find(config => config.url.includes('SaveInvoice')).data;
  }

  it('sends the mapped ThirdPartyCoupon receipt for a snappay order', async () => {
    const mapped: RahkaranInvoiceReceipt[] = [
      {
        key: 'ThirdPartyCoupon',
        amount: 12_500_000,
        attr: {
          couponType: '1',
          number: 'SNP-1',
          description: 'خرید اعتباری اسنپ‌پی — Order ORD-12345678-1234',
        },
      },
    ];

    const { service, httpService } = buildRahkaranService(stubMapping(mapped));

    await service.syncOrderToRahkaran(order);

    const payload = savePayload(httpService);
    expect(payload.receipts).toEqual(mapped);
    expect(payload.payments).toEqual([]);
    expect(payload.receipts[0].amount).toBe(12_500_000);
  });

  it('sends a coupon + cash split whose amounts still sum to the invoice total', async () => {
    const mapped: RahkaranInvoiceReceipt[] = [
      {
        key: 'ThirdPartyCoupon',
        amount: 8_000_000,
        attr: { couponType: '2', number: 'DIGI-1', description: 'd' },
      },
      {
        key: 'Cash',
        amount: 4_500_000,
        attr: { DESCRIPTION: 'Order ORD-12345678-1234' },
      },
    ];

    const { service, httpService } = buildRahkaranService(stubMapping(mapped));

    await service.syncOrderToRahkaran(order);

    const payload = savePayload(httpService);
    const total = payload.receipts.reduce(
      (sum: number, r: any) => sum + r.amount,
      0,
    );
    expect(total).toBe(12_500_000);
  });

  it('refuses to post when mapped receipt amounts do not match the invoice total', async () => {
    const bad: RahkaranInvoiceReceipt[] = [
      {
        key: 'ThirdPartyCoupon',
        amount: 1,
        attr: { couponType: '1', number: 'X', description: 'd' },
      },
    ];

    const { service, httpService } = buildRahkaranService(stubMapping(bad));

    await expect(service.syncOrderToRahkaran(order)).rejects.toThrow(
      'همخوان نیست',
    );
    expect(
      httpService.request.mock.calls.some(call =>
        call[0].url.includes('SaveInvoice'),
      ),
    ).toBe(false);
  });

  it('keeps the legacy single Cash receipt when mapping returns undefined (kill switch / legacy callers)', async () => {
    const { service, httpService } = buildRahkaranService(
      stubMapping(undefined),
    );

    await service.syncOrderToRahkaran(order);

    const payload = savePayload(httpService);
    expect(payload.receipts).toEqual([
      {
        key: 'Cash',
        amount: 12_500_000,
        attr: { DESCRIPTION: 'Order ORD-12345678-1234' },
      },
    ]);
  });
});
