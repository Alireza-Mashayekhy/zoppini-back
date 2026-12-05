import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';

import { ReturnNotificationStatus, ReturnSmsEvent } from '../returns.enums';
import { ReturnRequest } from './return-request.entity';

@Entity('return_notifications')
export class ReturnNotification {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column({ name: 'return_request_id', type: 'int' })
  returnRequestId: number;

  @ManyToOne(() => ReturnRequest, request => request.notifications, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'return_request_id' })
  returnRequest: ReturnRequest;

  @Column({ name: 'event_type', type: 'varchar', length: 60 })
  eventType: ReturnSmsEvent;

  @Index({ unique: true })
  @Column({ name: 'dedupe_key', type: 'varchar', length: 140 })
  dedupeKey: string;

  @Column({ name: 'recipient_phone', type: 'varchar', length: 30 })
  recipientPhone: string;

  @Column({ type: 'text' })
  message: string;

  @Column({ type: 'varchar', length: 30 })
  status: ReturnNotificationStatus;

  @Column({
    name: 'provider_message',
    type: 'varchar',
    length: 500,
    nullable: true,
  })
  providerMessage: string | null;

  @Column({ name: 'sent_at', type: 'datetime', nullable: true })
  sentAt: Date | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
