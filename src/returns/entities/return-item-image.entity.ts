import { User } from 'src/users/entities/user.entity';
import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';

import { ReturnItem } from './return-item.entity';

@Entity('return_item_images')
export class ReturnItemImage {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column({ name: 'return_item_id', type: 'int', nullable: true })
  returnItemId: number | null;

  @ManyToOne(() => ReturnItem, item => item.images, {
    nullable: true,
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'return_item_id' })
  returnItem: ReturnItem | null;

  @Index()
  @Column({ name: 'uploaded_by_user_id', type: 'int' })
  uploadedByUserId: number;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'uploaded_by_user_id' })
  uploadedBy: User;

  @Column({ name: 'order_id', type: 'int', nullable: true })
  orderId: number | null;

  @Column({ name: 'order_item_id', type: 'int', nullable: true })
  orderItemId: number | null;

  @Index({ unique: true })
  @Column({ name: 'storage_key', type: 'varchar', length: 255 })
  storageKey: string;

  @Column({ name: 'original_name', type: 'varchar', length: 255 })
  originalName: string;

  @Column({ name: 'mime_type', type: 'varchar', length: 80 })
  mimeType: string;

  @Column({ name: 'size_bytes', type: 'int' })
  sizeBytes: number;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
