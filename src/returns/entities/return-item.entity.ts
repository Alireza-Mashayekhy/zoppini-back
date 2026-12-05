import { OrderItem } from 'src/order/entities/order-item';
import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

import { InspectionChecklist, ReturnReason } from '../returns.enums';
import { ReturnItemImage } from './return-item-image.entity';
import { ReturnRequest } from './return-request.entity';

@Entity('return_items')
export class ReturnItem {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column({ name: 'return_request_id', type: 'int' })
  returnRequestId: number;

  @ManyToOne(() => ReturnRequest, request => request.items, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'return_request_id' })
  returnRequest: ReturnRequest;

  @Index()
  @Column({ name: 'order_item_id', type: 'int' })
  orderItemId: number;

  @ManyToOne(() => OrderItem, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'order_item_id' })
  orderItem: OrderItem;

  @Column({ name: 'product_id', type: 'int', nullable: true })
  productId: number | null;

  @Column({ name: 'variant_id', type: 'int', nullable: true })
  variantId: number | null;

  @Column({ name: 'product_title', type: 'varchar', length: 255 })
  productTitle: string;

  @Column({
    name: 'product_code',
    type: 'varchar',
    length: 100,
    nullable: true,
  })
  productCode: string | null;

  @Column({ name: 'variant_sku', type: 'varchar', length: 255, nullable: true })
  variantSku: string | null;

  @Column({ name: 'color_name', type: 'varchar', length: 120, nullable: true })
  colorName: string | null;

  @Column({ name: 'color_code', type: 'varchar', length: 40, nullable: true })
  colorCode: string | null;

  @Column({ name: 'size_name', type: 'varchar', length: 120, nullable: true })
  sizeName: string | null;

  @Column({
    name: 'product_image',
    type: 'varchar',
    length: 500,
    nullable: true,
  })
  productImage: string | null;

  @Column({ name: 'purchased_quantity', type: 'int' })
  purchasedQuantity: number;

  @Column({ name: 'requested_quantity', type: 'int' })
  requestedQuantity: number;

  @Column({ name: 'accepted_quantity', type: 'int', nullable: true })
  acceptedQuantity: number | null;

  @Column({ name: 'rejected_quantity', type: 'int', nullable: true })
  rejectedQuantity: number | null;

  @Column({
    name: 'unit_original_price',
    type: 'decimal',
    precision: 15,
    scale: 2,
    default: 0,
  })
  unitOriginalPrice: number;

  @Column({
    name: 'unit_paid_price',
    type: 'decimal',
    precision: 15,
    scale: 2,
    default: 0,
  })
  unitPaidPrice: number;

  @Column({
    name: 'line_net_paid_total',
    type: 'decimal',
    precision: 15,
    scale: 2,
    default: 0,
  })
  lineNetPaidTotal: number;

  @Column({
    name: 'approved_refund_amount',
    type: 'decimal',
    precision: 15,
    scale: 2,
    default: 0,
  })
  approvedRefundAmount: number;

  @Column({ type: 'varchar', length: 60 })
  reason: ReturnReason;

  @Column({ type: 'text' })
  description: string;

  @Column({
    name: 'inspection_checklist',
    type: 'simple-json',
    nullable: true,
  })
  inspectionChecklist: InspectionChecklist | null;

  @Column({ name: 'inspection_passed', type: 'boolean', nullable: true })
  inspectionPassed: boolean | null;

  @Column({
    name: 'inspector_note',
    type: 'varchar',
    length: 1000,
    nullable: true,
  })
  inspectorNote: string | null;

  @Column({ name: 'inspected_by_user_id', type: 'int', nullable: true })
  inspectedByUserId: number | null;

  @Column({ name: 'inspected_at', type: 'datetime', nullable: true })
  inspectedAt: Date | null;

  @OneToMany(() => ReturnItemImage, image => image.returnItem)
  images: ReturnItemImage[];

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
