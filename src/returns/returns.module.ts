import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Order } from 'src/order/entities/order.entity';
import { OrderItem } from 'src/order/entities/order-item';
import { SmsModule } from 'src/sms/sms.module';
import { User } from 'src/users/entities/user.entity';
import { WalletModule } from 'src/wallet/wallet.module';

import { ReturnDestination } from './entities/return-destination.entity';
import { ReturnItem } from './entities/return-item.entity';
import { ReturnItemImage } from './entities/return-item-image.entity';
import { ReturnNotification } from './entities/return-notification.entity';
import { ReturnRefund } from './entities/return-refund.entity';
import { ReturnRequest } from './entities/return-request.entity';
import { ReturnStatusHistory } from './entities/return-status-history.entity';
import { ReturnSmsService } from './return-sms.service';
import { ReturnStorageService } from './return-storage.service';
import { AdminReturnsController } from './returns.admin.controller';
import { ReturnsController } from './returns.controller';
import { ReturnsService } from './returns.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      ReturnDestination,
      ReturnRequest,
      ReturnItem,
      ReturnItemImage,
      ReturnStatusHistory,
      ReturnRefund,
      ReturnNotification,
      Order,
      OrderItem,
      User,
    ]),
    WalletModule,
    SmsModule,
  ],
  controllers: [ReturnsController, AdminReturnsController],
  providers: [ReturnsService, ReturnStorageService, ReturnSmsService],
  exports: [ReturnsService],
})
export class ReturnsModule {}
