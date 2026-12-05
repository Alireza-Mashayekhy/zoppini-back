import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { SmsService } from 'src/sms/sms.service';
import { Repository } from 'typeorm';

import { ReturnNotification } from './entities/return-notification.entity';
import { ReturnNotificationStatus, ReturnSmsEvent } from './returns.enums';

const DEFAULT_SMS_TEMPLATES: Record<ReturnSmsEvent, string> = {
  [ReturnSmsEvent.RETURN_SUBMITTED]:
    '{customer_name} عزیز، درخواست مرجوعی سفارش {order_number} با کد پیگیری {return_code} در زوپینی ثبت شد و در انتظار بررسی است.',
  [ReturnSmsEvent.UNDER_REVIEW]:
    '{customer_name} عزیز، درخواست مرجوعی شما با کد پیگیری {return_code} توسط کارشناسان زوپینی در حال بررسی است.',
  [ReturnSmsEvent.RETURN_APPROVED]:
    '{customer_name} عزیز، درخواست مرجوعی شما با کد پیگیری {return_code} تأیید اولیه شد. لطفاً کالا را به مرکز مرجوعی زوپینی ارسال فرمایید.',
  [ReturnSmsEvent.RETURN_REJECTED]:
    '{customer_name} عزیز، درخواست مرجوعی شما با کد پیگیری {return_code} تأیید نشد. علت: {rejection_reason}',
  [ReturnSmsEvent.REFUND_COMPLETED]:
    '{customer_name} عزیز، مبلغ {refund_amount} تومان بابت مرجوعی کالا با کد پیگیری {return_code} به کیف پول زوپینی شما واریز شد.',
};

export interface SendReturnSmsPayload {
  returnRequestId: number;
  event: ReturnSmsEvent;
  phone: string | null | undefined;
  customerName?: string | null;
  orderNumber: string;
  returnCode: string;
  rejectionReason?: string | null;
  refundAmount?: number | null;
}

@Injectable()
export class ReturnSmsService {
  private readonly logger = new Logger(ReturnSmsService.name);

  constructor(
    @InjectRepository(ReturnNotification)
    private readonly notificationRepo: Repository<ReturnNotification>,
    private readonly smsService: SmsService,
  ) {}

  private resolveTemplate(event: ReturnSmsEvent): string {
    const envKey = `RETURN_SMS_TEMPLATE_${event}`;
    const custom = process.env[envKey]?.trim();
    return custom || DEFAULT_SMS_TEMPLATES[event];
  }

  renderMessage(payload: SendReturnSmsPayload): string {
    const template = this.resolveTemplate(payload.event);
    const formattedAmount =
      payload.refundAmount !== null && payload.refundAmount !== undefined
        ? Math.round(Number(payload.refundAmount)).toLocaleString('en-US')
        : '0';

    return template
      .replace(/\{customer_name\}/g, (payload.customerName || 'مشتری').trim())
      .replace(/\{order_number\}/g, payload.orderNumber)
      .replace(/\{return_code\}/g, payload.returnCode)
      .replace(
        /\{rejection_reason\}/g,
        (payload.rejectionReason || 'عدم احراز شرایط مرجوعی').trim(),
      )
      .replace(/\{refund_amount\}/g, formattedAmount);
  }

  /**
   * ارسال پیامک چرخه مرجوعی به‌صورت non-blocking و deduplicated.
   * شکست درگاه پیامک هرگز تراکنش دیتابیس یا بازگشت وجه کیف پول را مختل نمی‌کند.
   */
  async dispatchLifecycleSms(
    payload: SendReturnSmsPayload,
  ): Promise<ReturnNotification | null> {
    const dedupeKey = `return:${payload.returnRequestId}:${payload.event}`;

    try {
      const existing = await this.notificationRepo.findOne({
        where: { dedupeKey },
      });

      if (existing && existing.status === ReturnNotificationStatus.SENT) {
        return existing;
      }

      const message = this.renderMessage(payload);
      const phone = (payload.phone ?? '').trim();

      if (!phone) {
        const skipped = existing
          ? Object.assign(existing, {
              status: ReturnNotificationStatus.SKIPPED,
              providerMessage: 'Customer phone number missing',
              message,
            })
          : this.notificationRepo.create({
              returnRequestId: payload.returnRequestId,
              eventType: payload.event,
              dedupeKey,
              recipientPhone: '',
              message,
              status: ReturnNotificationStatus.SKIPPED,
              providerMessage: 'Customer phone number missing',
              sentAt: null,
            });
        return await this.notificationRepo.save(skipped);
      }

      let sendResult: { success: boolean; message: string };
      try {
        sendResult = await this.smsService.sendSms(phone, message);
      } catch (smsErr: any) {
        sendResult = {
          success: false,
          message: smsErr?.message ?? 'SMS gateway error',
        };
      }

      const status = sendResult.success
        ? ReturnNotificationStatus.SENT
        : ReturnNotificationStatus.FAILED;

      const record = existing
        ? Object.assign(existing, {
            recipientPhone: phone,
            message,
            status,
            providerMessage: String(sendResult.message ?? '').slice(0, 500),
            sentAt: sendResult.success ? new Date() : null,
          })
        : this.notificationRepo.create({
            returnRequestId: payload.returnRequestId,
            eventType: payload.event,
            dedupeKey,
            recipientPhone: phone,
            message,
            status,
            providerMessage: String(sendResult.message ?? '').slice(0, 500),
            sentAt: sendResult.success ? new Date() : null,
          });

      return await this.notificationRepo.save(record);
    } catch (error: any) {
      this.logger.error(
        `Non-blocking error logging/sending return SMS (${dedupeKey}): ${error?.message}`,
      );
      return null;
    }
  }
}
