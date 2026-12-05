import { Order } from 'src/order/entities/order.entity';
import { User } from 'src/users/entities/user.entity';
import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  OneToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

import { ReturnShippingMethod, ReturnStatus } from '../returns.enums';
import { ReturnDestination } from './return-destination.entity';
import { ReturnItem } from './return-item.entity';
import { ReturnNotification } from './return-notification.entity';
import { ReturnRefund } from './return-refund.entity';
import { ReturnStatusHistory } from './return-status-history.entity';

@Entity('return_requests')
export class ReturnRequest {
  @PrimaryGeneratedColumn()
  id: number;

  @Index({ unique: true })
  @Column({ name: 'tracking_code', type: 'varchar', length: 40 })
  trackingCode: string;

  @Index()
  @Column({ name: 'order_id', type: 'int' })
  orderId: number;

  @ManyToOne(() => Order, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'order_id' })
  order: Order;

  @Column({ name: 'order_number', type: 'varchar', length: 40 })
  orderNumber: string;

  @Index()
  @Column({ name: 'user_id', type: 'int' })
  userId: number;

  @ManyToOne(() => User, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'user_id' })
  user: User;

  @Index({ unique: true })
  @Column({
    name: 'idempotency_key',
    type: 'varchar',
    length: 120,
    nullable: true,
  })
  idempotencyKey: string | null;

  @Index()
  @Column({
    type: 'varchar',
    length: 40,
    default: ReturnStatus.PENDING_REVIEW,
  })
  status: ReturnStatus;

  @Column({
    name: 'shipping_method',
    type: 'varchar',
    length: 40,
  })
  shippingMethod: ReturnShippingMethod;

  @Column({ name: 'destination_id', type: 'int', nullable: true })
  destinationId: number | null;

  @ManyToOne(() => ReturnDestination, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'destination_id' })
  destination: ReturnDestination | null;

  @Column({ name: 'destination_title', type: 'varchar', length: 180 })
  destinationTitle: string;

  @Column({ name: 'destination_address', type: 'varchar', length: 600 })
  destinationAddress: string;

  @Column({ name: 'destination_postal_box', type: 'varchar', length: 40 })
  destinationPostalBox: string;

  @Column({
    name: 'rejection_reason',
    type: 'varchar',
    length: 1000,
    nullable: true,
  })
  rejectionReason: string | null;

  @Column({
    name: 'inspection_summary_note',
    type: 'varchar',
    length: 1500,
    nullable: true,
  })
  inspectionSummaryNote: string | null;

  @Column({
    name: 'admin_internal_note',
    type: 'varchar',
    length: 1500,
    nullable: true,
  })
  adminInternalNote: string | null;

  @Column({
    name: 'requested_refund_estimate',
    type: 'decimal',
    precision: 15,
    scale: 2,
    default: 0,
  })
  requestedRefundEstimate: number;

  @Column({
    name: 'approved_refund_amount',
    type: 'decimal',
    precision: 15,
    scale: 2,
    default: 0,
  })
  approvedRefundAmount: number;

  @Column({
    name: 'refunded_amount',
    type: 'decimal',
    precision: 15,
    scale: 2,
    default: 0,
  })
  refundedAmount: number;

  @Column({ name: 'under_review_at', type: 'datetime', nullable: true })
  underReviewAt: Date | null;

  @Column({ name: 'approved_at', type: 'datetime', nullable: true })
  approvedAt: Date | null;

  @Column({ name: 'rejected_at', type: 'datetime', nullable: true })
  rejectedAt: Date | null;

  @Column({ name: 'received_at', type: 'datetime', nullable: true })
  receivedAt: Date | null;

  @Column({ name: 'inspection_started_at', type: 'datetime', nullable: true })
  inspectionStartedAt: Date | null;

  @Column({ name: 'inspected_at', type: 'datetime', nullable: true })
  inspectedAt: Date | null;

  @Column({ name: 'refunded_at', type: 'datetime', nullable: true })
  refundedAt: Date | null;

  @OneToMany(() => ReturnItem, item => item.returnRequest, { cascade: true })
  items: ReturnItem[];

  @OneToMany(() => ReturnStatusHistory, history => history.returnRequest)
  statusHistory: ReturnStatusHistory[];

  @OneToMany(
    () => ReturnNotification,
    notification => notification.returnRequest,
  )
  notifications: ReturnNotification[];

  @OneToOne(() => ReturnRefund, refund => refund.returnRequest)
  refund: ReturnRefund | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
