import { Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';

import {
  assertSafeStorageKey,
  ValidatedReturnImageMeta,
  validateReturnImageFile,
} from './utils/return-file-validator.util';

export interface StoredPrivateReturnImage extends ValidatedReturnImageMeta {
  storageKey: string;
}

@Injectable()
export class ReturnStorageService {
  private getStorageRoot(): string {
    const customDir = process.env.RETURN_UPLOADS_DIR?.trim();
    if (customDir) {
      return path.resolve(customDir);
    }
    // ذخیره خارج از پوشه عمومی uploads تا هیچ تصویر مرجوعی بدون احراز هویت در دسترس نباشد
    return path.join(process.cwd(), 'private-uploads', 'returns');
  }

  private ensureStorageRoot(): string {
    const dir = this.getStorageRoot();
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    return dir;
  }

  savePrivateImage(file: {
    originalname?: string;
    mimetype?: string;
    size?: number;
    buffer?: Buffer;
  }): StoredPrivateReturnImage {
    const validated = validateReturnImageFile(file);
    const dir = this.ensureStorageRoot();
    const storageKey = `${randomUUID().replace(/[^a-zA-Z0-9-]/g, '')}${validated.extension}`;
    const safeKey = assertSafeStorageKey(storageKey);
    const fullPath = path.join(dir, safeKey);

    fs.writeFileSync(fullPath, file.buffer!, { mode: 0o600 });

    return {
      ...validated,
      storageKey: safeKey,
    };
  }

  readPrivateImageBuffer(storageKey: string): Buffer {
    const safeKey = assertSafeStorageKey(storageKey);
    const root = this.getStorageRoot();
    const fullPath = path.resolve(root, safeKey);

    if (!fullPath.startsWith(path.resolve(root) + path.sep)) {
      throw new NotFoundException('تصویر مرجوعی یافت نشد.');
    }

    if (!fs.existsSync(fullPath)) {
      throw new NotFoundException('تصویر مرجوعی یافت نشد.');
    }

    return fs.readFileSync(fullPath);
  }

  deletePrivateImage(storageKey: string): void {
    try {
      const safeKey = assertSafeStorageKey(storageKey);
      const root = this.getStorageRoot();
      const fullPath = path.resolve(root, safeKey);
      if (
        fullPath.startsWith(path.resolve(root) + path.sep) &&
        fs.existsSync(fullPath)
      ) {
        fs.unlinkSync(fullPath);
      }
    } catch {
      // Non-blocking cleanup
    }
  }
}
