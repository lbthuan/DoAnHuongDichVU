/**
 * Khởi động cả hệ thống SOA: 7 service nội bộ + API Gateway.
 *
 *   npm start        (không tự khởi động lại)
 *   npm run dev      (--watch: tự khởi động lại khi sửa code)
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../src/config.mjs';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const watch = process.argv.includes('--watch');

const TARGETS = [
  { name: 'identity', file: 'services/identity/server.mjs' },
  { name: 'catalog', file: 'services/catalog/server.mjs' },
  { name: 'inventory', file: 'services/inventory/server.mjs' },
  { name: 'order', file: 'services/order/server.mjs' },
  { name: 'loyalty', file: 'services/loyalty/server.mjs' },
  { name: 'integration', file: 'services/integration/server.mjs' },
  { name: 'report', file: 'services/report/server.mjs' },
  // Gateway đứng cuối để 7 service sẵn sàng nhận request.
  { name: 'gateway', file: 'gateway/server.mjs' },
];

console.log('');
console.log(`  Store Manager SOA — khởi động ${TARGETS.length} tiến trình${watch ? ' (watch)' : ''}`);

const children = [];
let shuttingDown = false;

const killTree = (child) => {
  if (!child.pid) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    return;
  }
  try {
    child.kill('SIGTERM');
  } catch {
    // Tiến trình có thể đã dừng.
  }
};

const stopAll = (code) => {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) killTree(child);
  // Chờ một nhịp để taskkill (Windows) / SIGTERM (Unix) đóng tiến trình con.
  setTimeout(() => process.exit(code), 500);
};

const useSingleDb = process.env.SQL_SINGLE_DB === 'true';

for (const target of TARGETS) {
  const serviceDb = !useSingleDb ? config.serviceDatabases?.[target.name] : undefined;
  const childEnv = serviceDb
    ? { ...process.env, SQL_DATABASE: serviceDb }
    : target.name === 'gateway' && !useSingleDb
      ? { ...process.env, DATABASE_LABEL: 'SQL Server (6 Isolated Microservice DBs)' }
      : process.env;
  const child = spawn(process.execPath, [...(watch ? ['--watch'] : []), target.file], {
    cwd: ROOT_DIR,
    stdio: 'inherit',
    env: childEnv,
  });
  children.push(child);

  child.on('exit', (code, signal) => {
    if (shuttingDown) return;
    console.error(`\n  [${target.name}] đã dừng (${code ?? signal}). Dừng toàn bộ hệ thống.`);
    stopAll(code ?? 1);
  });
}

process.on('SIGINT', () => {
  console.log('\n  Nhận SIGINT, đang dừng hệ thống...');
  stopAll(0);
});
process.on('SIGTERM', () => stopAll(0));
