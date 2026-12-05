import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  OneToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';

import { ReturnRequest } from './return-request.entity';

export interface ReturnRefundItemBreakdown {
  returnItemId: number;
  orderItemId: number;
  productTitle: string;
  acceptedQuantity: number;
  unitNetPaidPrice: number;
  refundAmount: number;
}

@Entity('return_refunds')
export class ReturnRefund {
  @PrimaryGeneratedColumn()
  id: number;

  @Index({ unique: true })
  @Column({ name: 'return_request_id', type: 'int' })
  returnRequestId: number;

  @OneToOne(() => ReturnRequest, request => request.refund, {
    onDelete: 'RESTRICT',
  })
  @JoinColumn({ name: 'return_request_id' })
  returnRequest: ReturnRequest;

  @Index()
  @Column({ name: 'order_id', type: 'int' })
  orderId: number;

  @Index()
  @Column({ name: 'user_id', type: 'int' })
  userId: number;

  @Column({ name: 'wallet_id', type: 'int' })
  walletId: number;

  @Index({ unique: true })
  @Column({ name: 'wallet_transaction_id', type: 'int' })
  walletTransactionId: number;

  @Index({ unique: true })
  @Column({ name: 'transaction_key', type: 'varchar', length: 191 })
  transactionKey: string;

  @Index({ unique: true })
  @Column({
    name: 'idempotency_key',
    type: 'varchar',
    length: 120,
    nullable: true,
  })
  idempotencyKey: string | null;

  @Column({ type: 'decimal', precision: 15, scale: 2 })
  amount: number;

  @Column({
    name: 'balance_before',
    type: 'decimal',
    precision: 15,
    scale: 2,
  })
  balanceBefore: number;

  @Column({
    name: 'balance_after',
    type: 'decimal',
    precision: 15,
    scale: 2,
  })
  balanceAfter: number;

  @Column({ name: 'approved_by_admin_id', type: 'int' })
  approvedByAdminId: number;

  @Column({
    name: 'approved_by_admin_name',
    type: 'varchar',
    length: 180,
    nullable: true,
  })
  approvedByAdminName: string | null;

  @Column({ type: 'varchar', length: 500, nullable: true })
  note: string | null;

  @Column({
    name: 'items_breakdown',
    type: 'simple-json',
    nullable: true,
  })
  itemsBreakdown: ReturnRefundItemBreakdown[] | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
