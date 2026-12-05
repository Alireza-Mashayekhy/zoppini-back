import { BadRequestException } from '@nestjs/common';
import * as path from 'path';

export const RETURN_IMAGE_MAX_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB
export const RETURN_IMAGE_ALLOWED_EXTENSIONS = [
  '.jpg',
  '.jpeg',
  '.png',
] as const;
export const RETURN_IMAGE_ALLOWED_MIMES = [
  'image/jpeg',
  'image/jpg',
  'image/png',
] as const;

export interface ValidatedReturnImageMeta {
  extension: '.jpg' | '.png';
  mimeType: 'image/jpeg' | 'image/png';
  sanitizedOriginalName: string;
  sizeBytes: number;
}

function detectImageSignature(
  buffer: Buffer,
): 'image/jpeg' | 'image/png' | null {
  if (!buffer || buffer.length < 8) {
    return null;
  }

  // JPEG magic bytes: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }

  // PNG magic bytes: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }

  return null;
}

export function validateReturnImageFile(file?: {
  originalname?: string;
  mimetype?: string;
  size?: number;
  buffer?: Buffer;
}): ValidatedReturnImageMeta {
  if (!file || !file.buffer || !Buffer.isBuffer(file.buffer)) {
    throw new BadRequestException('فایل تصویر معتبر ارسال نشده است.');
  }

  const sizeBytes = file.buffer.length;
  if (sizeBytes <= 0) {
    throw new BadRequestException('فایل تصویر خالی است.');
  }

  if (
    sizeBytes > RETURN_IMAGE_MAX_SIZE_BYTES ||
    (typeof file.size === 'number' && file.size > RETURN_IMAGE_MAX_SIZE_BYTES)
  ) {
    throw new BadRequestException(
      'حجم هر تصویر نباید بیشتر از ۱۰ مگابایت باشد.',
    );
  }

  const rawName = String(file.originalname || 'image').trim();
  const ext = path.extname(rawName).toLowerCase();
  if (!(RETURN_IMAGE_ALLOWED_EXTENSIONS as readonly string[]).includes(ext)) {
    throw new BadRequestException(
      'فرمت تصویر مجاز نیست. فقط فایل‌های JPG و PNG قابل قبول هستند.',
    );
  }

  const declaredMime = String(file.mimetype || '').toLowerCase();
  if (
    !(RETURN_IMAGE_ALLOWED_MIMES as readonly string[]).includes(declaredMime)
  ) {
    throw new BadRequestException(
      'نوع فایل ارسالی مجاز نیست. فقط تصاویر JPG و PNG مجاز هستند.',
    );
  }

  const detectedMime = detectImageSignature(file.buffer);
  if (!detectedMime) {
    throw new BadRequestException(
      'محتوای فایل با ساختار استاندارد تصویر JPG یا PNG مطابقت ندارد.',
    );
  }

  const normalizedDeclared =
    declaredMime === 'image/jpg' ? 'image/jpeg' : declaredMime;
  if (normalizedDeclared !== detectedMime) {
    throw new BadRequestException(
      'پسوند یا نوع فایل با محتوای واقعی تصویر هم‌خوانی ندارد.',
    );
  }

  const baseName = path
    .basename(rawName, ext)
    .replace(/[^a-zA-Z0-9_\u0600-\u06FF.-]/g, '_')
    .slice(0, 120);

  const canonicalExt: '.jpg' | '.png' =
    detectedMime === 'image/png' ? '.png' : '.jpg';

  return {
    extension: canonicalExt,
    mimeType: detectedMime,
    sanitizedOriginalName: `${baseName || 'return-photo'}${canonicalExt}`,
    sizeBytes,
  };
}

export function assertSafeStorageKey(storageKey: string): string {
  const cleaned = String(storageKey || '').trim();
  if (
    !cleaned ||
    cleaned.includes('..') ||
    cleaned.includes('/') ||
    cleaned.includes('\\') ||
    !/^[a-zA-Z0-9_-]+\.(jpg|png)$/.test(cleaned)
  ) {
    throw new BadRequestException('شناسه فایل ذخیره‌شده معتبر نیست.');
  }
  return cleaned;
}
