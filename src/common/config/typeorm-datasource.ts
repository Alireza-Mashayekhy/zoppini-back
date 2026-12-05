import 'dotenv/config';

import { BotInventoryAlertState } from 'src/bot-reports/entities/bot-inventory-alert-state.entity';
import { BotOperator } from 'src/bot-reports/entities/bot-operator.entity';
import { BotOutboxEvent } from 'src/bot-reports/entities/bot-outbox-event.entity';
import { BotSetting } from 'src/bot-reports/entities/bot-setting.entity';
import { CreateBotManagementTables1761465600000 } from 'src/migrations/1761465600000-CreateBotManagementTables';
import { CookieAnalytics1793059200000 } from 'src/migrations/1793059200000-CookieAnalytics';
import { AddSnappayGateway1794000000000 } from 'src/migrations/1794000000000-AddSnappayGateway';
import { TorobOrderTracking1795000000000 } from 'src/migrations/1795000000000-TorobOrderTracking';
import { ReportCategoryEvents1796000000000 } from 'src/migrations/1796000000000-ReportCategoryEvents';
import { AddHediehMallPickup1797000000000 } from 'src/migrations/1797000000000-AddHediehMallPickup';
import { SiteImages1798000000000 } from 'src/migrations/1798000000000-SiteImages';
import { ProductCareInstructionsTitle1799000000000 } from 'src/migrations/1799000000000-ProductCareInstructionsTitle';
import { OrderUpdatedAtPrecision1800000000000 } from 'src/migrations/1800000000000-OrderUpdatedAtPrecision';
import { AddDigipayUgpFields1801000000000 } from 'src/migrations/1801000000000-AddDigipayUgpFields';
import { PromotionSystem1802000000000 } from 'src/migrations/1802000000000-PromotionSystem';
import { AddClubCreditPayment1803000000000 } from 'src/migrations/1803000000000-AddClubCreditPayment';
import { FirstPurchaseGift1804000000000 } from 'src/migrations/1804000000000-FirstPurchaseGift';
import { RahkaranInvoiceSync1805000000000 } from 'src/migrations/1805000000000-RahkaranInvoiceSync';
import { SequentialSaleDiscounts1806000000000 } from 'src/migrations/1806000000000-SequentialSaleDiscounts';
import { CartDiscountEligibility1807000000000 } from 'src/migrations/1807000000000-CartDiscountEligibility';
import { RahkaranReconciliationAndLoyaltyTracking1808000000000 } from 'src/migrations/1808000000000-RahkaranReconciliationAndLoyaltyTracking';
import { FixUserLoyaltyMemberSyncedAtColumn1809000000000 } from 'src/migrations/1809000000000-FixUserLoyaltyMemberSyncedAtColumn';
import { ReturnManagementSystem1810000000000 } from 'src/migrations/1810000000000-ReturnManagementSystem';
import { DataSource } from 'typeorm';

export default new DataSource({
  type: 'mysql',
  host: process.env.DATABASE_HOST ?? 'localhost',
  port: Number(process.env.DATABASE_PORT ?? '3306'),
  username: process.env.DATABASE_USERNAME ?? 'root',
  password: process.env.DATABASE_PASSWORD ?? '',
  database: process.env.DATABASE_NAME ?? 'zoppini_db',
  entities: [BotSetting, BotOperator, BotOutboxEvent, BotInventoryAlertState],
  migrations: [
    CreateBotManagementTables1761465600000,
    CookieAnalytics1793059200000,
    AddSnappayGateway1794000000000,
    TorobOrderTracking1795000000000,
    ReportCategoryEvents1796000000000,
    AddHediehMallPickup1797000000000,
    SiteImages1798000000000,
    ProductCareInstructionsTitle1799000000000,
    OrderUpdatedAtPrecision1800000000000,
    AddDigipayUgpFields1801000000000,
    PromotionSystem1802000000000,
    AddClubCreditPayment1803000000000,
    FirstPurchaseGift1804000000000,
    RahkaranInvoiceSync1805000000000,
    SequentialSaleDiscounts1806000000000,
    CartDiscountEligibility1807000000000,
    RahkaranReconciliationAndLoyaltyTracking1808000000000,
    FixUserLoyaltyMemberSyncedAtColumn1809000000000,
    ReturnManagementSystem1810000000000,
  ],
  synchronize: false,
});
