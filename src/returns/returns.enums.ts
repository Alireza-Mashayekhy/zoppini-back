export enum ReturnStatus {
  PENDING_REVIEW = 'PENDING_REVIEW',
  UNDER_REVIEW = 'UNDER_REVIEW',
  RETURN_APPROVED = 'RETURN_APPROVED',
  RETURN_REJECTED = 'RETURN_REJECTED',
  RETURN_RECEIVED = 'RETURN_RECEIVED',
  INSPECTION_IN_PROGRESS = 'INSPECTION_IN_PROGRESS',
  FINAL_RETURN_APPROVED = 'FINAL_RETURN_APPROVED',
  PARTIALLY_ACCEPTED = 'PARTIALLY_ACCEPTED',
  REFUND_COMPLETED = 'REFUND_COMPLETED',
}

export const ACTIVE_RESERVED_RETURN_STATUSES: readonly ReturnStatus[] = [
  ReturnStatus.PENDING_REVIEW,
  ReturnStatus.UNDER_REVIEW,
  ReturnStatus.RETURN_APPROVED,
  ReturnStatus.RETURN_RECEIVED,
  ReturnStatus.INSPECTION_IN_PROGRESS,
];

export const FINALIZED_RETURN_STATUSES: readonly ReturnStatus[] = [
  ReturnStatus.FINAL_RETURN_APPROVED,
  ReturnStatus.PARTIALLY_ACCEPTED,
  ReturnStatus.REFUND_COMPLETED,
];

export const REFUND_ELIGIBLE_RETURN_STATUSES: readonly ReturnStatus[] = [
  ReturnStatus.FINAL_RETURN_APPROVED,
  ReturnStatus.PARTIALLY_ACCEPTED,
];

export enum ReturnReason {
  WRONG_SIZE = 'WRONG_SIZE',
  DEFECT_OR_DAMAGE = 'DEFECT_OR_DAMAGE',
  MISMATCH_WITH_SPECIFICATION = 'MISMATCH_WITH_SPECIFICATION',
  WRONG_ITEM_SENT = 'WRONG_ITEM_SENT',
}

export const RETURN_REASON_LABELS: Record<ReturnReason, string> = {
  [ReturnReason.WRONG_SIZE]: 'سایز نامناسب',
  [ReturnReason.DEFECT_OR_DAMAGE]: 'ایراد فیزیکی یا آسیب‌دیدگی کالا',
  [ReturnReason.MISMATCH_WITH_SPECIFICATION]:
    'مغایرت کالا با مشخصات یا تصویر سایت',
  [ReturnReason.WRONG_ITEM_SENT]: 'ارسال اشتباه کالا',
};

export enum ReturnShippingMethod {
  STANDARD_COURIER = 'STANDARD_COURIER',
  POSTAL_DELIVERY = 'POSTAL_DELIVERY',
}

export const RETURN_SHIPPING_METHOD_META: Record<
  ReturnShippingMethod,
  { title: string; description: string }
> = {
  [ReturnShippingMethod.STANDARD_COURIER]: {
    title: 'ارسال با پیک عادی',
    description:
      'پس از تأیید اولیه درخواست مرجوعی، بسته را در ساعات کاری از طریق پیک معتبر به آدرس مرکز مرجوعی زوپینی ارسال فرمایید و کد رهگیری مرجوعی را روی بسته درج کنید.',
  },
  [ReturnShippingMethod.POSTAL_DELIVERY]: {
    title: 'ارسال پستی',
    description:
      'پس از تأیید اولیه درخواست مرجوعی، کالا را در بسته‌بندی ایمن قرار داده و با درج کد رهگیری مرجوعی و صندوق پستی ۱۱۴۵۶۵۳۱۵۴ از طریق دفاتر پستی به مرکز مرجوعی زوپینی ارسال نمایید.',
  },
};

export enum ReturnSmsEvent {
  RETURN_SUBMITTED = 'RETURN_SUBMITTED',
  UNDER_REVIEW = 'UNDER_REVIEW',
  RETURN_APPROVED = 'RETURN_APPROVED',
  RETURN_REJECTED = 'RETURN_REJECTED',
  REFUND_COMPLETED = 'REFUND_COMPLETED',
}

export enum ReturnNotificationStatus {
  SENT = 'SENT',
  FAILED = 'FAILED',
  SKIPPED = 'SKIPPED',
}

export interface InspectionChecklist {
  unusedAndUnwashed: boolean;
  tagsAndLabelsIntact: boolean;
  originalPackagingIntact: boolean;
  noPhysicalDamageOrOdor: boolean;
  matchesSubmittedPhotos: boolean;
  claimedReasonVerified: boolean;
  skuAndVariantMatch: boolean;
}

export const INSPECTION_CHECKLIST_KEYS: readonly (keyof InspectionChecklist)[] =
  [
    'unusedAndUnwashed',
    'tagsAndLabelsIntact',
    'originalPackagingIntact',
    'noPhysicalDamageOrOdor',
    'matchesSubmittedPhotos',
    'claimedReasonVerified',
    'skuAndVariantMatch',
  ];

export const DEFAULT_RETURN_DESTINATION = {
  code: 'ZOPPINI_TEHRAN_RETURN_CENTER',
  title: 'مرکز مرجوعی زوپینی',
  address:
    'تهران، خیابان فردوسی، خیابان منوچهری، خیابان ارباب جمشید، پلاک ۱۷، واحد ۲۹، طبقه ۲',
  postalBox: '1145653154',
} as const;

export const RETURN_WINDOW_DAYS = 7;
export const RETURN_WINDOW_MS = RETURN_WINDOW_DAYS * 24 * 60 * 60 * 1000;
export const RETURN_EXPIRED_MESSAGE_FA =
  'مهلت ثبت درخواست مرجوعی برای این سفارش به پایان رسیده است.';
export const RETURN_EXPIRED_MESSAGE_EN =
  'The return request period for this order has expired.';
export const WALLET_RETURN_REFUND_DESCRIPTION_BASE =
  'بازگشت وجه سفارش به دلیل مرجوعی کالا';
