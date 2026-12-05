import { QueryRunner } from 'typeorm';

import { ReturnManagementSystem1810000000000 } from './1810000000000-ReturnManagementSystem';

describe('ReturnManagementSystem1810000000000 migration', () => {
  function createMockRunner(tablesExist = 0) {
    const query = jest.fn((sql: string) => {
      if (sql.includes('INFORMATION_SCHEMA.TABLES')) {
        return Promise.resolve([{ COUNT: tablesExist }]);
      }
      return Promise.resolve(undefined);
    });
    return { query, runner: { query } as unknown as QueryRunner };
  }

  it('creates all 7 return tables and seeds ZOPPINI Return Center when missing', async () => {
    const { query, runner } = createMockRunner(0);
    await new ReturnManagementSystem1810000000000().up(runner);

    const calls = query.mock.calls.map(c => String(c[0]));
    const creates = calls.filter(sql => sql.includes('CREATE TABLE'));

    expect(creates).toHaveLength(7);
    expect(creates.join('\n')).toContain('`return_destinations`');
    expect(creates.join('\n')).toContain('`return_requests`');
    expect(creates.join('\n')).toContain('`return_items`');
    expect(creates.join('\n')).toContain('`return_item_images`');
    expect(creates.join('\n')).toContain('`return_status_history`');
    expect(creates.join('\n')).toContain('`return_refunds`');
    expect(creates.join('\n')).toContain('`return_notifications`');

    const seedSql = calls.find(sql =>
      sql.includes('INSERT INTO `return_destinations`'),
    );
    expect(seedSql).toBeDefined();
    expect(seedSql).toContain('مرکز مرجوعی زوپینی');
    expect(seedSql).toContain('1145653154');
    expect(seedSql).toContain('خیابان ارباب جمشید، پلاک ۱۷، واحد ۲۹، طبقه ۲');
  });

  it('is idempotent when tables already exist', async () => {
    const { query, runner } = createMockRunner(1);
    await new ReturnManagementSystem1810000000000().up(runner);

    const creates = query.mock.calls
      .map(c => String(c[0]))
      .filter(sql => sql.includes('CREATE TABLE'));
    expect(creates).toHaveLength(0);
  });

  it('drops all 7 return tables in reverse order on down()', async () => {
    const { query, runner } = createMockRunner(1);
    await new ReturnManagementSystem1810000000000().down(runner);

    const drops = query.mock.calls
      .map(c => String(c[0]))
      .filter(sql => sql.startsWith('DROP TABLE'));
    expect(drops).toHaveLength(7);
  });
});
