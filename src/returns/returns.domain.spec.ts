import { BadRequestException } from '@nestjs/common';
import { OrderStatus } from 'src/order/entities/order.entity';

import {
  RETURN_EXPIRED_MESSAGE_EN,
  RETURN_EXPIRED_MESSAGE_FA,
  RETURN_WINDOW_MS,
  ReturnStatus,
} from './returns.enums';
import {
  computeOrderItemReturnQuantities,
  evaluateOrderReturnWindow,
  isOrderStatusEligibleForReturn,
} from './utils/return-eligibility.util';
import {
  assertSafeStorageKey,
  RETURN_IMAGE_MAX_SIZE_BYTES,
  validateReturnImageFile,
} from './utils/return-file-validator.util';
import {
  allocateOrderLinesNetPaid,
  calculateReturnRefund,
} from './utils/return-refund-calculator.util';
import {
  assertValidManualStatusTransition,
  validateAndResolveInspection,
} from './utils/return-state-machine.util';
import { formatReturnTrackingCode } from './utils/return-tracking-code.util';

const JPEG_BUFFER = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46,
]);
const PNG_BUFFER = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00,
]);

const ALL_PASS_CHECKLIST = {
  unusedAndUnwashed: true,
  tagsAndLabelsIntact: true,
  originalPackagingIntact: true,
  noPhysicalDamageOrOdor: true,
  matchesSubmittedPhotos: true,
  claimedReasonVerified: true,
  skuAndVariantMatch: true,
};

describe('Return Management Domain Utilities', () => {
  describe('7-Day Return Eligibility Window & Order Status', () => {
    const orderCreated = new Date('2026-12-01T10:00:00.000Z');

    it('allows returns within 7 calendar days', () => {
      const sixDaysLater = new Date('2026-12-07T10:00:00.000Z');
      const res = evaluateOrderReturnWindow(orderCreated, sixDaysLater);
      expect(res.isWithinWindow).toBe(true);
      expect(res.isExpired).toBe(false);
      expect(res.expiredMessageFa).toBeNull();
    });

    it('allows return at the exact 7-day boundary millisecond', () => {
      const exactBoundary = new Date(orderCreated.getTime() + RETURN_WINDOW_MS);
      const res = evaluateOrderReturnWindow(orderCreated, exactBoundary);
      expect(res.isWithinWindow).toBe(true);
      expect(res.isExpired).toBe(false);
    });

    it('blocks return 1 millisecond after 7 days with clear expired messages', () => {
      const afterBoundary = new Date(
        orderCreated.getTime() + RETURN_WINDOW_MS + 1,
      );
      const res = evaluateOrderReturnWindow(orderCreated, afterBoundary);
      expect(res.isWithinWindow).toBe(false);
      expect(res.isExpired).toBe(true);
      expect(res.expiredMessageFa).toBe(RETURN_EXPIRED_MESSAGE_FA);
      expect(res.expiredMessageEn).toBe(RETURN_EXPIRED_MESSAGE_EN);
    });

    it('only allows PAID, SHIPPED, and DELIVERED order statuses', () => {
      expect(isOrderStatusEligibleForReturn(OrderStatus.PAID)).toBe(true);
      expect(isOrderStatusEligibleForReturn(OrderStatus.SHIPPED)).toBe(true);
      expect(isOrderStatusEligibleForReturn(OrderStatus.DELIVERED)).toBe(true);
      expect(isOrderStatusEligibleForReturn(OrderStatus.PENDING)).toBe(false);
      expect(isOrderStatusEligibleForReturn(OrderStatus.CANCELLED)).toBe(false);
    });
  });

  describe('Quantity Reservation & Release on Rejection', () => {
    it('tracks pending, finalized returned, and releases rejected quantities', () => {
      const summaryAfterPending = computeOrderItemReturnQuantities(4, [
        {
          returnRequestId: 1,
          trackingCode: 'ZRT-1405-000001',
          status: ReturnStatus.PENDING_REVIEW,
          requestedQuantity: 2,
          acceptedQuantity: null,
          rejectedQuantity: null,
          createdAt: '2026-12-02T10:00:00.000Z',
        },
      ]);
      expect(summaryAfterPending.pendingQuantity).toBe(2);
      expect(summaryAfterPending.remainingReturnableQuantity).toBe(2);

      // Preliminary rejection releases the 2 reserved units
      const summaryAfterRejected = computeOrderItemReturnQuantities(4, [
        {
          returnRequestId: 1,
          trackingCode: 'ZRT-1405-000001',
          status: ReturnStatus.RETURN_REJECTED,
          requestedQuantity: 2,
          acceptedQuantity: 0,
          rejectedQuantity: 2,
          createdAt: '2026-12-02T10:00:00.000Z',
        },
      ]);
      expect(summaryAfterRejected.pendingQuantity).toBe(0);
      expect(summaryAfterRejected.returnedQuantity).toBe(0);
      expect(summaryAfterRejected.releasedRejectedQuantity).toBe(2);
      expect(summaryAfterRejected.remainingReturnableQuantity).toBe(4);

      // Partial acceptance finalizes accepted units and releases rejected units
      const summaryAfterPartial = computeOrderItemReturnQuantities(4, [
        {
          returnRequestId: 2,
          trackingCode: 'ZRT-1405-000002',
          status: ReturnStatus.PARTIALLY_ACCEPTED,
          requestedQuantity: 3,
          acceptedQuantity: 2,
          rejectedQuantity: 1,
          createdAt: '2026-12-03T10:00:00.000Z',
        },
      ]);
      expect(summaryAfterPartial.returnedQuantity).toBe(2);
      expect(summaryAfterPartial.pendingQuantity).toBe(0);
      expect(summaryAfterPartial.remainingReturnableQuantity).toBe(2);
    });
  });

  describe('Upload File Security & Validation', () => {
    it('accepts valid JPEG and PNG buffers up to 10 MB', () => {
      const jpg = validateReturnImageFile({
        originalname: 'defect photo.JPG',
        mimetype: 'image/jpeg',
        size: JPEG_BUFFER.length,
        buffer: JPEG_BUFFER,
      });
      expect(jpg.extension).toBe('.jpg');
      expect(jpg.mimeType).toBe('image/jpeg');

      const png = validateReturnImageFile({
        originalname: 'label.png',
        mimetype: 'image/png',
        size: PNG_BUFFER.length,
        buffer: PNG_BUFFER,
      });
      expect(png.extension).toBe('.png');
      expect(png.mimeType).toBe('image/png');
    });

    it('rejects unsupported extensions, disguised buffers, and files > 10 MB', () => {
      expect(() =>
        validateReturnImageFile({
          originalname: 'anim.gif',
          mimetype: 'image/gif',
          size: 20,
          buffer: Buffer.from('GIF89a1234567890'),
        }),
      ).toThrow(BadRequestException);

      // Disguised HTML/script renamed to .jpg
      expect(() =>
        validateReturnImageFile({
          originalname: 'exploit.jpg',
          mimetype: 'image/jpeg',
          size: 30,
          buffer: Buffer.from('<script>alert(1)</script>12345'),
        }),
      ).toThrow(BadRequestException);

      // Over 10 MB
      const huge = Buffer.alloc(RETURN_IMAGE_MAX_SIZE_BYTES + 1, 0xff);
      huge[0] = 0xff;
      huge[1] = 0xd8;
      huge[2] = 0xff;
      expect(() =>
        validateReturnImageFile({
          originalname: 'huge.jpg',
          mimetype: 'image/jpeg',
          size: huge.length,
          buffer: huge,
        }),
      ).toThrow(BadRequestException);
    });

    it('blocks path traversal in storage keys', () => {
      expect(() => assertSafeStorageKey('../secret.jpg')).toThrow(
        BadRequestException,
      );
      expect(() => assertSafeStorageKey('sub/file.png')).toThrow(
        BadRequestException,
      );
      expect(assertSafeStorageKey('abc123def.jpg')).toBe('abc123def.jpg');
    });
  });

  describe('Financial & Discount Refund Calculator', () => {
    it('excludes shipping cost, prorates order-level discount codes, and ignores free promotion items', () => {
      // Order: Item 1 = 1,000,000, Item 2 = 1,000,000, Free Gift Item 3 = 0
      // Code discount = 400,000 (not baked into item.totalPrice), Shipping = 85,000
      // finalPrice = (2,000,000 - 400,000) + 85,000 = 1,685,000
      // Net goods paid = 1,600,000 -> Item 1 = 800,000, Item 2 = 800,000, Item 3 = 0
      const order = {
        finalPrice: 1_685_000,
        shippingCost: 85_000,
        items: [
          { id: 10, quantity: 2, price: 500_000, totalPrice: 1_000_000 },
          { id: 11, quantity: 1, price: 1_000_000, totalPrice: 1_000_000 },
          {
            id: 12,
            quantity: 1,
            price: 300_000,
            totalPrice: 0,
            isPromotionReward: true,
          },
        ],
      };

      const allocations = allocateOrderLinesNetPaid(order);
      expect(allocations.get(10)?.effectiveLinePaidTotal).toBe(800_000);
      expect(allocations.get(10)?.effectiveUnitPaidPrice).toBe(400_000);
      expect(allocations.get(11)?.effectiveLinePaidTotal).toBe(800_000);
      expect(allocations.get(12)?.effectiveLinePaidTotal).toBe(0);

      // Returning 1 unit of Item 10 + the free gift Item 12 -> exactly 400,000 Toman
      const calc = calculateReturnRefund({
        order,
        alreadyRefundedForOrder: 0,
        items: [
          {
            returnItemId: 1,
            orderItemId: 10,
            productTitle: 'پیراهن',
            acceptedQuantity: 1,
            previouslyRefundedQuantityForOrderItem: 0,
          },
          {
            returnItemId: 2,
            orderItemId: 12,
            productTitle: 'هدیه پروموشن',
            acceptedQuantity: 1,
            previouslyRefundedQuantityForOrderItem: 0,
          },
        ],
      });

      expect(calc.totalRefundAmount).toBe(400_000);
      expect(calc.remainingOrderRefundableAfter).toBe(1_200_000);
    });

    it('prevents cumulative rounding drift across 3 separate 1-unit partial returns', () => {
      // 3 units paid 100,000 total -> 33,333 + 33,334 + 33,333 = 100,000 exact!
      const order = {
        finalPrice: 100_000,
        shippingCost: 0,
        items: [{ id: 50, quantity: 3, price: 33_333, totalPrice: 100_000 }],
      };

      const r1 = calculateReturnRefund({
        order,
        alreadyRefundedForOrder: 0,
        items: [
          {
            returnItemId: 1,
            orderItemId: 50,
            productTitle: 'تی‌شرت',
            acceptedQuantity: 1,
            previouslyRefundedQuantityForOrderItem: 0,
          },
        ],
      });
      const r2 = calculateReturnRefund({
        order,
        alreadyRefundedForOrder: r1.totalRefundAmount,
        items: [
          {
            returnItemId: 2,
            orderItemId: 50,
            productTitle: 'تی‌شرت',
            acceptedQuantity: 1,
            previouslyRefundedQuantityForOrderItem: 1,
          },
        ],
      });
      const r3 = calculateReturnRefund({
        order,
        alreadyRefundedForOrder: r1.totalRefundAmount + r2.totalRefundAmount,
        items: [
          {
            returnItemId: 3,
            orderItemId: 50,
            productTitle: 'تی‌شرت',
            acceptedQuantity: 1,
            previouslyRefundedQuantityForOrderItem: 2,
          },
        ],
      });

      expect(
        r1.totalRefundAmount + r2.totalRefundAmount + r3.totalRefundAmount,
      ).toBe(100_000);
      expect(r3.remainingOrderRefundableAfter).toBe(0);
    });
  });

  describe('Strict State Machine & 7-Point Inspection Rules', () => {
    it('enforces step-by-step manual transitions and blocks manual REFUND_COMPLETED', () => {
      expect(() =>
        assertValidManualStatusTransition({
          fromStatus: ReturnStatus.PENDING_REVIEW,
          toStatus: ReturnStatus.UNDER_REVIEW,
        }),
      ).not.toThrow();

      expect(() =>
        assertValidManualStatusTransition({
          fromStatus: ReturnStatus.PENDING_REVIEW,
          toStatus: ReturnStatus.RETURN_RECEIVED,
        }),
      ).toThrow(BadRequestException);

      expect(() =>
        assertValidManualStatusTransition({
          fromStatus: ReturnStatus.FINAL_RETURN_APPROVED,
          toStatus: ReturnStatus.REFUND_COMPLETED,
        }),
      ).toThrow(BadRequestException);

      // Rejection without mandatory reason fails
      expect(() =>
        assertValidManualStatusTransition({
          fromStatus: ReturnStatus.UNDER_REVIEW,
          toStatus: ReturnStatus.RETURN_REJECTED,
          rejectionReason: '   ',
        }),
      ).toThrow(BadRequestException);
    });

    it('resolves full approval, partial acceptance (requiring note), and full rejection from inspection', () => {
      const full = validateAndResolveInspection({
        currentStatus: ReturnStatus.INSPECTION_IN_PROGRESS,
        items: [
          {
            returnItemId: 1,
            requestedQuantity: 2,
            acceptedQuantity: 2,
            passed: true,
            checklist: ALL_PASS_CHECKLIST,
          },
        ],
      });
      expect(full.nextStatus).toBe(ReturnStatus.FINAL_RETURN_APPROVED);

      // Partial acceptance without inspectorNote fails
      expect(() =>
        validateAndResolveInspection({
          currentStatus: ReturnStatus.INSPECTION_IN_PROGRESS,
          items: [
            {
              returnItemId: 1,
              requestedQuantity: 2,
              acceptedQuantity: 1,
              passed: true,
              checklist: ALL_PASS_CHECKLIST,
              inspectorNote: '',
            },
          ],
        }),
      ).toThrow(BadRequestException);

      const partial = validateAndResolveInspection({
        currentStatus: ReturnStatus.INSPECTION_IN_PROGRESS,
        items: [
          {
            returnItemId: 1,
            requestedQuantity: 2,
            acceptedQuantity: 1,
            passed: true,
            checklist: ALL_PASS_CHECKLIST,
            inspectorNote: 'یک عدد فاقد تگ اصلی بود و تایید نشد',
          },
        ],
      });
      expect(partial.nextStatus).toBe(ReturnStatus.PARTIALLY_ACCEPTED);
      expect(partial.totalAcceptedQuantity).toBe(1);
      expect(partial.totalRejectedQuantity).toBe(1);
    });

    it('formats sequential Jalali tracking codes cleanly', () => {
      const code = formatReturnTrackingCode(
        42,
        new Date('2026-12-05T12:00:00.000Z'),
      );
      expect(code).toBe('ZRT-1405-000042');
    });
  });
});
