import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { config } from '../config/index.js';
import { closeDatabase, getPool } from './connection.js';

const shouldSkipBatch = (batch) => {
  const normalized = batch.replace(/--.*$/gm, '').trim();
  return (
    /^IF\s+DB_ID\s*\(/i.test(normalized) ||
    /^USE\s+\[?IdentityDB\]?/i.test(normalized)
  );
};

const runInitSql = async (pool, sqlFilePath) => {
  const rawSql = fs.readFileSync(sqlFilePath, 'utf8');
  const batches = rawSql
    .split(/^\s*GO\s*$/gim)
    .map((batch) => batch.trim())
    .filter((batch) => batch.length > 0 && !shouldSkipBatch(batch));

  for (const batch of batches) {
    await pool.request().batch(batch);
  }
};

/**
 * Khởi tạo bảng và dữ liệu seed cho IdentityDB (an toàn khi chạy nhiều lần).
 */
export const initDatabase = async ({ reset = false } = {}) => {
  const pool = await getPool();

  if (reset) {
    await pool.request().batch(`
      DROP TABLE IF EXISTS dbo.refresh_tokens;
      DROP TABLE IF EXISTS dbo.user_sessions;
      DROP TABLE IF EXISTS dbo.users;
      DROP TABLE IF EXISTS dbo.stores;
    `);
  }

  await runInitSql(pool, config.initSqlFile);
};

const isDirectCli =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectCli) {
  const reset = process.argv.includes('--reset');
  initDatabase({ reset })
    .then(() => {
      console.log(`[identity-service] Khởi tạo ${config.sql.database} thành công.`);
      return closeDatabase();
    })
    .catch(async (error) => {
      console.error(`[identity-service] Lỗi khởi tạo ${config.sql.database}:`, error.message);
      await closeDatabase();
      process.exit(1);
    });
}

