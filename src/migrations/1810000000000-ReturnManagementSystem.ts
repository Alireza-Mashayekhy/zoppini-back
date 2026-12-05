import { MigrationInterface, QueryRunner } from 'typeorm';

export class ReturnManagementSystem1810000000000 implements MigrationInterface {
  private async tableExists(
    queryRunner: QueryRunner,
    table: string,
  ): Promise<boolean> {
    const rows: { COUNT: string | number }[] = await queryRunner.query(
      `SELECT COUNT(*) AS COUNT FROM INFORMATION_SCHEMA.TABLES
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`,
      [table],
    );
    return Number(rows?.[0]?.COUNT ?? 0) > 0;
  }

  async up(queryRunner: QueryRunner): Promise<void> {
    if (!(await this.tableExists(queryRunner, 'return_destinations'))) {
      await queryRunner.query(`
        CREATE TABLE \`return_destinations\` (
          \`id\` INT NOT NULL AUTO_INCREMENT,
          \`code\` VARCHAR(80) NOT NULL,
          \`title\` VARCHAR(180) NOT NULL,
          \`address\` VARCHAR(600) NOT NULL,
          \`postal_box\` VARCHAR(40) NOT NULL,
          \`is_active\` TINYINT NOT NULL DEFAULT 1,
          \`is_default\` TINYINT NOT NULL DEFAULT 0,
          \`created_at\` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
          \`updated_at\` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
          PRIMARY KEY (\`id\`),
          UNIQUE KEY \`UQ_return_destinations_code\` (\`code\`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
      `);
    }

    await queryRunner.query(`
      INSERT INTO \`return_destinations\`
        (\`code\`, \`title\`, \`address\`, \`postal_box\`, \`is_active\`, \`is_default\`)
      VALUES
        (
          'ZOPPINI_TEHRAN_RETURN_CENTER',
          'مرکز مرجوعی زوپینی',
          'تهران، خیابان فردوسی، خیابان منوچهری، خیابان ارباب جمشید، پلاک ۱۷، واحد ۲۹، طبقه ۲',
          '1145653154',
          1,
          1
        )
      ON DUPLICATE KEY UPDATE \`code\` = VALUES(\`code\`)
    `);

    if (!(await this.tableExists(queryRunner, 'return_requests'))) {
      await queryRunner.query(`
        CREATE TABLE \`return_requests\` (
          \`id\` INT NOT NULL AUTO_INCREMENT,
          \`tracking_code\` VARCHAR(40) NOT NULL,
          \`order_id\` INT NOT NULL,
          \`order_number\` VARCHAR(40) NOT NULL,
          \`user_id\` INT NOT NULL,
          \`idempotency_key\` VARCHAR(120) NULL,
          \`status\` VARCHAR(40) NOT NULL DEFAULT 'PENDING_REVIEW',
          \`shipping_method\` VARCHAR(40) NOT NULL,
          \`destination_id\` INT NULL,
          \`destination_title\` VARCHAR(180) NOT NULL,
          \`destination_address\` VARCHAR(600) NOT NULL,
          \`destination_postal_box\` VARCHAR(40) NOT NULL,
          \`rejection_reason\` VARCHAR(1000) NULL,
          \`inspection_summary_note\` VARCHAR(1500) NULL,
          \`admin_internal_note\` VARCHAR(1500) NULL,
          \`requested_refund_estimate\` DECIMAL(15,2) NOT NULL DEFAULT 0,
          \`approved_refund_amount\` DECIMAL(15,2) NOT NULL DEFAULT 0,
          \`refunded_amount\` DECIMAL(15,2) NOT NULL DEFAULT 0,
          \`under_review_at\` DATETIME NULL,
          \`approved_at\` DATETIME NULL,
          \`rejected_at\` DATETIME NULL,
          \`received_at\` DATETIME NULL,
          \`inspection_started_at\` DATETIME NULL,
          \`inspected_at\` DATETIME NULL,
          \`refunded_at\` DATETIME NULL,
          \`created_at\` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
          \`updated_at\` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
          PRIMARY KEY (\`id\`),
          UNIQUE KEY \`UQ_return_requests_tracking_code\` (\`tracking_code\`),
          UNIQUE KEY \`UQ_return_requests_idempotency_key\` (\`idempotency_key\`),
          KEY \`IDX_return_requests_order_id\` (\`order_id\`),
          KEY \`IDX_return_requests_user_id\` (\`user_id\`),
          KEY \`IDX_return_requests_status\` (\`status\`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
      `);
    }

    if (!(await this.tableExists(queryRunner, 'return_items'))) {
      await queryRunner.query(`
        CREATE TABLE \`return_items\` (
          \`id\` INT NOT NULL AUTO_INCREMENT,
          \`return_request_id\` INT NOT NULL,
          \`order_item_id\` INT NOT NULL,
          \`product_id\` INT NULL,
          \`variant_id\` INT NULL,
          \`product_title\` VARCHAR(255) NOT NULL,
          \`product_code\` VARCHAR(100) NULL,
          \`variant_sku\` VARCHAR(255) NULL,
          \`color_name\` VARCHAR(120) NULL,
          \`color_code\` VARCHAR(40) NULL,
          \`size_name\` VARCHAR(120) NULL,
          \`product_image\` VARCHAR(500) NULL,
          \`purchased_quantity\` INT NOT NULL,
          \`requested_quantity\` INT NOT NULL,
          \`accepted_quantity\` INT NULL,
          \`rejected_quantity\` INT NULL,
          \`unit_original_price\` DECIMAL(15,2) NOT NULL DEFAULT 0,
          \`unit_paid_price\` DECIMAL(15,2) NOT NULL DEFAULT 0,
          \`line_net_paid_total\` DECIMAL(15,2) NOT NULL DEFAULT 0,
          \`approved_refund_amount\` DECIMAL(15,2) NOT NULL DEFAULT 0,
          \`reason\` VARCHAR(60) NOT NULL,
          \`description\` TEXT NOT NULL,
          \`inspection_checklist\` TEXT NULL,
          \`inspection_passed\` TINYINT NULL,
          \`inspector_note\` VARCHAR(1000) NULL,
          \`inspected_by_user_id\` INT NULL,
          \`inspected_at\` DATETIME NULL,
          \`created_at\` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
          \`updated_at\` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
          PRIMARY KEY (\`id\`),
          KEY \`IDX_return_items_return_request_id\` (\`return_request_id\`),
          KEY \`IDX_return_items_order_item_id\` (\`order_item_id\`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
      `);
    }

    if (!(await this.tableExists(queryRunner, 'return_item_images'))) {
      await queryRunner.query(`
        CREATE TABLE \`return_item_images\` (
          \`id\` INT NOT NULL AUTO_INCREMENT,
          \`return_item_id\` INT NULL,
          \`uploaded_by_user_id\` INT NOT NULL,
          \`order_id\` INT NULL,
          \`order_item_id\` INT NULL,
          \`storage_key\` VARCHAR(255) NOT NULL,
          \`original_name\` VARCHAR(255) NOT NULL,
          \`mime_type\` VARCHAR(80) NOT NULL,
          \`size_bytes\` INT NOT NULL,
          \`created_at\` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
          PRIMARY KEY (\`id\`),
          UNIQUE KEY \`UQ_return_item_images_storage_key\` (\`storage_key\`),
          KEY \`IDX_return_item_images_return_item_id\` (\`return_item_id\`),
          KEY \`IDX_return_item_images_uploaded_by\` (\`uploaded_by_user_id\`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
      `);
    }

    if (!(await this.tableExists(queryRunner, 'return_status_history'))) {
      await queryRunner.query(`
        CREATE TABLE \`return_status_history\` (
          \`id\` INT NOT NULL AUTO_INCREMENT,
          \`return_request_id\` INT NOT NULL,
          \`from_status\` VARCHAR(40) NULL,
          \`to_status\` VARCHAR(40) NOT NULL,
          \`actor_user_id\` INT NULL,
          \`actor_role\` VARCHAR(40) NOT NULL,
          \`actor_name\` VARCHAR(180) NULL,
          \`note\` VARCHAR(1000) NULL,
          \`metadata\` TEXT NULL,
          \`created_at\` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
          PRIMARY KEY (\`id\`),
          KEY \`IDX_return_status_history_request_id\` (\`return_request_id\`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
      `);
    }

    if (!(await this.tableExists(queryRunner, 'return_refunds'))) {
      await queryRunner.query(`
        CREATE TABLE \`return_refunds\` (
          \`id\` INT NOT NULL AUTO_INCREMENT,
          \`return_request_id\` INT NOT NULL,
          \`order_id\` INT NOT NULL,
          \`user_id\` INT NOT NULL,
          \`wallet_id\` INT NOT NULL,
          \`wallet_transaction_id\` INT NOT NULL,
          \`transaction_key\` VARCHAR(191) NOT NULL,
          \`idempotency_key\` VARCHAR(120) NULL,
          \`amount\` DECIMAL(15,2) NOT NULL,
          \`balance_before\` DECIMAL(15,2) NOT NULL,
          \`balance_after\` DECIMAL(15,2) NOT NULL,
          \`approved_by_admin_id\` INT NOT NULL,
          \`approved_by_admin_name\` VARCHAR(180) NULL,
          \`note\` VARCHAR(500) NULL,
          \`items_breakdown\` TEXT NULL,
          \`created_at\` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
          PRIMARY KEY (\`id\`),
          UNIQUE KEY \`UQ_return_refunds_return_request_id\` (\`return_request_id\`),
          UNIQUE KEY \`UQ_return_refunds_wallet_transaction_id\` (\`wallet_transaction_id\`),
          UNIQUE KEY \`UQ_return_refunds_transaction_key\` (\`transaction_key\`),
          UNIQUE KEY \`UQ_return_refunds_idempotency_key\` (\`idempotency_key\`),
          KEY \`IDX_return_refunds_order_id\` (\`order_id\`),
          KEY \`IDX_return_refunds_user_id\` (\`user_id\`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
      `);
    }

    if (!(await this.tableExists(queryRunner, 'return_notifications'))) {
      await queryRunner.query(`
        CREATE TABLE \`return_notifications\` (
          \`id\` INT NOT NULL AUTO_INCREMENT,
          \`return_request_id\` INT NOT NULL,
          \`event_type\` VARCHAR(60) NOT NULL,
          \`dedupe_key\` VARCHAR(140) NOT NULL,
          \`recipient_phone\` VARCHAR(30) NOT NULL,
          \`message\` TEXT NOT NULL,
          \`status\` VARCHAR(30) NOT NULL,
          \`provider_message\` VARCHAR(500) NULL,
          \`sent_at\` DATETIME NULL,
          \`created_at\` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
          PRIMARY KEY (\`id\`),
          UNIQUE KEY \`UQ_return_notifications_dedupe_key\` (\`dedupe_key\`),
          KEY \`IDX_return_notifications_request_id\` (\`return_request_id\`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
      `);
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const tables = [
      'return_notifications',
      'return_refunds',
      'return_status_history',
      'return_item_images',
      'return_items',
      'return_requests',
      'return_destinations',
    ];

    for (const table of tables) {
      if (await this.tableExists(queryRunner, table)) {
        await queryRunner.query(`DROP TABLE \`${table}\``);
      }
    }
  }
}
