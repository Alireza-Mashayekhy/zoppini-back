import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { Role } from 'src/common/enum/role.enum';
import { Order } from 'src/order/entities/order.entity';
import { User } from 'src/users/entities/user.entity';
import { WalletService } from 'src/wallet/wallet.service';
import { DataSource, EntityManager, In, Repository } from 'typeorm';

import {
  AdminReturnsQueryDto,
  ExecuteWalletRefundDto,
  SubmitReturnInspectionDto,
  UpdateReturnDestinationDto,
  UpdateReturnStatusDto,
} from './dto/admin-returns.dto';
import { CreateReturnRequestDto } from './dto/create-return-request.dto';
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
  REFUND_ELIGIBLE_RETURN_STATUSES,
  RETURN_EXPIRED_MESSAGE_FA,
  RETURN_REASON_LABELS,
  RETURN_SHIPPING_METHOD_META,
  ReturnShippingMethod,
  ReturnSmsEvent,
  ReturnStatus,
  WALLET_RETURN_REFUND_DESCRIPTION_BASE,
} from './returns.enums';
import {
  computeOrderItemReturnQuantities,
  evaluateOrderReturnWindow,
  isOrderStatusEligibleForReturn,
} from './utils/return-eligibility.util';
import {
  allocateOrderLinesNetPaid,
  calculateCumulativeSliceAmount,
  calculateReturnRefund,
} from './utils/return-refund-calculator.util';
import {
  assertValidManualStatusTransition,
  getAllowedManualNextStatuses,
  validateAndResolveInspection,
} from './utils/return-state-machine.util';
import { formatReturnTrackingCode } from './utils/return-tracking-code.util';

export interface AuthenticatedActor {
  id: number;
  fullName?: string;
  phone?: string;
  roles?: string[];
}

@Injectable()
export class ReturnsService {
  private readonly logger = new Logger(ReturnsService.name);

  constructor(
    @InjectRepository(ReturnRequest)
    private readonly returnRequestRepo: Repository<ReturnRequest>,
    @InjectRepository(ReturnItem)
    private readonly returnItemRepo: Repository<ReturnItem>,
    @InjectRepository(ReturnItemImage)
    private readonly returnImageRepo: Repository<ReturnItemImage>,
    @InjectRepository(ReturnDestination)
    private readonly destinationRepo: Repository<ReturnDestination>,
    @InjectRepository(ReturnStatusHistory)
    private readonly historyRepo: Repository<ReturnStatusHistory>,
    @InjectRepository(ReturnRefund)
    private readonly refundRepo: Repository<ReturnRefund>,
    @InjectRepository(ReturnNotification)
    private readonly notificationRepo: Repository<ReturnNotification>,
    @InjectRepository(Order)
    private readonly orderRepo: Repository<Order>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    private readonly walletService: WalletService,
    private readonly storageService: ReturnStorageService,
    private readonly returnSmsService: ReturnSmsService,
    private readonly dataSource: DataSource,
  ) {}

  private supportsPessimisticLock(manager: EntityManager): boolean {
    return manager.connection?.options?.type === 'mysql';
  }

  // =========================================================
  // مقصد مرجوعی (قابل‌پیکربندی، بدون هاردکد در فرانت‌اند)
  // =========================================================

  async ensureDefaultDestination(
    manager?: EntityManager,
  ): Promise<ReturnDestination> {
    const repo = manager
      ? manager.getRepository(ReturnDestination)
      : this.destinationRepo;

    const existingActive = await repo.findOne({
      where: { isActive: true },
      order: { isDefault: 'DESC', id: 'ASC' },
    });

    if (existingActive) {
      return existingActive;
    }

    const existingByCode = await repo.findOne({
      where: { code: DEFAULT_RETURN_DESTINATION.code },
    });

    if (existingByCode) {
      existingByCode.isActive = true;
      existingByCode.isDefault = true;
      return repo.save(existingByCode);
    }

    const seeded = repo.create({
      code: DEFAULT_RETURN_DESTINATION.code,
      title: DEFAULT_RETURN_DESTINATION.title,
      address: DEFAULT_RETURN_DESTINATION.address,
      postalBox: DEFAULT_RETURN_DESTINATION.postalBox,
      isActive: true,
      isDefault: true,
    });

    try {
      return await repo.save(seeded);
    } catch {
      const fallback = await repo.findOne({
        where: { code: DEFAULT_RETURN_DESTINATION.code },
      });
      if (fallback) return fallback;
      throw new BadRequestException('خطا در بارگذاری مرکز مرجوعی زوپینی.');
    }
  }

  async getReturnConfiguration() {
    const destination = await this.ensureDefaultDestination();
    return {
      destination: {
        id: destination.id,
        code: destination.code,
        title: destination.title,
        address: destination.address,
        postalBox: destination.postalBox,
      },
      shippingMethods: [
        {
          value: ReturnShippingMethod.STANDARD_COURIER,
          ...RETURN_SHIPPING_METHOD_META[ReturnShippingMethod.STANDARD_COURIER],
        },
        {
          value: ReturnShippingMethod.POSTAL_DELIVERY,
          ...RETURN_SHIPPING_METHOD_META[ReturnShippingMethod.POSTAL_DELIVERY],
        },
      ],
      reasons: Object.entries(RETURN_REASON_LABELS).map(([value, label]) => ({
        value,
        label,
      })),
    };
  }

  async listDestinationsForAdmin(): Promise<ReturnDestination[]> {
    await this.ensureDefaultDestination();
    return this.destinationRepo.find({
      order: { isDefault: 'DESC', id: 'ASC' },
    });
  }

  async updateDestinationByAdmin(
    id: number,
    dto: UpdateReturnDestinationDto,
  ): Promise<ReturnDestination> {
    const destination = await this.destinationRepo.findOne({ where: { id } });
    if (!destination) {
      throw new NotFoundException('مرکز مرجوعی یافت نشد.');
    }

    if (dto.title !== undefined) destination.title = dto.title;
    if (dto.address !== undefined) destination.address = dto.address;
    if (dto.postalBox !== undefined) destination.postalBox = dto.postalBox;
    if (dto.isActive !== undefined) destination.isActive = dto.isActive;

    return this.destinationRepo.save(destination);
  }

  // =========================================================
  // محاسبه صلاحیت ۷ روزه و تعداد قابل مرجوعی سفارش‌های مشتری
  // =========================================================

  async getCustomerOrdersReturnSummary(
    userId: number,
    orderIds?: number[],
    now: Date = new Date(),
  ) {
    const cleanIds = (orderIds ?? []).filter(
      id => Number.isInteger(id) && id > 0,
    );

    const orders = await this.orderRepo.find({
      where: {
        user: { id: userId },
        ...(cleanIds.length ? { id: In(cleanIds) } : {}),
      },
      relations: {
        items: {
          variant: {
            product: true,
            color: true,
            size: true,
          },
        },
      },
      order: { createdAt: 'DESC' },
    });

    if (!orders.length) {
      return { orders: {} };
    }

    const loadedOrderIds = orders.map(o => o.id);
    const returnItems = await this.returnItemRepo.find({
      where: {
        returnRequest: {
          orderId: In(loadedOrderIds),
          userId,
        },
      },
      relations: {
        returnRequest: true,
      },
    });

    const itemsByOrderItemId = new Map<number, ReturnItem[]>();
    for (const ri of returnItems) {
      const list = itemsByOrderItemId.get(ri.orderItemId) ?? [];
      list.push(ri);
      itemsByOrderItemId.set(ri.orderItemId, list);
    }

    const summaryByOrderId: Record<number, any> = {};

    for (const order of orders) {
      summaryByOrderId[order.id] = this.buildOrderEligibilityPayload(
        order,
        itemsByOrderItemId,
        now,
      );
    }

    return { orders: summaryByOrderId };
  }

  async getCustomerOrderReturnEligibility(
    userId: number,
    orderId: number,
    now: Date = new Date(),
  ) {
    const order = await this.orderRepo.findOne({
      where: { id: orderId, user: { id: userId } },
      relations: {
        items: {
          variant: {
            product: true,
            color: true,
            size: true,
          },
        },
      },
    });

    if (!order) {
      throw new NotFoundException('سفارش یافت نشد.');
    }

    const returnItems = await this.returnItemRepo.find({
      where: {
        returnRequest: {
          orderId: order.id,
          userId,
        },
      },
      relations: {
        returnRequest: true,
      },
    });

    const itemsByOrderItemId = new Map<number, ReturnItem[]>();
    for (const ri of returnItems) {
      const list = itemsByOrderItemId.get(ri.orderItemId) ?? [];
      list.push(ri);
      itemsByOrderItemId.set(ri.orderItemId, list);
    }

    const config = await this.getReturnConfiguration();
    const eligibility = this.buildOrderEligibilityPayload(
      order,
      itemsByOrderItemId,
      now,
    );

    return {
      ...eligibility,
      config,
    };
  }

  private buildOrderEligibilityPayload(
    order: Order,
    itemsByOrderItemId: Map<number, ReturnItem[]>,
    now: Date,
  ) {
    const statusEligible = isOrderStatusEligibleForReturn(order.status);
    const window = evaluateOrderReturnWindow(order.createdAt, now);
    const lineAllocations = allocateOrderLinesNetPaid({
      finalPrice: Number(order.finalPrice ?? 0),
      shippingCost: Number(order.shippingCost ?? 0),
      items: (order.items ?? []).map(i => ({
        id: i.id,
        quantity: i.quantity,
        price: Number(i.price ?? 0),
        originalPrice:
          i.originalPrice !== null && i.originalPrice !== undefined
            ? Number(i.originalPrice)
            : null,
        totalPrice: Number(i.totalPrice ?? 0),
        isPromotionReward: Boolean(i.isPromotionReward),
      })),
    });

    const items = (order.items ?? []).map(orderItem => {
      const relatedRows = itemsByOrderItemId.get(orderItem.id) ?? [];
      const qtySummary = computeOrderItemReturnQuantities(
        orderItem.quantity,
        relatedRows.map(ri => ({
          returnRequestId: ri.returnRequest.id,
          trackingCode: ri.returnRequest.trackingCode,
          status: ri.returnRequest.status,
          requestedQuantity: ri.requestedQuantity,
          acceptedQuantity: ri.acceptedQuantity,
          rejectedQuantity: ri.rejectedQuantity,
          createdAt: ri.returnRequest.createdAt,
        })),
      );

      const allocation = lineAllocations.get(orderItem.id);
      const canRequestReturn =
        statusEligible &&
        window.isWithinWindow &&
        qtySummary.remainingReturnableQuantity > 0;

      return {
        orderItemId: orderItem.id,
        productId: orderItem.variant?.product?.id ?? null,
        variantId: orderItem.variant?.id ?? orderItem.variantId ?? null,
        productTitle: orderItem.variant?.product?.title ?? 'کالای سفارش',
        productCode: orderItem.variant?.product?.productCode ?? null,
        variantSku: orderItem.variant?.sku ?? null,
        colorName: orderItem.variant?.color?.name ?? null,
        colorCode: orderItem.variant?.color?.hexCode ?? null,
        sizeName: orderItem.variant?.size?.name ?? null,
        productImage: orderItem.variant?.product?.image ?? null,
        unitOriginalPrice:
          allocation?.unitOriginalPrice ??
          Math.round(Number(orderItem.originalPrice ?? orderItem.price ?? 0)),
        unitPaidPrice:
          allocation?.effectiveUnitPaidPrice ??
          Math.round(Number(orderItem.price ?? 0)),
        lineNetPaidTotal:
          allocation?.effectiveLinePaidTotal ??
          Math.round(Number(orderItem.totalPrice ?? 0)),
        isPromotionReward: Boolean(orderItem.isPromotionReward),
        ...qtySummary,
        canRequestReturn,
      };
    });

    const hasAnyEligibleItem = items.some(item => item.canRequestReturn);

    return {
      orderId: order.id,
      orderNumber: order.orderNumber,
      orderStatus: order.status,
      orderCreatedAt:
        order.createdAt instanceof Date
          ? order.createdAt.toISOString()
          : new Date(order.createdAt).toISOString(),
      finalPrice: Math.round(Number(order.finalPrice ?? 0)),
      shippingCost: Math.round(Number(order.shippingCost ?? 0)),
      isOrderStatusEligible: statusEligible,
      window,
      hasAnyEligibleItem,
      items,
    };
  }

  // =========================================================
  // بارگذاری و دسترسی امن تصاویر خصوصی مرجوعی
  // =========================================================

  async stageReturnImage(
    userId: number,
    file: Express.Multer.File,
    context?: { orderId?: number; orderItemId?: number },
  ) {
    if (context?.orderId) {
      const ownsOrder = await this.orderRepo.exists({
        where: { id: context.orderId, user: { id: userId } },
      });
      if (!ownsOrder) {
        throw new ForbiddenException('دسترسی به این سفارش مجاز نیست.');
      }
    }

    const saved = this.storageService.savePrivateImage(file);

    const entity = this.returnImageRepo.create({
      returnItemId: null,
      uploadedByUserId: userId,
      orderId: context?.orderId ?? null,
      orderItemId: context?.orderItemId ?? null,
      storageKey: saved.storageKey,
      originalName: saved.sanitizedOriginalName,
      mimeType: saved.mimeType,
      sizeBytes: saved.sizeBytes,
    });

    const persisted = await this.returnImageRepo.save(entity);

    return {
      id: persisted.id,
      originalName: persisted.originalName,
      mimeType: persisted.mimeType,
      sizeBytes: persisted.sizeBytes,
      url: `/returns/images/${persisted.id}`,
      createdAt: persisted.createdAt,
    };
  }

  async deleteStagedImage(userId: number, imageId: number) {
    const image = await this.returnImageRepo.findOne({
      where: { id: imageId },
    });

    if (!image || image.uploadedByUserId !== userId) {
      throw new NotFoundException('تصویر مورد نظر یافت نشد.');
    }

    if (image.returnItemId !== null) {
      throw new BadRequestException(
        'تصویر ثبت‌شده روی درخواست مرجوعی قابل حذف نیست.',
      );
    }

    await this.returnImageRepo.remove(image);
    this.storageService.deletePrivateImage(image.storageKey);

    return { deleted: true, id: imageId };
  }

  async readAuthorizedImage(imageId: number, actor: AuthenticatedActor) {
    const image = await this.returnImageRepo.findOne({
      where: { id: imageId },
      relations: {
        returnItem: {
          returnRequest: true,
        },
      },
    });

    if (!image) {
      throw new NotFoundException('تصویر مرجوعی یافت نشد.');
    }

    const isAdmin = Boolean(actor.roles?.includes(Role.Admin));
    const isOwner =
      image.uploadedByUserId === actor.id ||
      image.returnItem?.returnRequest?.userId === actor.id;

    if (!isAdmin && !isOwner) {
      throw new ForbiddenException(
        'شما مجاز به دسترسی به تصاویر خصوصی این مرجوعی نیستید.',
      );
    }

    const buffer = this.storageService.readPrivateImageBuffer(image.storageKey);

    return {
      buffer,
      mimeType: image.mimeType,
      originalName: image.originalName,
      sizeBytes: image.sizeBytes,
    };
  }

  // =========================================================
  // ثبت نهایی درخواست مرجوعی مشتری (اتمیک + ضدتکرار)
  // =========================================================

  async createReturnRequest(
    userId: number,
    dto: CreateReturnRequestDto,
    headerIdempotencyKey?: string,
    now: Date = new Date(),
  ) {
    const rawKey = (headerIdempotencyKey ?? dto.idempotencyKey ?? '').trim();
    const idempotencyKey = rawKey ? `${userId}:${rawKey}`.slice(0, 120) : null;

    if (idempotencyKey) {
      const existing = await this.returnRequestRepo.findOne({
        where: { idempotencyKey, userId },
      });
      if (existing) {
        return this.getCustomerReturnDetail(userId, existing.id);
      }
    }

    // جلوگیری از تکرار یک orderItemId در یک درخواست
    const seenOrderItems = new Set<number>();
    const seenImageIds = new Set<number>();
    for (const item of dto.items) {
      if (seenOrderItems.has(item.orderItemId)) {
        throw new BadRequestException(
          'هر ردیف سفارش فقط یک‌بار می‌تواند در فرم مرجوعی انتخاب شود.',
        );
      }
      seenOrderItems.add(item.orderItemId);

      const trimmedDesc = (item.description ?? '').trim();
      if (trimmedDesc.length < 5 || trimmedDesc.length > 2000) {
        throw new BadRequestException(
          'توضیحات تکمیلی هر کالا باید بین ۵ تا ۲۰۰۰ کاراکتر مفید باشد.',
        );
      }

      if (!item.imageIds?.length) {
        throw new BadRequestException(
          'بارگذاری حداقل یک تصویر برای هر کالای انتخابی الزامی است.',
        );
      }

      for (const imgId of item.imageIds) {
        if (seenImageIds.has(imgId)) {
          throw new BadRequestException(
            'هر تصویر بارگذاری‌شده فقط به یک ردیف مرجوعی قابل اختصاص است.',
          );
        }
        seenImageIds.add(imgId);
      }
    }

    type CreatedTxResult = {
      requestId: number;
      smsContext: {
        phone: string | null;
        customerName: string | null;
        orderNumber: string;
        trackingCode: string;
      } | null;
    };

    let txResult: CreatedTxResult;

    try {
      txResult = await this.dataSource.transaction(
        async (manager): Promise<CreatedTxResult> => {
          if (idempotencyKey) {
            const dup = await manager.findOne(ReturnRequest, {
              where: { idempotencyKey, userId },
            });
            if (dup) {
              return { requestId: dup.id, smsContext: null };
            }
          }

          const useLock = this.supportsPessimisticLock(manager);

          // ۱. قفل رکورد سفارش جهت جلوگیری از ارسال همزمان بیش از سقف مجاز
          const lockedOrder = await manager.findOne(Order, {
            where: { id: dto.orderId, user: { id: userId } },
            ...(useLock
              ? { lock: { mode: 'pessimistic_write' as const } }
              : {}),
          });

          if (!lockedOrder) {
            throw new NotFoundException('سفارش یافت نشد.');
          }

          const order = await manager.findOne(Order, {
            where: { id: lockedOrder.id },
            relations: {
              user: true,
              items: {
                variant: {
                  product: true,
                  color: true,
                  size: true,
                },
              },
            },
          });

          if (!order) {
            throw new NotFoundException('سفارش یافت نشد.');
          }

          if (!isOrderStatusEligibleForReturn(order.status)) {
            throw new BadRequestException(
              'ثبت درخواست مرجوعی فقط برای سفارش‌های پرداخت‌شده امکان‌پذیر است.',
            );
          }

          const window = evaluateOrderReturnWindow(order.createdAt, now);
          if (!window.isWithinWindow) {
            throw new BadRequestException(RETURN_EXPIRED_MESSAGE_FA);
          }

          // ۲. بررسی موجودی قابل مرجوعی هر ردیف در لحظه تراکنش
          const existingReturnItems = await manager.find(ReturnItem, {
            where: {
              returnRequest: {
                orderId: order.id,
              },
            },
            relations: {
              returnRequest: true,
            },
          });

          const existingByOrderItemId = new Map<number, ReturnItem[]>();
          for (const ri of existingReturnItems) {
            const arr = existingByOrderItemId.get(ri.orderItemId) ?? [];
            arr.push(ri);
            existingByOrderItemId.set(ri.orderItemId, arr);
          }

          const orderItemsMap = new Map(
            (order.items ?? []).map(oi => [oi.id, oi]),
          );

          const lineAllocations = allocateOrderLinesNetPaid({
            finalPrice: Number(order.finalPrice ?? 0),
            shippingCost: Number(order.shippingCost ?? 0),
            items: (order.items ?? []).map(i => ({
              id: i.id,
              quantity: i.quantity,
              price: Number(i.price ?? 0),
              originalPrice:
                i.originalPrice !== null && i.originalPrice !== undefined
                  ? Number(i.originalPrice)
                  : null,
              totalPrice: Number(i.totalPrice ?? 0),
              isPromotionReward: Boolean(i.isPromotionReward),
            })),
          });

          // ۳. بررسی مالکیت و آزاد بودن تمام تصاویر ارسالی
          const allImageIds = [...seenImageIds];
          const stagedImages = await manager.find(ReturnItemImage, {
            where: { id: In(allImageIds) },
          });

          if (stagedImages.length !== allImageIds.length) {
            throw new BadRequestException(
              'یک یا چند تصویر بارگذاری‌شده یافت نشد. لطفاً تصاویر را مجدداً بارگذاری کنید.',
            );
          }

          const imageById = new Map(stagedImages.map(img => [img.id, img]));
          for (const img of stagedImages) {
            if (img.uploadedByUserId !== userId) {
              throw new ForbiddenException(
                'استفاده از تصویر متعلق به کاربر دیگر مجاز نیست.',
              );
            }
            if (img.returnItemId !== null) {
              throw new BadRequestException(
                'یکی از تصاویر انتخابی قبلاً در درخواست مرجوعی دیگری ثبت شده است.',
              );
            }
          }

          // ۴. مقصد مرجوعی فعال
          let destination: ReturnDestination | null = null;
          if (dto.destinationId) {
            destination = await manager.findOne(ReturnDestination, {
              where: { id: dto.destinationId, isActive: true },
            });
            if (!destination) {
              throw new BadRequestException(
                'مرکز مرجوعی انتخاب‌شده معتبر نیست.',
              );
            }
          } else {
            destination = await this.ensureDefaultDestination(manager);
          }

          let totalRequestedEstimate = 0;

          const preparedItems: Array<{
            dtoItem: (typeof dto.items)[number];
            orderItem: NonNullable<Order['items']>[number];
            unitOriginalPrice: number;
            unitPaidPrice: number;
            lineNetPaidTotal: number;
          }> = [];

          for (const dtoItem of dto.items) {
            const orderItem = orderItemsMap.get(dtoItem.orderItemId);
            if (!orderItem) {
              throw new BadRequestException(
                'کالای انتخاب‌شده متعلق به این سفارش نیست.',
              );
            }

            const related = existingByOrderItemId.get(orderItem.id) ?? [];
            const qtySummary = computeOrderItemReturnQuantities(
              orderItem.quantity,
              related.map(ri => ({
                returnRequestId: ri.returnRequest.id,
                trackingCode: ri.returnRequest.trackingCode,
                status: ri.returnRequest.status,
                requestedQuantity: ri.requestedQuantity,
                acceptedQuantity: ri.acceptedQuantity,
                rejectedQuantity: ri.rejectedQuantity,
                createdAt: ri.returnRequest.createdAt,
              })),
            );

            if (qtySummary.remainingReturnableQuantity <= 0) {
              throw new BadRequestException(
                `برای کالای «${orderItem.variant?.product?.title ?? orderItem.id}» ظرفیت قابل مرجوعی باقی نمانده است.`,
              );
            }

            if (dtoItem.quantity > qtySummary.remainingReturnableQuantity) {
              throw new BadRequestException(
                `حداکثر تعداد قابل مرجوعی برای کالای «${orderItem.variant?.product?.title ?? orderItem.id}» برابر ${qtySummary.remainingReturnableQuantity} عدد است.`,
              );
            }

            const allocation = lineAllocations.get(orderItem.id);
            const lineNetPaidTotal =
              allocation?.effectiveLinePaidTotal ??
              Math.round(Number(orderItem.totalPrice ?? 0));
            const unitOriginalPrice =
              allocation?.unitOriginalPrice ??
              Math.round(
                Number(orderItem.originalPrice ?? orderItem.price ?? 0),
              );
            const unitPaidPrice =
              allocation?.effectiveUnitPaidPrice ??
              Math.round(Number(orderItem.price ?? 0));

            const alreadyCommittedUnits =
              qtySummary.returnedQuantity + qtySummary.pendingQuantity;
            const itemEstimate = calculateCumulativeSliceAmount(
              lineNetPaidTotal,
              orderItem.quantity,
              alreadyCommittedUnits,
              dtoItem.quantity,
            );
            totalRequestedEstimate += itemEstimate;

            preparedItems.push({
              dtoItem,
              orderItem,
              unitOriginalPrice,
              unitPaidPrice,
              lineNetPaidTotal,
            });
          }

          // ۵. ثبت رکورد اصلی درخواست مرجوعی و تولید کد رهگیری یکتا و تغییرناپذیر
          const tempTracking = `TMP-${randomUUID().slice(0, 18)}`;
          const requestEntity = manager.create(ReturnRequest, {
            trackingCode: tempTracking,
            orderId: order.id,
            orderNumber: order.orderNumber,
            userId,
            idempotencyKey,
            status: ReturnStatus.PENDING_REVIEW,
            shippingMethod: dto.shippingMethod,
            destinationId: destination.id,
            destinationTitle: destination.title,
            destinationAddress: destination.address,
            destinationPostalBox: destination.postalBox,
            requestedRefundEstimate: totalRequestedEstimate,
            approvedRefundAmount: 0,
            refundedAmount: 0,
          });

          const savedRequest = await manager.save(ReturnRequest, requestEntity);
          const finalTrackingCode = formatReturnTrackingCode(
            savedRequest.id,
            now,
          );
          savedRequest.trackingCode = finalTrackingCode;
          await manager.save(ReturnRequest, savedRequest);

          // ۶. ثبت ردیف‌های مرجوعی (اسنپ‌شات تاریخی بدون تغییر روی رکورد سفارش اصلی)
          for (const prepared of preparedItems) {
            const { dtoItem, orderItem } = prepared;
            const returnItemEntity = manager.create(ReturnItem, {
              returnRequestId: savedRequest.id,
              orderItemId: orderItem.id,
              productId: orderItem.variant?.product?.id ?? null,
              variantId: orderItem.variant?.id ?? orderItem.variantId ?? null,
              productTitle: orderItem.variant?.product?.title ?? 'کالای سفارش',
              productCode: orderItem.variant?.product?.productCode ?? null,
              variantSku: orderItem.variant?.sku ?? null,
              colorName: orderItem.variant?.color?.name ?? null,
              colorCode: orderItem.variant?.color?.hexCode ?? null,
              sizeName: orderItem.variant?.size?.name ?? null,
              productImage: orderItem.variant?.product?.image ?? null,
              purchasedQuantity: orderItem.quantity,
              requestedQuantity: dtoItem.quantity,
              acceptedQuantity: null,
              rejectedQuantity: null,
              unitOriginalPrice: prepared.unitOriginalPrice,
              unitPaidPrice: prepared.unitPaidPrice,
              lineNetPaidTotal: prepared.lineNetPaidTotal,
              approvedRefundAmount: 0,
              reason: dtoItem.reason,
              description: dtoItem.description.trim(),
            });

            const savedItem = await manager.save(ReturnItem, returnItemEntity);

            for (const imgId of dtoItem.imageIds) {
              const img = imageById.get(imgId)!;
              img.returnItemId = savedItem.id;
              img.orderId = order.id;
              img.orderItemId = orderItem.id;
              await manager.save(ReturnItemImage, img);
            }
          }

          // ۷. ثبت تاریخچه وضعیت اولیه
          const historyEntry = manager.create(ReturnStatusHistory, {
            returnRequestId: savedRequest.id,
            fromStatus: null,
            toStatus: ReturnStatus.PENDING_REVIEW,
            actorUserId: userId,
            actorRole: 'customer',
            actorName: order.user?.fullName ?? null,
            note: 'ثبت اولیه درخواست مرجوعی توسط مشتری',
            metadata: {
              shippingMethod: dto.shippingMethod,
              itemsCount: preparedItems.length,
            },
          });
          await manager.save(ReturnStatusHistory, historyEntry);

          return {
            requestId: savedRequest.id,
            smsContext: {
              phone: order.user?.phone ?? null,
              customerName: order.user?.fullName ?? null,
              orderNumber: order.orderNumber,
              trackingCode: finalTrackingCode,
            },
          };
        },
      );
    } catch (error: any) {
      if (idempotencyKey && this.isDuplicateError(error)) {
        const existing = await this.returnRequestRepo.findOne({
          where: { idempotencyKey, userId },
        });
        if (existing) {
          return this.getCustomerReturnDetail(userId, existing.id);
        }
      }
      throw error;
    }

    if (txResult.smsContext) {
      await this.returnSmsService.dispatchLifecycleSms({
        returnRequestId: txResult.requestId,
        event: ReturnSmsEvent.RETURN_SUBMITTED,
        phone: txResult.smsContext.phone,
        customerName: txResult.smsContext.customerName,
        orderNumber: txResult.smsContext.orderNumber,
        returnCode: txResult.smsContext.trackingCode,
      });
    }

    return this.getCustomerReturnDetail(userId, txResult.requestId);
  }

  // =========================================================
  // مشاهده لیست و جزئیات مرجوعی توسط مشتری
  // =========================================================

  async listCustomerReturns(userId: number, page = 1, limit = 10) {
    const safePage = Math.max(1, Number(page) || 1);
    const safeLimit = Math.min(50, Math.max(1, Number(limit) || 10));

    const [rows, total] = await this.returnRequestRepo.findAndCount({
      where: { userId },
      relations: {
        items: {
          images: true,
        },
        refund: true,
      },
      order: { createdAt: 'DESC', id: 'DESC' },
      skip: (safePage - 1) * safeLimit,
      take: safeLimit,
    });

    return {
      data: rows.map(row => this.serializeCustomerReturn(row)),
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.ceil(total / safeLimit),
      },
    };
  }

  async getCustomerReturnDetail(userId: number, idOrCode: number | string) {
    const asNumber = Number(idOrCode);
    const where =
      Number.isInteger(asNumber) &&
      asNumber > 0 &&
      String(asNumber) === String(idOrCode)
        ? { id: asNumber, userId }
        : { trackingCode: String(idOrCode).trim(), userId };

    const request = await this.returnRequestRepo.findOne({
      where,
      relations: {
        items: {
          images: true,
        },
        statusHistory: true,
        refund: true,
      },
    });

    if (!request) {
      throw new NotFoundException('درخواست مرجوعی یافت نشد.');
    }

    return this.serializeCustomerReturn(request);
  }

  private serializeCustomerReturn(request: ReturnRequest) {
    const sortedHistory = [...(request.statusHistory ?? [])].sort(
      (a, b) =>
        new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime() ||
        a.id - b.id,
    );

    const shippingMeta = RETURN_SHIPPING_METHOD_META[request.shippingMethod];

    return {
      id: request.id,
      trackingCode: request.trackingCode,
      orderId: request.orderId,
      orderNumber: request.orderNumber,
      status: request.status,
      shippingMethod: request.shippingMethod,
      shippingMethodTitle: shippingMeta?.title ?? request.shippingMethod,
      shippingMethodDescription: shippingMeta?.description ?? '',
      destination: {
        id: request.destinationId,
        title: request.destinationTitle,
        address: request.destinationAddress,
        postalBox: request.destinationPostalBox,
      },
      rejectionReason: request.rejectionReason,
      inspectionSummaryNote: request.inspectionSummaryNote,
      requestedRefundEstimate: Math.round(
        Number(request.requestedRefundEstimate ?? 0),
      ),
      approvedRefundAmount: Math.round(
        Number(request.approvedRefundAmount ?? 0),
      ),
      refundedAmount: Math.round(Number(request.refundedAmount ?? 0)),
      walletRefundCompleted: request.status === ReturnStatus.REFUND_COMPLETED,
      walletStatusMessage:
        request.status === ReturnStatus.REFUND_COMPLETED
          ? `مبلغ ${Math.round(Number(request.refundedAmount ?? 0)).toLocaleString('fa-IR')} تومان با موفقیت به کیف پول زوپینی شما واریز شد.`
          : null,
      refund: request.refund
        ? {
            id: request.refund.id,
            amount: Math.round(Number(request.refund.amount)),
            balanceAfter: Math.round(Number(request.refund.balanceAfter)),
            transactionKey: request.refund.transactionKey,
            createdAt: request.refund.createdAt,
          }
        : null,
      items: (request.items ?? []).map(item => ({
        id: item.id,
        orderItemId: item.orderItemId,
        productId: item.productId,
        variantId: item.variantId,
        productTitle: item.productTitle,
        productCode: item.productCode,
        variantSku: item.variantSku,
        colorName: item.colorName,
        colorCode: item.colorCode,
        sizeName: item.sizeName,
        productImage: item.productImage,
        purchasedQuantity: item.purchasedQuantity,
        requestedQuantity: item.requestedQuantity,
        acceptedQuantity: item.acceptedQuantity,
        rejectedQuantity: item.rejectedQuantity,
        unitOriginalPrice: Math.round(Number(item.unitOriginalPrice ?? 0)),
        unitPaidPrice: Math.round(Number(item.unitPaidPrice ?? 0)),
        lineNetPaidTotal: Math.round(Number(item.lineNetPaidTotal ?? 0)),
        approvedRefundAmount: Math.round(
          Number(item.approvedRefundAmount ?? 0),
        ),
        reason: item.reason,
        reasonLabel: RETURN_REASON_LABELS[item.reason] ?? item.reason,
        description: item.description,
        inspectionPassed: item.inspectionPassed,
        inspectorNote: item.inspectorNote,
        images: (item.images ?? []).map(img => ({
          id: img.id,
          originalName: img.originalName,
          mimeType: img.mimeType,
          sizeBytes: img.sizeBytes,
          url: `/returns/images/${img.id}`,
          createdAt: img.createdAt,
        })),
      })),
      timeline: sortedHistory.map(h => ({
        id: h.id,
        fromStatus: h.fromStatus,
        toStatus: h.toStatus,
        actorRole: h.actorRole,
        note: h.note,
        createdAt: h.createdAt,
      })),
      timestamps: {
        createdAt: request.createdAt,
        updatedAt: request.updatedAt,
        underReviewAt: request.underReviewAt,
        approvedAt: request.approvedAt,
        rejectedAt: request.rejectedAt,
        receivedAt: request.receivedAt,
        inspectionStartedAt: request.inspectionStartedAt,
        inspectedAt: request.inspectedAt,
        refundedAt: request.refundedAt,
      },
    };
  }

  // =========================================================
  // پنل ادمین: لیست، جستجو، فیلتر، جزئیات، وضعیت، بازرسی و کیف پول
  // =========================================================

  async listAdminReturns(query: AdminReturnsQueryDto) {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 15));

    const qb = this.returnRequestRepo
      .createQueryBuilder('rr')
      .leftJoinAndSelect('rr.user', 'user')
      .leftJoinAndSelect('rr.items', 'items')
      .leftJoinAndSelect('rr.refund', 'refund')
      .orderBy('rr.createdAt', 'DESC')
      .addOrderBy('rr.id', 'DESC');

    if (query.status) {
      qb.andWhere('rr.status = :status', { status: query.status });
    }

    if (query.search?.trim()) {
      const search = `%${query.search.trim()}%`;
      qb.andWhere(
        '(rr.trackingCode LIKE :search OR rr.orderNumber LIKE :search OR user.fullName LIKE :search OR user.phone LIKE :search)',
        { search },
      );
    }

    qb.skip((page - 1) * limit).take(limit);

    const [rows, total] = await qb.getManyAndCount();

    const statusRaw = await this.returnRequestRepo
      .createQueryBuilder('rr')
      .select('rr.status', 'status')
      .addSelect('COUNT(rr.id)', 'count')
      .groupBy('rr.status')
      .getRawMany<{ status: string; count: string | number }>();

    const statusCounts: Record<string, number> = {
      TOTAL: 0,
      [ReturnStatus.PENDING_REVIEW]: 0,
      [ReturnStatus.UNDER_REVIEW]: 0,
      [ReturnStatus.RETURN_APPROVED]: 0,
      [ReturnStatus.RETURN_REJECTED]: 0,
      [ReturnStatus.RETURN_RECEIVED]: 0,
      [ReturnStatus.INSPECTION_IN_PROGRESS]: 0,
      [ReturnStatus.FINAL_RETURN_APPROVED]: 0,
      [ReturnStatus.PARTIALLY_ACCEPTED]: 0,
      [ReturnStatus.REFUND_COMPLETED]: 0,
    };

    for (const row of statusRaw) {
      const c = Number(row.count) || 0;
      statusCounts[row.status] = c;
      statusCounts.TOTAL += c;
    }

    return {
      data: rows.map(row => ({
        id: row.id,
        trackingCode: row.trackingCode,
        orderId: row.orderId,
        orderNumber: row.orderNumber,
        status: row.status,
        shippingMethod: row.shippingMethod,
        shippingMethodTitle:
          RETURN_SHIPPING_METHOD_META[row.shippingMethod]?.title ??
          row.shippingMethod,
        customer: row.user
          ? {
              id: row.user.id,
              fullName: row.user.fullName,
              phone: row.user.phone,
            }
          : null,
        itemsCount: (row.items ?? []).length,
        totalRequestedQuantity: (row.items ?? []).reduce(
          (sum, i) => sum + Number(i.requestedQuantity || 0),
          0,
        ),
        requestedRefundEstimate: Math.round(
          Number(row.requestedRefundEstimate ?? 0),
        ),
        approvedRefundAmount: Math.round(Number(row.approvedRefundAmount ?? 0)),
        refundedAmount: Math.round(Number(row.refundedAmount ?? 0)),
        walletRefundCompleted: row.status === ReturnStatus.REFUND_COMPLETED,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      })),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
      stats: statusCounts,
    };
  }

  async getAdminReturnDetail(id: number) {
    const request = await this.returnRequestRepo.findOne({
      where: { id },
      relations: {
        user: true,
        order: {
          items: {
            variant: {
              product: true,
              color: true,
              size: true,
            },
          },
        },
        items: {
          images: true,
        },
        statusHistory: true,
        notifications: true,
        refund: true,
      },
    });

    if (!request) {
      throw new NotFoundException('درخواست مرجوعی یافت نشد.');
    }

    const refundPreview =
      await this.buildRefundPreviewForLoadedRequest(request);

    const sortedHistory = [...(request.statusHistory ?? [])].sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime() ||
        b.id - a.id,
    );

    const sortedNotifications = [...(request.notifications ?? [])].sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime() ||
        b.id - a.id,
    );

    return {
      ...this.serializeCustomerReturn(request),
      adminInternalNote: request.adminInternalNote,
      allowedManualNextStatuses: getAllowedManualNextStatuses(request.status),
      canSubmitInspection:
        request.status === ReturnStatus.INSPECTION_IN_PROGRESS,
      canRefundToWallet: refundPreview.canExecuteRefund,
      customer: request.user
        ? {
            id: request.user.id,
            fullName: request.user.fullName,
            phone: request.user.phone,
            email: request.user.email,
          }
        : null,
      orderSummary: request.order
        ? {
            id: request.order.id,
            orderNumber: request.order.orderNumber,
            status: request.order.status,
            totalPrice: Math.round(Number(request.order.totalPrice ?? 0)),
            shippingCost: Math.round(Number(request.order.shippingCost ?? 0)),
            discount: Math.round(Number(request.order.discount ?? 0)),
            saleDiscount: Math.round(Number(request.order.saleDiscount ?? 0)),
            promotionDiscount: Math.round(
              Number(request.order.promotionDiscount ?? 0),
            ),
            firstPurchaseGiftDiscount: Math.round(
              Number(request.order.firstPurchaseGiftDiscount ?? 0),
            ),
            finalPrice: Math.round(Number(request.order.finalPrice ?? 0)),
            walletPayment: Math.round(Number(request.order.walletPayment ?? 0)),
            clubCreditPayment: Math.round(
              Number(request.order.clubCreditPayment ?? 0),
            ),
            discountCode: request.order.discountCode,
            createdAt: request.order.createdAt,
          }
        : null,
      items: (request.items ?? []).map(item => ({
        id: item.id,
        orderItemId: item.orderItemId,
        productId: item.productId,
        variantId: item.variantId,
        productTitle: item.productTitle,
        productCode: item.productCode,
        variantSku: item.variantSku,
        colorName: item.colorName,
        colorCode: item.colorCode,
        sizeName: item.sizeName,
        productImage: item.productImage,
        purchasedQuantity: item.purchasedQuantity,
        requestedQuantity: item.requestedQuantity,
        acceptedQuantity: item.acceptedQuantity,
        rejectedQuantity: item.rejectedQuantity,
        unitOriginalPrice: Math.round(Number(item.unitOriginalPrice ?? 0)),
        unitPaidPrice: Math.round(Number(item.unitPaidPrice ?? 0)),
        lineNetPaidTotal: Math.round(Number(item.lineNetPaidTotal ?? 0)),
        approvedRefundAmount: Math.round(
          Number(item.approvedRefundAmount ?? 0),
        ),
        reason: item.reason,
        reasonLabel: RETURN_REASON_LABELS[item.reason] ?? item.reason,
        description: item.description,
        inspectionChecklist: item.inspectionChecklist,
        inspectionPassed: item.inspectionPassed,
        inspectorNote: item.inspectorNote,
        inspectedByUserId: item.inspectedByUserId,
        inspectedAt: item.inspectedAt,
        images: (item.images ?? []).map(img => ({
          id: img.id,
          originalName: img.originalName,
          mimeType: img.mimeType,
          sizeBytes: img.sizeBytes,
          url: `/returns/images/${img.id}`,
          createdAt: img.createdAt,
        })),
      })),
      refundPreview,
      refundReceipt: request.refund
        ? {
            id: request.refund.id,
            amount: Math.round(Number(request.refund.amount)),
            balanceBefore: Math.round(Number(request.refund.balanceBefore)),
            balanceAfter: Math.round(Number(request.refund.balanceAfter)),
            walletId: request.refund.walletId,
            walletTransactionId: request.refund.walletTransactionId,
            transactionKey: request.refund.transactionKey,
            approvedByAdminId: request.refund.approvedByAdminId,
            approvedByAdminName: request.refund.approvedByAdminName,
            note: request.refund.note,
            itemsBreakdown: request.refund.itemsBreakdown,
            createdAt: request.refund.createdAt,
          }
        : null,
      activityLog: sortedHistory.map(h => ({
        id: h.id,
        fromStatus: h.fromStatus,
        toStatus: h.toStatus,
        actorUserId: h.actorUserId,
        actorRole: h.actorRole,
        actorName: h.actorName,
        note: h.note,
        metadata: h.metadata,
        createdAt: h.createdAt,
      })),
      notifications: sortedNotifications.map(n => ({
        id: n.id,
        eventType: n.eventType,
        recipientPhone: n.recipientPhone,
        message: n.message,
        status: n.status,
        providerMessage: n.providerMessage,
        sentAt: n.sentAt,
        createdAt: n.createdAt,
      })),
    };
  }

  async updateStatusByAdmin(
    returnId: number,
    dto: UpdateReturnStatusDto,
    adminActor: AuthenticatedActor,
  ) {
    let smsEvent: ReturnSmsEvent | null = null;
    let smsPhone: string | null = null;
    let smsCustomerName: string | null = null;
    let smsOrderNumber = '';
    let smsTrackingCode = '';
    let smsRejectionReason: string | null = null;

    await this.dataSource.transaction(async manager => {
      const useLock = this.supportsPessimisticLock(manager);

      const locked = await manager.findOne(ReturnRequest, {
        where: { id: returnId },
        ...(useLock ? { lock: { mode: 'pessimistic_write' as const } } : {}),
      });

      if (!locked) {
        throw new NotFoundException('درخواست مرجوعی یافت نشد.');
      }

      const request = await manager.findOneOrFail(ReturnRequest, {
        where: { id: returnId },
        relations: { user: true, items: true },
      });

      assertValidManualStatusTransition({
        fromStatus: request.status,
        toStatus: dto.status,
        rejectionReason: dto.rejectionReason,
      });

      const previousStatus = request.status;
      const now = new Date();
      request.status = dto.status;

      if (dto.status === ReturnStatus.UNDER_REVIEW) {
        request.underReviewAt = now;
        smsEvent = ReturnSmsEvent.UNDER_REVIEW;
      } else if (dto.status === ReturnStatus.RETURN_APPROVED) {
        request.approvedAt = now;
        smsEvent = ReturnSmsEvent.RETURN_APPROVED;
      } else if (dto.status === ReturnStatus.RETURN_REJECTED) {
        request.rejectedAt = now;
        request.rejectionReason = (dto.rejectionReason ?? '').trim();
        // آزادسازی ظرفیت رزروشده اقلام این درخواست ردشده
        for (const item of request.items ?? []) {
          item.acceptedQuantity = 0;
          item.rejectedQuantity = item.requestedQuantity;
          item.approvedRefundAmount = 0;
          await manager.save(ReturnItem, item);
        }
        smsEvent = ReturnSmsEvent.RETURN_REJECTED;
        smsRejectionReason = request.rejectionReason;
      } else if (dto.status === ReturnStatus.RETURN_RECEIVED) {
        request.receivedAt = now;
      } else if (dto.status === ReturnStatus.INSPECTION_IN_PROGRESS) {
        request.inspectionStartedAt = now;
      }

      if (dto.note?.trim()) {
        request.adminInternalNote = dto.note.trim();
      }

      await manager.save(ReturnRequest, request);

      const history = manager.create(ReturnStatusHistory, {
        returnRequestId: request.id,
        fromStatus: previousStatus,
        toStatus: dto.status,
        actorUserId: adminActor.id,
        actorRole: 'admin',
        actorName: adminActor.fullName ?? 'ادمین',
        note:
          dto.status === ReturnStatus.RETURN_REJECTED
            ? request.rejectionReason
            : dto.note?.trim() || null,
        metadata: null,
      });
      await manager.save(ReturnStatusHistory, history);

      smsPhone = request.user?.phone ?? null;
      smsCustomerName = request.user?.fullName ?? null;
      smsOrderNumber = request.orderNumber;
      smsTrackingCode = request.trackingCode;
    });

    if (smsEvent) {
      await this.returnSmsService.dispatchLifecycleSms({
        returnRequestId: returnId,
        event: smsEvent,
        phone: smsPhone,
        customerName: smsCustomerName,
        orderNumber: smsOrderNumber,
        returnCode: smsTrackingCode,
        rejectionReason: smsRejectionReason,
      });
    }

    return this.getAdminReturnDetail(returnId);
  }

  // =========================================================
  // ثبت فرم کنترل کیفی و بازرسی فیزیکی (۷ معیار + تایید کامل/جزئی/رد)
  // =========================================================

  async submitInspectionByAdmin(
    returnId: number,
    dto: SubmitReturnInspectionDto,
    adminActor: AuthenticatedActor,
  ) {
    const rejectedAllSms = await this.dataSource.transaction(
      async (
        manager,
      ): Promise<{
        phone: string | null;
        customerName: string | null;
        orderNumber: string;
        trackingCode: string;
        rejectionReason: string;
      } | null> => {
        let localRejectedSms: {
          phone: string | null;
          customerName: string | null;
          orderNumber: string;
          trackingCode: string;
          rejectionReason: string;
        } | null = null;

        const useLock = this.supportsPessimisticLock(manager);

        const locked = await manager.findOne(ReturnRequest, {
          where: { id: returnId },
          ...(useLock ? { lock: { mode: 'pessimistic_write' as const } } : {}),
        });

        if (!locked) {
          throw new NotFoundException('درخواست مرجوعی یافت نشد.');
        }

        const request = await manager.findOneOrFail(ReturnRequest, {
          where: { id: returnId },
          relations: {
            user: true,
            items: true,
            order: {
              items: true,
            },
          },
        });

        const requestItemsMap = new Map(
          (request.items ?? []).map(i => [i.id, i]),
        );

        if (dto.items.length !== requestItemsMap.size) {
          throw new BadRequestException(
            'نتیجه بازرسی باید برای تمامی اقلام موجود در این درخواست مرجوعی ارسال شود.',
          );
        }

        const evaluationInputs = dto.items.map(sub => {
          const entityItem = requestItemsMap.get(sub.returnItemId);
          if (!entityItem) {
            throw new BadRequestException(
              `ردیف مرجوعی با شناسه ${sub.returnItemId} متعلق به این درخواست نیست.`,
            );
          }
          return {
            returnItemId: entityItem.id,
            requestedQuantity: entityItem.requestedQuantity,
            acceptedQuantity: sub.acceptedQuantity,
            checklist: sub.checklist,
            passed: sub.passed,
            inspectorNote: sub.inspectorNote,
          };
        });

        const outcome = validateAndResolveInspection({
          currentStatus: request.status,
          items: evaluationInputs,
          summaryNote: dto.summaryNote,
        });

        // محاسبه دقیق مبلغ قابل استرداد بر مبنای قیمت خالص پرداختی و بازگشت‌های قبلی همان سفارش
        const priorContext = await this.loadPriorOrderRefundContext(
          manager,
          request.orderId,
          request.id,
        );

        const calc = calculateReturnRefund({
          order: {
            finalPrice: Number(request.order.finalPrice ?? 0),
            shippingCost: Number(request.order.shippingCost ?? 0),
            items: (request.order.items ?? []).map(oi => ({
              id: oi.id,
              quantity: oi.quantity,
              price: Number(oi.price ?? 0),
              originalPrice:
                oi.originalPrice !== null && oi.originalPrice !== undefined
                  ? Number(oi.originalPrice)
                  : null,
              totalPrice: Number(oi.totalPrice ?? 0),
              isPromotionReward: Boolean(oi.isPromotionReward),
            })),
          },
          alreadyRefundedForOrder: priorContext.alreadyRefundedAmount,
          items: outcome.normalizedItems.map(ni => {
            const entityItem = requestItemsMap.get(ni.returnItemId)!;
            return {
              returnItemId: entityItem.id,
              orderItemId: entityItem.orderItemId,
              productTitle: entityItem.productTitle,
              acceptedQuantity: ni.acceptedQuantity,
              previouslyRefundedQuantityForOrderItem:
                priorContext.refundedUnitsByOrderItemId.get(
                  entityItem.orderItemId,
                ) ?? 0,
            };
          }),
        });

        const calcByReturnItemId = new Map(
          calc.items.map(ci => [ci.returnItemId, ci]),
        );

        const now = new Date();
        for (const norm of outcome.normalizedItems) {
          const entityItem = requestItemsMap.get(norm.returnItemId)!;
          const itemRefund = calcByReturnItemId.get(norm.returnItemId);

          entityItem.acceptedQuantity = norm.acceptedQuantity;
          entityItem.rejectedQuantity = norm.rejectedQuantity;
          entityItem.inspectionChecklist = norm.checklist;
          entityItem.inspectionPassed = norm.passed;
          entityItem.inspectorNote = norm.inspectorNote;
          entityItem.inspectedByUserId = adminActor.id;
          entityItem.inspectedAt = now;
          entityItem.approvedRefundAmount = itemRefund?.refundAmount ?? 0;

          await manager.save(ReturnItem, entityItem);
        }

        const previousStatus = request.status;
        request.status = outcome.nextStatus;
        request.inspectedAt = now;
        request.approvedRefundAmount = calc.totalRefundAmount;
        request.inspectionSummaryNote = dto.summaryNote?.trim() || null;

        if (outcome.nextStatus === ReturnStatus.RETURN_REJECTED) {
          const combinedReasons = outcome.normalizedItems
            .map(i => i.inspectorNote)
            .filter(Boolean)
            .join(' | ');
          request.rejectedAt = now;
          request.rejectionReason =
            dto.summaryNote?.trim() ||
            combinedReasons ||
            'عدم تأیید کالا در کنترل کیفی مرکز مرجوعی زوپینی';

          localRejectedSms = {
            phone: request.user?.phone ?? null,
            customerName: request.user?.fullName ?? null,
            orderNumber: request.orderNumber,
            trackingCode: request.trackingCode,
            rejectionReason: request.rejectionReason,
          };
        }

        await manager.save(ReturnRequest, request);

        const history = manager.create(ReturnStatusHistory, {
          returnRequestId: request.id,
          fromStatus: previousStatus,
          toStatus: outcome.nextStatus,
          actorUserId: adminActor.id,
          actorRole: 'admin',
          actorName: adminActor.fullName ?? 'ادمین',
          note:
            dto.summaryNote?.trim() ||
            (outcome.nextStatus === ReturnStatus.FINAL_RETURN_APPROVED
              ? 'تأیید کامل کنترل کیفی تمامی اقلام مرجوعی'
              : outcome.nextStatus === ReturnStatus.PARTIALLY_ACCEPTED
                ? 'تأیید جزئی اقلام پس از کنترل کیفی'
                : request.rejectionReason),
          metadata: {
            totalRequestedQuantity: outcome.totalRequestedQuantity,
            totalAcceptedQuantity: outcome.totalAcceptedQuantity,
            totalRejectedQuantity: outcome.totalRejectedQuantity,
            approvedRefundAmount: calc.totalRefundAmount,
          },
        });
        await manager.save(ReturnStatusHistory, history);

        return localRejectedSms;
      },
    );

    if (rejectedAllSms) {
      await this.returnSmsService.dispatchLifecycleSms({
        returnRequestId: returnId,
        event: ReturnSmsEvent.RETURN_REJECTED,
        phone: rejectedAllSms.phone,
        customerName: rejectedAllSms.customerName,
        orderNumber: rejectedAllSms.orderNumber,
        returnCode: rejectedAllSms.trackingCode,
        rejectionReason: rejectedAllSms.rejectionReason,
      });
    }

    return this.getAdminReturnDetail(returnId);
  }

  // =========================================================
  // پیش‌نمایش و اجرای اتمیک + ضدتکرار بازگشت وجه به کیف پول زوپینی
  // =========================================================

  async getWalletRefundPreview(returnId: number) {
    const request = await this.returnRequestRepo.findOne({
      where: { id: returnId },
      relations: {
        user: true,
        items: true,
        refund: true,
        order: {
          items: true,
        },
      },
    });

    if (!request) {
      throw new NotFoundException('درخواست مرجوعی یافت نشد.');
    }

    return this.buildRefundPreviewForLoadedRequest(request);
  }

  private async buildRefundPreviewForLoadedRequest(request: ReturnRequest) {
    const priorContext = await this.loadPriorOrderRefundContext(
      this.dataSource.manager,
      request.orderId,
      request.id,
    );

    const currentWalletBalance = await this.walletService.getBalance(
      request.userId,
    );

    const calc = calculateReturnRefund({
      order: {
        finalPrice: Number(request.order?.finalPrice ?? 0),
        shippingCost: Number(request.order?.shippingCost ?? 0),
        items: (request.order?.items ?? []).map(oi => ({
          id: oi.id,
          quantity: oi.quantity,
          price: Number(oi.price ?? 0),
          originalPrice:
            oi.originalPrice !== null && oi.originalPrice !== undefined
              ? Number(oi.originalPrice)
              : null,
          totalPrice: Number(oi.totalPrice ?? 0),
          isPromotionReward: Boolean(oi.isPromotionReward),
        })),
      },
      alreadyRefundedForOrder: priorContext.alreadyRefundedAmount,
      items: (request.items ?? []).map(ri => ({
        returnItemId: ri.id,
        orderItemId: ri.orderItemId,
        productTitle: ri.productTitle,
        acceptedQuantity: Number(ri.acceptedQuantity ?? 0),
        previouslyRefundedQuantityForOrderItem:
          priorContext.refundedUnitsByOrderItemId.get(ri.orderItemId) ?? 0,
      })),
    });

    let canExecuteRefund = true;
    let blockingReason: string | null = null;

    if (request.status === ReturnStatus.REFUND_COMPLETED || request.refund) {
      canExecuteRefund = false;
      blockingReason = 'بازگشت وجه این درخواست قبلاً انجام شده است.';
    } else if (!REFUND_ELIGIBLE_RETURN_STATUSES.includes(request.status)) {
      canExecuteRefund = false;
      blockingReason =
        'بازگشت وجه فقط پس از تحویل کالا، تکمیل بازرسی و تأیید نهایی یا جزئی امکان‌پذیر است.';
    } else if (calc.totalRefundAmount <= 0) {
      canExecuteRefund = false;
      blockingReason = 'مبلغ خالص قابل استرداد برای اقلام تأییدشده صفر است.';
    }

    return {
      returnRequestId: request.id,
      trackingCode: request.trackingCode,
      orderId: request.orderId,
      orderNumber: request.orderNumber,
      status: request.status,
      canExecuteRefund,
      blockingReason,
      customer: request.user
        ? {
            id: request.user.id,
            fullName: request.user.fullName,
            phone: request.user.phone,
          }
        : null,
      orderNetGoodsCap: calc.orderNetGoodsCap,
      alreadyRefundedForOrder: calc.alreadyRefundedForOrder,
      remainingOrderRefundableBefore: calc.remainingOrderRefundableBefore,
      refundAmount: calc.totalRefundAmount,
      currentWalletBalance: Math.round(currentWalletBalance),
      walletBalanceAfterRefund:
        Math.round(currentWalletBalance) + calc.totalRefundAmount,
      acceptedItems: calc.items.filter(i => i.acceptedQuantity > 0),
    };
  }

  async executeWalletRefund(
    returnId: number,
    dto: ExecuteWalletRefundDto,
    adminActor: AuthenticatedActor,
    headerIdempotencyKey?: string,
  ) {
    const rawKey = (headerIdempotencyKey ?? dto.idempotencyKey ?? '').trim();
    const idempotencyKey = rawKey
      ? `refund:${returnId}:${rawKey}`.slice(0, 120)
      : null;

    const smsPayload = await this.dataSource.transaction(
      async (
        manager,
      ): Promise<{
        phone: string | null;
        customerName: string | null;
        orderNumber: string;
        trackingCode: string;
        refundAmount: number;
      } | null> => {
        const useLock = this.supportsPessimisticLock(manager);

        // ۱. قفل ردیف درخواست مرجوعی برای جلوگیری از کلیک همزمان دو ادمین
        const locked = await manager.findOne(ReturnRequest, {
          where: { id: returnId },
          ...(useLock ? { lock: { mode: 'pessimistic_write' as const } } : {}),
        });

        if (!locked) {
          throw new NotFoundException('درخواست مرجوعی یافت نشد.');
        }

        const existingRefund = await manager.findOne(ReturnRefund, {
          where: { returnRequestId: returnId },
        });

        if (locked.status === ReturnStatus.REFUND_COMPLETED || existingRefund) {
          if (
            idempotencyKey &&
            existingRefund?.idempotencyKey === idempotencyKey
          ) {
            return null;
          }
          throw new ConflictException(
            'بازگشت وجه این درخواست مرجوعی قبلاً انجام شده است و امکان واریز مجدد وجود ندارد.',
          );
        }

        if (!REFUND_ELIGIBLE_RETURN_STATUSES.includes(locked.status)) {
          throw new BadRequestException(
            'بازگشت وجه به کیف پول فقط پس از تحویل کالا، انجام بازرسی و تأیید نهایی یا جزئی مجاز است.',
          );
        }

        const request = await manager.findOneOrFail(ReturnRequest, {
          where: { id: returnId },
          relations: {
            user: true,
            items: true,
            order: {
              items: true,
            },
          },
        });

        if (!request.inspectedAt) {
          throw new BadRequestException(
            'بدون ثبت بازرسی فیزیکی کالا، امکان بازگشت وجه وجود ندارد.',
          );
        }

        const hasAnyAcceptedUnit = (request.items ?? []).some(
          i => Number(i.acceptedQuantity ?? 0) > 0,
        );
        if (!hasAnyAcceptedUnit) {
          throw new BadRequestException(
            'هیچ کالای تأییدشده‌ای برای بازگشت وجه وجود ندارد.',
          );
        }

        // ۲. محاسبه قطعی مبلغ بازگشت وجه در سرور با بررسی سقف سفارش و بازگشت‌های قبلی
        const priorContext = await this.loadPriorOrderRefundContext(
          manager,
          request.orderId,
          request.id,
        );

        const calc = calculateReturnRefund({
          order: {
            finalPrice: Number(request.order.finalPrice ?? 0),
            shippingCost: Number(request.order.shippingCost ?? 0),
            items: (request.order.items ?? []).map(oi => ({
              id: oi.id,
              quantity: oi.quantity,
              price: Number(oi.price ?? 0),
              originalPrice:
                oi.originalPrice !== null && oi.originalPrice !== undefined
                  ? Number(oi.originalPrice)
                  : null,
              totalPrice: Number(oi.totalPrice ?? 0),
              isPromotionReward: Boolean(oi.isPromotionReward),
            })),
          },
          alreadyRefundedForOrder: priorContext.alreadyRefundedAmount,
          items: (request.items ?? []).map(ri => ({
            returnItemId: ri.id,
            orderItemId: ri.orderItemId,
            productTitle: ri.productTitle,
            acceptedQuantity: Number(ri.acceptedQuantity ?? 0),
            previouslyRefundedQuantityForOrderItem:
              priorContext.refundedUnitsByOrderItemId.get(ri.orderItemId) ?? 0,
          })),
        });

        if (calc.totalRefundAmount <= 0) {
          throw new BadRequestException(
            'مبلغ قابل بازگشت به کیف پول صفر است و تراکنشی قابل ثبت نیست.',
          );
        }

        if (calc.totalRefundAmount > calc.remainingOrderRefundableBefore) {
          throw new BadRequestException(
            'مبلغ محاسبه‌شده بیش از سقف باقی‌مانده قابل استرداد سفارش است.',
          );
        }

        // ۳. شارژ کیف پول از طریق WalletService موجود و ثبت در wallet_transactions در همان تراکنش دیتابیس
        const transactionKey = `return-refund-${request.id}`;
        const ledgerDescription = `${WALLET_RETURN_REFUND_DESCRIPTION_BASE} (سفارش ${request.orderNumber} - کد مرجوعی ${request.trackingCode})`;

        const acceptedBreakdown = calc.items.filter(
          i => i.acceptedQuantity > 0,
        );

        const walletTx = await this.walletService.refundWallet(
          request.userId,
          calc.totalRefundAmount,
          {
            manager,
            transactionKey,
            description: ledgerDescription,
            meta: {
              source: 'order_return',
              returnRequestId: request.id,
              returnTrackingCode: request.trackingCode,
              orderId: request.orderId,
              orderNumber: request.orderNumber,
              approvedByAdminId: adminActor.id,
              items: acceptedBreakdown,
            },
          },
        );

        if (!walletTx || !walletTx.id) {
          throw new BadRequestException(
            'ثبت تراکنش در دفتر کل کیف پول ناموفق بود.',
          );
        }

        const balanceAfter = Math.round(Number(walletTx.balanceAfter));
        const balanceBefore = Math.max(
          0,
          balanceAfter - calc.totalRefundAmount,
        );

        // ۴. ثبت رکورد ممیزی ReturnRefund
        const refundEntity = manager.create(ReturnRefund, {
          returnRequestId: request.id,
          orderId: request.orderId,
          userId: request.userId,
          walletId: walletTx.wallet.id,
          walletTransactionId: walletTx.id,
          transactionKey,
          idempotencyKey,
          amount: calc.totalRefundAmount,
          balanceBefore,
          balanceAfter,
          approvedByAdminId: adminActor.id,
          approvedByAdminName: adminActor.fullName ?? 'ادمین',
          note: dto.note?.trim() || null,
          itemsBreakdown: acceptedBreakdown,
        });
        await manager.save(ReturnRefund, refundEntity);

        // ۵. به‌روزرسانی وضعیت نهایی به REFUND_COMPLETED
        const previousStatus = request.status;
        request.status = ReturnStatus.REFUND_COMPLETED;
        request.approvedRefundAmount = calc.totalRefundAmount;
        request.refundedAmount = calc.totalRefundAmount;
        request.refundedAt = new Date();
        await manager.save(ReturnRequest, request);

        const history = manager.create(ReturnStatusHistory, {
          returnRequestId: request.id,
          fromStatus: previousStatus,
          toStatus: ReturnStatus.REFUND_COMPLETED,
          actorUserId: adminActor.id,
          actorRole: 'admin',
          actorName: adminActor.fullName ?? 'ادمین',
          note:
            dto.note?.trim() ||
            `واریز مبلغ ${calc.totalRefundAmount.toLocaleString('fa-IR')} تومان به کیف پول زوپینی مشتری`,
          metadata: {
            walletTransactionId: walletTx.id,
            transactionKey,
            amount: calc.totalRefundAmount,
            balanceBefore,
            balanceAfter,
          },
        });
        await manager.save(ReturnStatusHistory, history);

        return {
          phone: request.user?.phone ?? null,
          customerName: request.user?.fullName ?? null,
          orderNumber: request.orderNumber,
          trackingCode: request.trackingCode,
          refundAmount: calc.totalRefundAmount,
        };
      },
    );

    if (smsPayload) {
      await this.returnSmsService.dispatchLifecycleSms({
        returnRequestId: returnId,
        event: ReturnSmsEvent.REFUND_COMPLETED,
        phone: smsPayload.phone,
        customerName: smsPayload.customerName,
        orderNumber: smsPayload.orderNumber,
        returnCode: smsPayload.trackingCode,
        refundAmount: smsPayload.refundAmount,
      });
    }

    return this.getAdminReturnDetail(returnId);
  }

  private async loadPriorOrderRefundContext(
    manager: EntityManager,
    orderId: number,
    excludeReturnRequestId: number,
  ): Promise<{
    alreadyRefundedAmount: number;
    refundedUnitsByOrderItemId: Map<number, number>;
  }> {
    const priorRefunds = await manager.find(ReturnRefund, {
      where: { orderId },
    });

    let alreadyRefundedAmount = 0;
    for (const r of priorRefunds) {
      if (r.returnRequestId === excludeReturnRequestId) continue;
      alreadyRefundedAmount += Math.round(Number(r.amount ?? 0));
    }

    const refundedRequests = await manager.find(ReturnRequest, {
      where: {
        orderId,
        status: ReturnStatus.REFUND_COMPLETED,
      },
      relations: { items: true },
    });

    const refundedUnitsByOrderItemId = new Map<number, number>();
    for (const rr of refundedRequests) {
      if (rr.id === excludeReturnRequestId) continue;
      for (const item of rr.items ?? []) {
        const prev = refundedUnitsByOrderItemId.get(item.orderItemId) ?? 0;
        refundedUnitsByOrderItemId.set(
          item.orderItemId,
          prev + Math.max(0, Math.floor(Number(item.acceptedQuantity ?? 0))),
        );
      }
    }

    return {
      alreadyRefundedAmount,
      refundedUnitsByOrderItemId,
    };
  }

  private isDuplicateError(error: unknown): boolean {
    const e = error as any;
    return (
      e?.code === 'ER_DUP_ENTRY' ||
      e?.errno === 1062 ||
      (typeof e?.message === 'string' &&
        (e.message.includes('Duplicate entry') ||
          e.message.includes('UNIQUE constraint failed')))
    );
  }
}
