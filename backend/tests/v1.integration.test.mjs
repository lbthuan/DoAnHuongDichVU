import assert from 'node:assert/strict';
import test from 'node:test';
import { Readable } from 'node:stream';
import { AppError } from '../src/utils/errors.mjs';
import {
  buildInvoiceResponseXml,
  buildWsdlXml,
  getInvoiceLog,
  listInvoiceLogs,
  parseInvoiceRequest,
  syncInvoice,
} from '../src/v1/integration.v1.routes.mjs';

const REQUEST_XML = `<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:inv="http://chainstore.local/soap/invoice">
  <soapenv:Header/>
  <soapenv:Body>
    <inv:InvoiceRequest>
      <inv:idempotencyKey>ord_idem_20261213_0001</inv:idempotencyKey>
      <inv:orderId>ORD-20261213-0001</inv:orderId>
      <inv:totalAmount>255000</inv:totalAmount>
      <inv:items>
        <inv:item>
          <inv:sku>8934567890123</inv:sku>
          <inv:quantity>2</inv:quantity>
          <inv:price>100000</inv:price>
        </inv:item>
        <inv:item>
          <inv:sku>8934567890124</inv:sku>
          <inv:quantity>1</inv:quantity>
          <inv:price>55000</inv:price>
        </inv:item>
      </inv:items>
    </inv:InvoiceRequest>
  </soapenv:Body>
</soapenv:Envelope>`;

const makeReq = (xml, headers = {}) => {
  const stream = Readable.from([Buffer.from(xml, 'utf8')]);
  stream.headers = headers;
  return stream;
};

const createMemoryDb = () => {
  const logs = [];
  let seq = 0;

  const filterStatus = (sql, params) => {
    if (!sql.includes('WHERE status = ?')) return logs;
    return logs.filter((row) => row.status === params[0]);
  };

  return {
    logs,
    async get(sql, ...params) {
      if (sql.includes('FROM invoice_sync_logs') && sql.startsWith('SELECT COUNT(*)') && sql.includes('idempotency_key = ?')) {
        return {
          total: logs.filter(
            (row) => row.idempotency_key === params[0] && row.status === params[1]
          ).length,
        };
      }
      if (sql.startsWith('SELECT COUNT(*) AS total FROM invoice_sync_logs')) {
        return { total: filterStatus(sql, params).length };
      }
      if (sql.includes('FROM invoice_sync_logs WHERE id = ?')) {
        return logs.find((row) => row.id === params[0]) ?? null;
      }
      if (sql.includes('SELECT invoice_id, tax_code, status FROM invoice_sync_logs')) {
        const matches = logs
          .filter((row) => row.idempotency_key === params[0] && row.status === params[1])
          .sort((a, b) => b.created_at.localeCompare(a.created_at));
        return matches[0] ?? null;
      }
      return null;
    },
    async all(sql, ...params) {
      if (!sql.includes('FROM invoice_sync_logs')) return [];
      let rows = [...filterStatus(sql, params)].sort((a, b) =>
        b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id)
      );
      const range = /OFFSET (\d+) ROWS FETCH NEXT (\d+) ROWS ONLY/.exec(sql);
      if (range) {
        const offset = Number(range[1]);
        const size = Number(range[2]);
        rows = rows.slice(offset, offset + size);
      }
      return rows;
    },
    async run(sql, ...params) {
      if (sql.startsWith('INSERT INTO invoice_sync_logs')) {
        const [
          id,
          idempotency_key,
          order_id,
          trace_id,
          status,
          invoice_id,
          tax_code,
          total_amount,
          item_count,
          request_xml,
          response_xml,
          error_message,
          retry_count,
        ] = params;
        seq += 1;
        logs.push({
          id,
          idempotency_key,
          order_id,
          trace_id,
          status,
          invoice_id,
          tax_code,
          total_amount,
          item_count,
          request_xml,
          response_xml,
          error_message,
          retry_count,
          created_at: `2026-12-18T00:00:${String(seq).padStart(2, '0')}Z`,
        });
        return { changes: 1 };
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    },
  };
};

test('parseInvoiceRequest đọc đúng XML mẫu của đặc tả', () => {
  const input = parseInvoiceRequest(REQUEST_XML);
  assert.equal(input.idempotencyKey, 'ord_idem_20261213_0001');
  assert.equal(input.orderId, 'ORD-20261213-0001');
  assert.equal(input.totalAmount, 255000);
  assert.deepEqual(input.items, [
    { sku: '8934567890123', quantity: 2, price: 100000 },
    { sku: '8934567890124', quantity: 1, price: 55000 },
  ]);
});

test('parseInvoiceRequest báo lỗi khi thiếu idempotencyKey', () => {
  const broken = REQUEST_XML.replace(/<inv:idempotencyKey>[^<]*<\/inv:idempotencyKey>/, '');
  assert.throws(
    () => parseInvoiceRequest(broken),
    (error) => error instanceof AppError && error.code === 'VALIDATION_ERROR' && /idempotencyKey/.test(error.message)
  );
});

test('parseInvoiceRequest báo lỗi khi không phải SOAP Envelope', () => {
  assert.throws(
    () => parseInvoiceRequest('<InvoiceRequest></InvoiceRequest>'),
    (error) => error instanceof AppError && error.code === 'VALIDATION_ERROR'
  );
});

test('buildWsdlXml có định nghĩa WSDL và namespace hóa đơn', () => {
  const wsdl = buildWsdlXml();
  assert.match(wsdl, /wsdl:definitions/);
  assert.match(wsdl, /http:\/\/chainstore\.local\/soap\/invoice/);
  assert.match(wsdl, /InvoiceRequest/);
  assert.match(wsdl, /InvoiceResponse/);
});

test('buildInvoiceResponseXml có đủ invoiceId, taxCode, status', () => {
  const xml = buildInvoiceResponseXml({
    invoiceId: 'EINV-2026-88991',
    taxCode: '0312345678',
    status: 'SYNCED',
  });
  assert.match(xml, /<inv:invoiceId>EINV-2026-88991<\/inv:invoiceId>/);
  assert.match(xml, /<inv:taxCode>0312345678<\/inv:taxCode>/);
  assert.match(xml, /<inv:status>SYNCED<\/inv:status>/);
});

test('syncInvoice trả InvoiceResponse và ghi log SYNCED', async () => {
  const db = createMemoryDb();
  const result = await syncInvoice(db, makeReq(REQUEST_XML, { 'x-trace-id': 'trc_test001' }));
  assert.equal(result.status, 200);
  assert.match(result.xml, /<inv:InvoiceResponse>/);
  assert.match(result.xml, /<inv:invoiceId>EINV-\d{4}-\d{5}<\/inv:invoiceId>/);
  assert.match(result.xml, /<inv:taxCode>0312345678<\/inv:taxCode>/);
  assert.match(result.xml, /<inv:status>SYNCED<\/inv:status>/);

  assert.equal(db.logs.length, 1);
  assert.equal(db.logs[0].status, 'SYNCED');
  assert.equal(db.logs[0].idempotency_key, 'ord_idem_20261213_0001');
  assert.equal(db.logs[0].order_id, 'ORD-20261213-0001');
  assert.equal(db.logs[0].item_count, 2);
  assert.equal(db.logs[0].trace_id, 'trc_test001');
});

test('syncInvoice gọi lại cùng idempotencyKey trả đúng invoiceId cũ, không thêm log', async () => {
  const db = createMemoryDb();
  const first = await syncInvoice(db, makeReq(REQUEST_XML));
  const second = await syncInvoice(db, makeReq(REQUEST_XML));
  assert.equal(first.xml, second.xml);
  assert.equal(db.logs.length, 1);
});

test('syncInvoice ghi log FAILED và ném lỗi khi XML thiếu dữ liệu', async () => {
  const db = createMemoryDb();
  const broken = REQUEST_XML.replace(/<inv:orderId>[^<]*<\/inv:orderId>/, '');

  await assert.rejects(
    syncInvoice(db, makeReq(broken, { 'x-trace-id': 'trc_test002' })),
    (error) => error instanceof AppError && error.code === 'VALIDATION_ERROR'
  );
  assert.equal(db.logs.length, 1);
  assert.equal(db.logs[0].status, 'FAILED');
  assert.match(db.logs[0].error_message, /orderId/);
  assert.equal(db.logs[0].trace_id, 'trc_test002');
});

test('listInvoiceLogs lọc theo status và phân trang', async () => {
  const db = createMemoryDb();
  await syncInvoice(db, makeReq(REQUEST_XML));
  const broken = REQUEST_XML
    .replace('ord_idem_20261213_0001', 'ord_idem_broken')
    .replace(/<inv:orderId>[^<]*<\/inv:orderId>/, '');
  await assert.rejects(syncInvoice(db, makeReq(broken)));

  const all = await listInvoiceLogs(db, {});
  assert.equal(all.data.length, 2);
  assert.equal(all.meta.total, 2);
  assert.equal(all.meta.page, 1);
  assert.equal(all.meta.size, 20);

  const failed = await listInvoiceLogs(db, { status: 'failed' });
  assert.equal(failed.data.length, 1);
  assert.equal(failed.data[0].status, 'FAILED');

  const paged = await listInvoiceLogs(db, { page: '2', size: '1' });
  assert.equal(paged.data.length, 1);
  assert.equal(paged.meta.total, 2);
  assert.equal(paged.meta.totalPages, 2);
});

test('listInvoiceLogs báo lỗi khi status không hợp lệ', async () => {
  const db = createMemoryDb();
  await assert.rejects(
    listInvoiceLogs(db, { status: 'PENDING' }),
    (error) => error instanceof AppError && error.code === 'VALIDATION_ERROR'
  );
});

test('getInvoiceLog trả chi tiết log kèm XML request/response', async () => {
  const db = createMemoryDb();
  await syncInvoice(db, makeReq(REQUEST_XML));
  const logId = db.logs[0].id;

  const detail = await getInvoiceLog(db, logId);
  assert.equal(detail.data.id, logId);
  assert.equal(detail.data.status, 'SYNCED');
  assert.equal(detail.data.orderId, 'ORD-20261213-0001');
  assert.equal(detail.data.requestXml, REQUEST_XML);
  assert.match(detail.data.responseXml, /<inv:InvoiceResponse>/);
  assert.match(detail.data.responseXml, /<inv:invoiceId>EINV-\d{4}-\d{5}<\/inv:invoiceId>/);
});

test('getInvoiceLog trả log FAILED với responseXml rỗng và có errorMessage', async () => {
  const db = createMemoryDb();
  const broken = REQUEST_XML.replace(/<inv:orderId>[^<]*<\/inv:orderId>/, '');
  await assert.rejects(syncInvoice(db, makeReq(broken)));

  const detail = await getInvoiceLog(db, db.logs[0].id);
  assert.equal(detail.data.status, 'FAILED');
  assert.equal(detail.data.responseXml, null);
  assert.match(detail.data.errorMessage, /orderId/);
  assert.equal(detail.data.requestXml, broken);
});

test('getInvoiceLog báo 404 khi không tìm thấy log', async () => {
  const db = createMemoryDb();
  await assert.rejects(
    getInvoiceLog(db, 'inv_khong_ton_tai'),
    (error) => error instanceof AppError && error.status === 404 && error.code === 'NOT_FOUND'
  );
});
