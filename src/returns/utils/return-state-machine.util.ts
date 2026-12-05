import { BadRequestException } from '@nestjs/common';

import {
  INSPECTION_CHECKLIST_KEYS,
  InspectionChecklist,
  ReturnStatus,
} from '../returns.enums';

const MANUAL_ALLOWED_TRANSITIONS: Record<
  ReturnStatus,
  readonly ReturnStatus[]
> = {
  [ReturnStatus.PENDING_REVIEW]: [ReturnStatus.UNDER_REVIEW],
  [ReturnStatus.UNDER_REVIEW]: [
    ReturnStatus.RETURN_APPROVED,
    ReturnStatus.RETURN_REJECTED,
  ],
  [ReturnStatus.RETURN_APPROVED]: [ReturnStatus.RETURN_RECEIVED],
  [ReturnStatus.RETURN_REJECTED]: [],
  [ReturnStatus.RETURN_RECEIVED]: [ReturnStatus.INSPECTION_IN_PROGRESS],
  [ReturnStatus.INSPECTION_IN_PROGRESS]: [],
  [ReturnStatus.FINAL_RETURN_APPROVED]: [],
  [ReturnStatus.PARTIALLY_ACCEPTED]: [],
  [ReturnStatus.REFUND_COMPLETED]: [],
};

export function getAllowedManualNextStatuses(
  currentStatus: ReturnStatus,
): readonly ReturnStatus[] {
  return MANUAL_ALLOWED_TRANSITIONS[currentStatus] ?? [];
}

export function assertValidManualStatusTransition(params: {
  fromStatus: ReturnStatus;
  toStatus: ReturnStatus;
  rejectionReason?: string | null;
}): void {
  const { fromStatus, toStatus, rejectionReason } = params;

  if (toStatus === ReturnStatus.REFUND_COMPLETED) {
    throw new BadRequestException(
      'وضعیت «واریز به کیف پول انجام شد» فقط پس از اجرای تراکنش بازگشت وجه به کیف پول ثبت می‌شود.',
    );
  }

  if (
    toStatus === ReturnStatus.FINAL_RETURN_APPROVED ||
    toStatus === ReturnStatus.PARTIALLY_ACCEPTED
  ) {
    throw new BadRequestException(
      'تأیید نهایی یا جزئی مرجوعی فقط از طریق ثبت فرم کنترل کیفی و بازرسی کالا انجام می‌شود.',
    );
  }

  const allowed = getAllowedManualNextStatuses(fromStatus);
  if (!allowed.includes(toStatus)) {
    throw new BadRequestException(
      `تغییر وضعیت از «${fromStatus}» به «${toStatus}» در چرخه مرجوعی مجاز نیست.`,
    );
  }

  if (toStatus === ReturnStatus.RETURN_REJECTED) {
    const trimmed = (rejectionReason ?? '').trim();
    if (trimmed.length < 5) {
      throw new BadRequestException(
        'برای رد درخواست مرجوعی، ثبت دلیل رد (حداقل ۵ کاراکتر) الزامی است.',
      );
    }
  }
}

export interface ItemInspectionEvaluationInput {
  returnItemId: number;
  requestedQuantity: number;
  acceptedQuantity: number;
  checklist: InspectionChecklist;
  passed: boolean;
  inspectorNote?: string | null;
}

export interface ValidatedInspectionOutcome {
  nextStatus:
    | ReturnStatus.FINAL_RETURN_APPROVED
    | ReturnStatus.PARTIALLY_ACCEPTED
    | ReturnStatus.RETURN_REJECTED;
  totalRequestedQuantity: number;
  totalAcceptedQuantity: number;
  totalRejectedQuantity: number;
  normalizedItems: Array<{
    returnItemId: number;
    requestedQuantity: number;
    acceptedQuantity: number;
    rejectedQuantity: number;
    checklist: InspectionChecklist;
    passed: boolean;
    inspectorNote: string | null;
  }>;
}

export function validateAndResolveInspection(params: {
  currentStatus: ReturnStatus;
  items: ItemInspectionEvaluationInput[];
  summaryNote?: string | null;
}): ValidatedInspectionOutcome {
  if (params.currentStatus !== ReturnStatus.INSPECTION_IN_PROGRESS) {
    throw new BadRequestException(
      'ثبت نتیجه بازرسی فقط در وضعیت «در حال بررسی و کنترل کیفی کالا» امکان‌پذیر است.',
    );
  }

  if (!params.items.length) {
    throw new BadRequestException('اقلام مرجوعی برای ثبت بازرسی یافت نشد.');
  }

  let totalRequestedQuantity = 0;
  let totalAcceptedQuantity = 0;
  let totalRejectedQuantity = 0;

  const normalizedItems = params.items.map(item => {
    const reqQty = Math.floor(Number(item.requestedQuantity));
    const accQty = Math.floor(Number(item.acceptedQuantity));

    if (
      !Number.isFinite(accQty) ||
      accQty < 0 ||
      accQty > reqQty ||
      reqQty <= 0
    ) {
      throw new BadRequestException(
        'تعداد تأییدشده هر ردیف باید عددی صحیح بین صفر تا تعداد درخواستی مرجوعی باشد.',
      );
    }

    if (!item.checklist || typeof item.checklist !== 'object') {
      throw new BadRequestException(
        'تکمیل چک‌لیست کنترل کیفی برای تمام اقلام الزامی است.',
      );
    }

    const normalizedChecklist = {} as InspectionChecklist;
    for (const key of INSPECTION_CHECKLIST_KEYS) {
      if (typeof item.checklist[key] !== 'boolean') {
        throw new BadRequestException(
          `مقدار گزینه چک‌لیست (${key}) نامعتبر است.`,
        );
      }
      normalizedChecklist[key] = item.checklist[key];
    }

    const rejQty = reqQty - accQty;
    const trimmedNote = (item.inspectorNote ?? '').trim();

    if (rejQty > 0 && trimmedNote.length < 5) {
      throw new BadRequestException(
        'برای اقلام یا تعداد ردشده در بازرسی، ثبت توضیح کارشناس (حداقل ۵ کاراکتر) الزامی است.',
      );
    }

    if (!item.passed && accQty > 0) {
      throw new BadRequestException(
        'ردیفی که نتیجه کلی بازرسی آن «رد» است نمی‌تواند تعداد تأییدشده بزرگ‌تر از صفر داشته باشد.',
      );
    }

    if (item.passed && accQty === 0) {
      throw new BadRequestException(
        'ردیفی که هیچ واحدی از آن تأیید نشده است باید با نتیجه «رد» و توضیح علت ثبت شود.',
      );
    }

    totalRequestedQuantity += reqQty;
    totalAcceptedQuantity += accQty;
    totalRejectedQuantity += rejQty;

    return {
      returnItemId: item.returnItemId,
      requestedQuantity: reqQty,
      acceptedQuantity: accQty,
      rejectedQuantity: rejQty,
      checklist: normalizedChecklist,
      passed: Boolean(item.passed),
      inspectorNote: trimmedNote || null,
    };
  });

  let nextStatus:
    | ReturnStatus.FINAL_RETURN_APPROVED
    | ReturnStatus.PARTIALLY_ACCEPTED
    | ReturnStatus.RETURN_REJECTED;

  if (totalAcceptedQuantity === 0) {
    nextStatus = ReturnStatus.RETURN_REJECTED;
  } else if (totalRejectedQuantity === 0) {
    nextStatus = ReturnStatus.FINAL_RETURN_APPROVED;
  } else {
    nextStatus = ReturnStatus.PARTIALLY_ACCEPTED;
  }

  return {
    nextStatus,
    totalRequestedQuantity,
    totalAcceptedQuantity,
    totalRejectedQuantity,
    normalizedItems,
  };
}
