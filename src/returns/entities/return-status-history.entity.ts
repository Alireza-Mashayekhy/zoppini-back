import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';

import { ReturnStatus } from '../returns.enums';
import { ReturnRequest } from './return-request.entity';

@Entity('return_status_history')
export class ReturnStatusHistory {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column({ name: 'return_request_id', type: 'int' })
  returnRequestId: number;

  @ManyToOne(() => ReturnRequest, request => request.statusHistory, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'return_request_id' })
  returnRequest: ReturnRequest;

  @Column({ name: 'from_status', type: 'varchar', length: 40, nullable: true })
  fromStatus: ReturnStatus | null;

  @Column({ name: 'to_status', type: 'varchar', length: 40 })
  toStatus: ReturnStatus;

  @Column({ name: 'actor_user_id', type: 'int', nullable: true })
  actorUserId: number | null;

  @Column({ name: 'actor_role', type: 'varchar', length: 40 })
  actorRole: 'customer' | 'admin' | 'system';

  @Column({ name: 'actor_name', type: 'varchar', length: 180, nullable: true })
  actorName: string | null;

  @Column({ type: 'varchar', length: 1000, nullable: true })
  note: string | null;

  @Column({ type: 'simple-json', nullable: true })
  metadata: Record<string, unknown> | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
