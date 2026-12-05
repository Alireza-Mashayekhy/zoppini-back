import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Address } from 'src/address/entities/address.entity';
import { Category } from 'src/categories/entities/category.entity';
import { Role } from 'src/common/enum/role.enum';
import { City } from 'src/locations/entities/city.entity';
import { Province } from 'src/locations/entities/province.entity';
import { Order, OrderStatus } from 'src/order/entities/order.entity';
import { OrderItem } from 'src/order/entities/order-item';
import { Comment } from 'src/products/entities/comment.entity';
import { Product } from 'src/products/entities/product.entity';
import { Color } from 'src/products/entities/product-color.entity';
import { ProductColorImage } from 'src/products/entities/product-color-image.entity';
import { Size } from 'src/products/entities/product-size.entity';
import { Variant } from 'src/products/entities/variant.entity';
import { SmsService } from 'src/sms/sms.service';
import { User } from 'src/users/entities/user.entity';
import { Wallet } from 'src/wallet/entities/wallet.entity';
import {
  WalletTransaction,
  WalletTransactionDirection,
  WalletTransactionType,
} from 'src/wallet/entities/wallet-transaction.entity';
import { WalletService } from 'src/wallet/wallet.service';
import { DataSource, getMetadataArgsStorage } from 'typeorm';

import { ReturnDestination } from './entities/return-destination.entity';
import { ReturnItem } from './entities/return-item.entity';
import { ReturnItemImage } from './entities/return-item-image.entity';
import { ReturnNotification } from './entities/return-notification.entity';
import { ReturnRefund } from './entities/return-refund.entity';
import { ReturnRequest } from './entities/return-request.entity';
import { ReturnStatusHistory } from './entities/return-status-history.entity';
import { ReturnSmsService } from './return-sms.service';
import { ReturnStorageService } from './return-storage.service';
import {
  DEFAULT_RETURN_DESTINATION,
  ReturnNotificationStatus,
  ReturnReason,
  ReturnShippingMethod,
  ReturnSmsEvent,
  ReturnStatus,
  WALLET_RETURN_REFUND_DESCRIPTION_BASE,
} from './returns.enums';
import { ReturnsService } from './returns.service';

const VALID_JPEG = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
]);

const FULL_CHECKLIST = {
  unusedAndUnwashed: true,
  tagsAndLabelsIntact: true,
  originalPackagingIntact: true,
  noPhysicalDamageOrOdor: true,
  matchesSubmittedPhotos: true,
  claimedReasonVerified: true,
  skuAndVariantMatch: true,
};

describe('ReturnsService End-to-End Integration (Real SQL + Wallet Ledger + SMS)', () => {
  let dataSource: DataSource;
  let walletService: WalletService;
  let storageService: ReturnStorageService;
  let returnSmsService: ReturnSmsService;
  let returnsService: ReturnsService;
  let sendSmsMock: jest.Mock;
  let tempUploadsDir: string;

  let customer: User;
  let otherCustomer: User;
  let adminUser: User;
  let variantA: Variant;
  let variantB: Variant;

  beforeAll(() => {
    for (const col of getMetadataArgsStorage().columns) {
      if (col.options.type === 'longtext') {
        col.options.type = 'text';
      } else if (col.options.type === 'enum') {
        col.options.type = 'varchar';
      } else if (col.options.type === 'json') {
        col.options.type = 'simple-json';
      } else if (col.options.type === 'timestamp') {
        col.options.type = 'datetime';
      }
      if (typeof col.options.default === 'function') {
        const fnText = String(col.options.default);
        if (fnText.includes('CURRENT_TIMESTAMP(6)')) {
          col.options.default = () => 'CURRENT_TIMESTAMP';
        }
      }
      delete col.options.onUpdate;
      delete col.options.precision;
      if (col.options.type !== 'decimal') {
        delete col.options.scale;
      }
    }
  });

  beforeEach(async () => {
    tempUploadsDir = fs.mkdtempSync(
      path.join(os.tmpdir(), 'zoppini-returns-test-'),
    );
    process.env.RETURN_UPLOADS_DIR = tempUploadsDir;

    dataSource = new DataSource({
      type: 'sqljs',
      synchronize: true,
      entities: [
        User,
        Comment,
        Category,
        Product,
        ProductColorImage,
        Color,
        Size,
        Variant,
        Province,
        City,
        Address,
        Order,
        OrderItem,
        Wallet,
        WalletTransaction,
        ReturnDestination,
        ReturnRequest,
        ReturnItem,
        ReturnItemImage,
        ReturnStatusHistory,
        ReturnRefund,
        ReturnNotification,
      ],
    });
    await dataSource.initialize();

    sendSmsMock = jest.fn().mockResolvedValue({ success: true, message: 'OK' });
    const mockSmsService = {
      sendSms: sendSmsMock,
    } as unknown as SmsService;

    walletService = new WalletService(
      dataSource.getRepository(Wallet),
      dataSource.getRepository(WalletTransaction),
      dataSource,
    );
    storageService = new ReturnStorageService();
    returnSmsService = new ReturnSmsService(
      dataSource.getRepository(ReturnNotification),
      mockSmsService,
    );

    returnsService = new ReturnsService(
      dataSource.getRepository(ReturnRequest),
      dataSource.getRepository(ReturnItem),
      dataSource.getRepository(ReturnItemImage),
      dataSource.getRepository(ReturnDestination),
      dataSource.getRepository(ReturnStatusHistory),
      dataSource.getRepository(ReturnRefund),
      dataSource.getRepository(ReturnNotification),
      dataSource.getRepository(Order),
      dataSource.getRepository(User),
      walletService,
      storageService,
      returnSmsService,
      dataSource,
    );

    // Seed users + catalog
    const userRepo = dataSource.getRepository(User);
    customer = await userRepo.save(
      userRepo.create({
        fullName: 'علی رضایی',
        phone: '09121112233',
        password: 'hash',
        roles: [Role.User],
      }),
    );
    otherCustomer = await userRepo.save(
      userRepo.create({
        fullName: 'سارا محمدی',
        phone: '09129998877',
        password: 'hash',
        roles: [Role.User],
      }),
    );
    adminUser = await userRepo.save(
      userRepo.create({
        fullName: 'مدیر کنترل کیفی',
        phone: '09120000001',
        password: 'hash',
        roles: [Role.Admin],
      }),
    );

    const color = await dataSource
      .getRepository(Color)
      .save({ name: 'مشکی', hexCode: '#000000' });
    const size = await dataSource.getRepository(Size).save({ name: 'L' });
    const product = await dataSource.getRepository(Product).save({
      productCode: 'ZP-101',
      title: 'کاپشن مردانه زوپینی',
      slug: 'zoppini-jacket-101',
      image: 'jacket.jpg',
    });

    variantA = await dataSource.getRepository(Variant).save({
      productId: product.id,
      colorId: color.id,
      sizeId: size.id,
      price: 2_000_000,
      stock: 10,
      sku: 'ZP-101-BLK-L',
    });

    const sizeM = await dataSource.getRepository(Size).save({ name: 'M' });
    variantB = await dataSource.getRepository(Variant).save({
      productId: product.id,
      colorId: color.id,
      sizeId: sizeM.id,
      price: 1_000_000,
      stock: 10,
      sku: 'ZP-101-BLK-M',
    });
  });

  afterEach(async () => {
    if (dataSource?.isInitialized) {
      await dataSource.destroy();
    }
    fs.rmSync(tempUploadsDir, { recursive: true, force: true });
    delete process.env.RETURN_UPLOADS_DIR;
  });

  async function createPaidOrder(options?: {
    userId?: number;
    createdAt?: Date;
    status?: OrderStatus;
    itemAQuantity?: number;
    codeDiscount?: number;
    shippingCost?: number;
  }): Promise<Order> {
    const qtyA = options?.itemAQuantity ?? 2;
    const codeDiscount = options?.codeDiscount ?? 200_000;
    const shipping = options?.shippingCost ?? 85_000;
    const rawLineA = 2_000_000 * qtyA;
    const rawLineB = 1_000_000;
    const totalPrice = rawLineA + rawLineB;
    const finalPrice = totalPrice - codeDiscount + shipping;

    const orderRepo = dataSource.getRepository(Order);
    const saved = await orderRepo.save(
      orderRepo.create({
        orderNumber: `ORD-${Math.floor(Math.random() * 900000 + 100000)}`,
        user: { id: options?.userId ?? customer.id } as User,
        totalPrice,
        shippingCost: shipping,
        discount: codeDiscount,
        discountCode: codeDiscount > 0 ? 'OFF200' : null,
        finalPrice,
        status: options?.status ?? OrderStatus.DELIVERED,
        items: [
          Object.assign(new OrderItem(), {
            variantId: variantA.id,
            variant: variantA,
            quantity: qtyA,
            price: 2_000_000,
            originalPrice: 2_000_000,
            totalPrice: rawLineA,
          }),
          Object.assign(new OrderItem(), {
            variantId: variantB.id,
            variant: variantB,
            quantity: 1,
            price: 1_000_000,
            originalPrice: 1_000_000,
            totalPrice: rawLineB,
          }),
        ],
      }),
    );

    if (options?.createdAt) {
      await dataSource
        .createQueryBuilder()
        .update(Order)
        .set({ createdAt: options.createdAt })
        .where('id = :id', { id: saved.id })
        .execute();
    }

    return orderRepo.findOneOrFail({
      where: { id: saved.id },
      relations: { items: true },
    });
  }

  async function stagePhotoFor(userId: number, orderId?: number) {
    return returnsService.stageReturnImage(
      userId,
      {
        originalname: 'evidence.jpg',
        mimetype: 'image/jpeg',
        size: VALID_JPEG.length,
        buffer: VALID_JPEG,
      } as Express.Multer.File,
      { orderId },
    );
  }

  it('completes full lifecycle: return submission -> private image auth -> 5 SMS events -> 7-point partial inspection -> atomic wallet refund without mutating Order', async () => {
    const now = new Date('2026-12-05T12:00:00.000Z');
    const order = await createPaidOrder({
      createdAt: new Date('2026-12-02T12:00:00.000Z'),
      itemAQuantity: 2, // 4,000,000
      codeDiscount: 500_000, // across 4,000,000 + 1,000,000 = 5,000,000 (10% discount!) -> net goods = 4,500,000 (Line A = 3,600,000 => 1,800,000/unit; Line B = 900,000)
      shippingCost: 85_000, // finalPrice = 4,585,000 (shipping excluded!)
    });

    const originalOrderSnapshot = JSON.stringify(order);

    // 1. Check eligibility & seeded ZOPPINI Return Center
    const eligibility = await returnsService.getCustomerOrderReturnEligibility(
      customer.id,
      order.id,
      now,
    );
    expect(eligibility.window.isWithinWindow).toBe(true);
    expect(eligibility.config.destination.title).toBe(
      DEFAULT_RETURN_DESTINATION.title,
    );
    expect(eligibility.config.destination.postalBox).toBe('1145653154');

    const itemA = order.items.find(i => i.variantId === variantA.id)!;

    // 2. Stage private photo & test image access control
    const uploadedImg = await stagePhotoFor(customer.id, order.id);

    // Owner can read
    const ownerRead = await returnsService.readAuthorizedImage(uploadedImg.id, {
      id: customer.id,
      roles: [Role.User],
    });
    expect(ownerRead.buffer.equals(VALID_JPEG)).toBe(true);

    // Admin can read
    const adminRead = await returnsService.readAuthorizedImage(uploadedImg.id, {
      id: adminUser.id,
      roles: [Role.Admin],
    });
    expect(adminRead.sizeBytes).toBe(VALID_JPEG.length);

    // Unauthorized other customer CANNOT read private return image
    await expect(
      returnsService.readAuthorizedImage(uploadedImg.id, {
        id: otherCustomer.id,
        roles: [Role.User],
      }),
    ).rejects.toThrow(ForbiddenException);

    // 3. Submit Return Request for 2 units of Item A (idempotent key)
    const created = await returnsService.createReturnRequest(
      customer.id,
      {
        orderId: order.id,
        shippingMethod: ReturnShippingMethod.POSTAL_DELIVERY,
        idempotencyKey: 'idem-submit-1',
        items: [
          {
            orderItemId: itemA.id,
            quantity: 2,
            reason: ReturnReason.DEFECT_OR_DAMAGE,
            description: 'دوخت سرشانه یکی از کاپشن‌ها باز شده است.',
            imageIds: [uploadedImg.id],
          },
        ],
      },
      undefined,
      now,
    );

    expect(created.trackingCode).toMatch(/^ZRT-1405-\d{6}$/);
    expect(created.status).toBe(ReturnStatus.PENDING_REVIEW);
    expect(sendSmsMock).toHaveBeenCalledTimes(1); // SMS 1: RETURN_SUBMITTED

    // Duplicate retry with same idempotencyKey returns exact same request without duplicate SMS
    const retried = await returnsService.createReturnRequest(
      customer.id,
      {
        orderId: order.id,
        shippingMethod: ReturnShippingMethod.POSTAL_DELIVERY,
        idempotencyKey: 'idem-submit-1',
        items: [
          {
            orderItemId: itemA.id,
            quantity: 2,
            reason: ReturnReason.DEFECT_OR_DAMAGE,
            description: 'دوخت سرشانه یکی از کاپشن‌ها باز شده است.',
            imageIds: [uploadedImg.id],
          },
        ],
      },
      undefined,
      now,
    );
    expect(retried.id).toBe(created.id);
    expect(sendSmsMock).toHaveBeenCalledTimes(1);

    // Over-quantity submission on same itemA is now blocked because 2/2 are reserved!
    const extraImg = await stagePhotoFor(customer.id, order.id);
    await expect(
      returnsService.createReturnRequest(
        customer.id,
        {
          orderId: order.id,
          shippingMethod: ReturnShippingMethod.STANDARD_COURIER,
          items: [
            {
              orderItemId: itemA.id,
              quantity: 1,
              reason: ReturnReason.WRONG_SIZE,
              description: 'تلاش برای ثبت بیش از تعداد خریداری شده',
              imageIds: [extraImg.id],
            },
          ],
        },
        undefined,
        now,
      ),
    ).rejects.toThrow(BadRequestException);

    // 4. Admin workflow: UNDER_REVIEW (SMS 2) -> RETURN_APPROVED (SMS 3)
    await returnsService.updateStatusByAdmin(
      created.id,
      { status: ReturnStatus.UNDER_REVIEW },
      adminUser,
    );
    expect(sendSmsMock).toHaveBeenCalledTimes(2);

    await returnsService.updateStatusByAdmin(
      created.id,
      { status: ReturnStatus.RETURN_APPROVED },
      adminUser,
    );
    expect(sendSmsMock).toHaveBeenCalledTimes(3);

    // CRITICAL GUARD: Preliminary RETURN_APPROVED CANNOT trigger wallet refund!
    await expect(
      returnsService.executeWalletRefund(created.id, {}, adminUser),
    ).rejects.toThrow(BadRequestException);

    // 5. Parcel received -> Inspection in progress (still CANNOT refund before inspection!)
    await returnsService.updateStatusByAdmin(
      created.id,
      { status: ReturnStatus.RETURN_RECEIVED },
      adminUser,
    );
    await expect(
      returnsService.executeWalletRefund(created.id, {}, adminUser),
    ).rejects.toThrow(BadRequestException);

    await returnsService.updateStatusByAdmin(
      created.id,
      { status: ReturnStatus.INSPECTION_IN_PROGRESS },
      adminUser,
    );

    // 6. Submit 7-point inspection: accept 1 unit, reject 1 unit -> PARTIALLY_ACCEPTED
    const inspected = await returnsService.submitInspectionByAdmin(
      created.id,
      {
        summaryNote:
          'یک عدد سالم و دارای ایراد دوخت تایید شد؛ یک عدد تگ جدا شده داشت.',
        items: [
          {
            returnItemId: created.items[0].id,
            acceptedQuantity: 1,
            passed: true,
            checklist: {
              ...FULL_CHECKLIST,
              tagsAndLabelsIntact: false,
            },
            inspectorNote:
              'یک واحد فاقد لیبل اصلی بود و رد شد؛ یک واحد تایید شد.',
          },
        ],
      },
      adminUser,
    );

    expect(inspected.status).toBe(ReturnStatus.PARTIALLY_ACCEPTED);
    // Net unit paid price for Item A after 10% code discount = 1,800,000 Toman (shipping 85,000 excluded!)
    expect(inspected.approvedRefundAmount).toBe(1_800_000);
    expect(inspected.canRefundToWallet).toBe(true);

    // 7. Preview & Execute Atomic Wallet Refund
    const preview = await returnsService.getWalletRefundPreview(created.id);
    expect(preview.canExecuteRefund).toBe(true);
    expect(preview.refundAmount).toBe(1_800_000);
    expect(preview.currentWalletBalance).toBe(0);
    expect(preview.walletBalanceAfterRefund).toBe(1_800_000);

    const refunded = await returnsService.executeWalletRefund(
      created.id,
      { idempotencyKey: 'admin-refund-key-1', note: 'تایید مالی انبار' },
      adminUser,
    );

    expect(refunded.status).toBe(ReturnStatus.REFUND_COMPLETED);
    expect(refunded.refundedAmount).toBe(1_800_000);
    expect(refunded.canRefundToWallet).toBe(false);

    // Verify existing ZOPPINI Wallet & WalletTransaction ledger!
    const customerBalance = await walletService.getBalance(customer.id);
    expect(customerBalance).toBe(1_800_000);

    const walletHistory = await walletService.getTransactions(
      customer.id,
      1,
      10,
    );
    expect(walletHistory.data).toHaveLength(1);
    expect(walletHistory.data[0].type).toBe(WalletTransactionType.REFUND);
    expect(walletHistory.data[0].direction).toBe(
      WalletTransactionDirection.CREDIT,
    );
    expect(Number(walletHistory.data[0].amount)).toBe(1_800_000);
    expect(walletHistory.data[0].description).toContain(
      WALLET_RETURN_REFUND_DESCRIPTION_BASE,
    );

    // Verify SMS 5 (REFUND_COMPLETED) included refund amount and tracking code
    expect(sendSmsMock).toHaveBeenCalledTimes(4);
    const lastSmsArgs = sendSmsMock.mock.calls[3];
    expect(lastSmsArgs[0]).toBe(customer.phone);
    expect(lastSmsArgs[1]).toContain('1,800,000');
    expect(lastSmsArgs[1]).toContain(created.trackingCode);

    // 8. Duplicate refund click is strictly blocked & wallet is NOT credited twice!
    await expect(
      returnsService.executeWalletRefund(
        created.id,
        { idempotencyKey: 'different-key' },
        adminUser,
      ),
    ).rejects.toThrow(ConflictException);
    expect(await walletService.getBalance(customer.id)).toBe(1_800_000);

    // Same idempotency key is a safe no-op
    const idemRefund = await returnsService.executeWalletRefund(
      created.id,
      { idempotencyKey: 'admin-refund-key-1' },
      adminUser,
    );
    expect(idemRefund.status).toBe(ReturnStatus.REFUND_COMPLETED);
    expect(await walletService.getBalance(customer.id)).toBe(1_800_000);

    // 9. Verify original Order & OrderItem records were NEVER mutated!
    const reloadedOrder = await dataSource.getRepository(Order).findOneOrFail({
      where: { id: order.id },
      relations: { items: true },
    });
    expect(JSON.stringify(reloadedOrder)).toBe(originalOrderSnapshot);
  });

  it('blocks expired orders (> 7 days), unauthorized users, and releases reserved qty on preliminary rejection', async () => {
    const now = new Date('2026-12-15T12:00:00.000Z');
    const expiredOrder = await createPaidOrder({
      createdAt: new Date('2026-12-01T12:00:00.000Z'), // 14 days old
      itemAQuantity: 1,
    });

    const img = await stagePhotoFor(customer.id, expiredOrder.id);
    await expect(
      returnsService.createReturnRequest(
        customer.id,
        {
          orderId: expiredOrder.id,
          shippingMethod: ReturnShippingMethod.STANDARD_COURIER,
          items: [
            {
              orderItemId: expiredOrder.items[0].id,
              quantity: 1,
              reason: ReturnReason.WRONG_SIZE,
              description: 'سایز لباس برای من بزرگ است.',
              imageIds: [img.id],
            },
          ],
        },
        undefined,
        now,
      ),
    ).rejects.toThrow(BadRequestException);

    // Another user cannot view or return customer's order
    const recentOrder = await createPaidOrder({
      createdAt: new Date('2026-12-13T12:00:00.000Z'),
      itemAQuantity: 1,
    });
    await expect(
      returnsService.getCustomerOrderReturnEligibility(
        otherCustomer.id,
        recentOrder.id,
        now,
      ),
    ).rejects.toThrow(NotFoundException);

    // Submit valid return -> Reject preliminarily -> Reserved quantity is released -> Customer can submit again!
    const imgValid = await stagePhotoFor(customer.id, recentOrder.id);
    const firstReturn = await returnsService.createReturnRequest(
      customer.id,
      {
        orderId: recentOrder.id,
        shippingMethod: ReturnShippingMethod.STANDARD_COURIER,
        items: [
          {
            orderItemId: recentOrder.items[0].id,
            quantity: 1,
            reason: ReturnReason.MISMATCH_WITH_SPECIFICATION,
            description: 'تصویر اولیه تار بود.',
            imageIds: [imgValid.id],
          },
        ],
      },
      undefined,
      now,
    );

    await returnsService.updateStatusByAdmin(
      firstReturn.id,
      { status: ReturnStatus.UNDER_REVIEW },
      adminUser,
    );
    await returnsService.updateStatusByAdmin(
      firstReturn.id,
      {
        status: ReturnStatus.RETURN_REJECTED,
        rejectionReason:
          'تصویر ارسالی واضح نبود؛ لطفاً تصویر واضح بارگذاری کنید.',
      },
      adminUser,
    );

    // Verify quantity was released back to 1
    const eligAfterReject =
      await returnsService.getCustomerOrderReturnEligibility(
        customer.id,
        recentOrder.id,
        now,
      );
    const itemSummary = eligAfterReject.items.find(
      i => i.orderItemId === recentOrder.items[0].id,
    )!;
    expect(itemSummary.remainingReturnableQuantity).toBe(1);
    expect(itemSummary.canRequestReturn).toBe(true);
  });

  it('rolls back entire transaction if an error occurs mid-refund and never breaks when SMS gateway fails', async () => {
    const now = new Date('2026-12-05T10:00:00.000Z');
    // Force SMS gateway failure — must NOT block return submission or wallet refund!
    sendSmsMock.mockRejectedValue(new Error('SMS Provider Timeout'));

    const order = await createPaidOrder({
      createdAt: new Date('2026-12-04T10:00:00.000Z'),
      itemAQuantity: 1,
      codeDiscount: 0,
      shippingCost: 0,
    });
    const img = await stagePhotoFor(customer.id, order.id);

    const created = await returnsService.createReturnRequest(
      customer.id,
      {
        orderId: order.id,
        shippingMethod: ReturnShippingMethod.STANDARD_COURIER,
        items: [
          {
            orderItemId: order.items[0].id,
            quantity: 1,
            reason: ReturnReason.WRONG_ITEM_SENT,
            description: 'رنگ متفاوتی ارسال شده است.',
            imageIds: [img.id],
          },
        ],
      },
      undefined,
      now,
    );

    // Notification logged as FAILED without breaking submission
    const notif = await dataSource.getRepository(ReturnNotification).findOne({
      where: {
        returnRequestId: created.id,
        eventType: ReturnSmsEvent.RETURN_SUBMITTED,
      },
    });
    expect(notif?.status).toBe(ReturnNotificationStatus.FAILED);

    await returnsService.updateStatusByAdmin(
      created.id,
      { status: ReturnStatus.UNDER_REVIEW },
      adminUser,
    );
    await returnsService.updateStatusByAdmin(
      created.id,
      { status: ReturnStatus.RETURN_APPROVED },
      adminUser,
    );
    await returnsService.updateStatusByAdmin(
      created.id,
      { status: ReturnStatus.RETURN_RECEIVED },
      adminUser,
    );
    await returnsService.updateStatusByAdmin(
      created.id,
      { status: ReturnStatus.INSPECTION_IN_PROGRESS },
      adminUser,
    );
    await returnsService.submitInspectionByAdmin(
      created.id,
      {
        items: [
          {
            returnItemId: created.items[0].id,
            acceptedQuantity: 1,
            passed: true,
            checklist: FULL_CHECKLIST,
          },
        ],
      },
      adminUser,
    );

    // Simulate an unexpected DB write failure AFTER walletService.refundWallet runs inside the same transaction!
    const txSpy = jest
      .spyOn(dataSource, 'transaction')
      .mockImplementationOnce((cb: any) => {
        return dataSource
          .createQueryRunner()
          .manager.connection.transaction(innerManager => {
            const origInnerSave = innerManager.save.bind(innerManager);
            jest
              .spyOn(innerManager, 'save')
              .mockImplementation((entityOrTarget: any, maybeEntity?: any) => {
                if (entityOrTarget === ReturnRefund) {
                  return Promise.reject(
                    new Error('Simulated DB crash while saving ReturnRefund'),
                  );
                }
                return origInnerSave(entityOrTarget, maybeEntity);
              });
            return cb(innerManager);
          });
      });

    await expect(
      returnsService.executeWalletRefund(created.id, {}, adminUser),
    ).rejects.toThrow('Simulated DB crash while saving ReturnRefund');

    txSpy.mockRestore();

    // Verify ATOMIC ROLLBACK: Wallet balance MUST still be 0 and ReturnRequest MUST still be FINAL_RETURN_APPROVED!
    expect(await walletService.getBalance(customer.id)).toBe(0);
    const afterFailedRefund = await returnsService.getAdminReturnDetail(
      created.id,
    );
    expect(afterFailedRefund.status).toBe(ReturnStatus.FINAL_RETURN_APPROVED);

    // Now run executeWalletRefund normally (even while SMS is still failing!) -> succeeds atomically!
    const completed = await returnsService.executeWalletRefund(
      created.id,
      {},
      adminUser,
    );
    expect(completed.status).toBe(ReturnStatus.REFUND_COMPLETED);
    expect(await walletService.getBalance(customer.id)).toBe(2_000_000);
  });
});
