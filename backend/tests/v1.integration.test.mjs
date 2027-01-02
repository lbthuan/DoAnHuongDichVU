import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { Readable } from 'node:stream';
import { config } from '../src/config.mjs';
import { createRouter } from '../src/http/router.mjs';
import { sendJson, sendXml, soapFaultXml } from '../src/http/respond.mjs';
import { AppError } from '../src/utils/errors.mjs';
import {
  buildInvoiceRequestXml,
  buildInvoiceResponseXml,
  buildWsdlXml,
  getInvoiceLog,
  listInvoiceLogs,
  parseInvoiceRequest,
  parseInvoiceResponseXml,
  processIntegrationOrderCompleted,
  registerIntegrationV1Routes,
  setSoapTransport,
  syncInvoice,
} from '../src/v1/integration.v1.routes.mjs';
import {
  EXCHANGE_NAME,
  INTEGRATION_ORDER_QUEUE,
  LOYALTY_ORDER_QUEUE,
  ORDER_COMPLETED_ROUTING_KEY,
  startIntegrationOrderConsumer,
} from '../src/v1/rabbitmq.mjs';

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
      if (sql.includes('SELECT id, invoice_id, tax_code, status, retry_count FROM invoice_sync_logs')) {
        const matches = logs
          .filter((row) => row.idempotency_key === params[0] && row.status === params[1])
          .sort((a, b) => b.created_at.localeCompare(a.created_at));
        return matches[0] ?? null;
      }
      if (sql.includes('SELECT id FROM invoice_sync_logs') && sql.includes('idempotency_key = ?')) {
        const matches = logs
          .filter((row) => row.idempotency_key === params[0] && row.status === params[1])
          .sort((a, b) => b.created_at.localeCompare(a.created_at));
        return matches[0] ?? null;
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
      if (sql.startsWith('UPDATE invoice_sync_logs')) {
        const [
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
          id,
        ] = params;
        const target = logs.find((row) => row.id === id);
        if (!target) return { changes: 0 };
        Object.assign(target, {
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

const SAMPLE_ORDER_EVENT = {
  eventId: 'evt_test_001',
  idempotencyKey: 'ord_evt_idem_001',
  traceId: 'trc_evt_001',
  orderId: 'ORD-20261218-0099',
  storeId: 'b1',
  cashierId: 'st2',
  customerId: 'CUS-001',
  totalAmount: 135000,
  items: [
    { sku: '8930001&A', quantity: 2, price: 50000 },
    { productId: 'SP-002', quantity: 1, price: 35000 },
  ],
};

test('rabbitmq exports: khai báo queue integration.order.completed', () => {
  assert.equal(EXCHANGE_NAME, 'soa.events');
  assert.equal(ORDER_COMPLETED_ROUTING_KEY, 'order.completed');
  assert.equal(LOYALTY_ORDER_QUEUE, 'loyalty.order.completed');
  assert.equal(INTEGRATION_ORDER_QUEUE, 'integration.order.completed');
  assert.equal(typeof startIntegrationOrderConsumer, 'function');
});

test('buildInvoiceRequestXml đóng gói đúng mẫu 5.2 và parseInvoiceRequest đọc lại chính xác', () => {
  const xml = buildInvoiceRequestXml(SAMPLE_ORDER_EVENT);
  assert.match(xml, /<soapenv:Envelope/);
  assert.match(xml, /<inv:InvoiceRequest>/);
  assert.match(xml, /8930001&amp;A/);

  const parsed = parseInvoiceRequest(xml);
  assert.equal(parsed.idempotencyKey, 'ord_evt_idem_001');
  assert.equal(parsed.orderId, 'ORD-20261218-0099');
  assert.equal(parsed.totalAmount, 135000);
  assert.deepEqual(parsed.items, [
    { sku: '8930001&A', quantity: 2, price: 50000 },
    { sku: 'SP-002', quantity: 1, price: 35000 },
  ]);
});

test('parseInvoiceResponseXml phân biệt InvoiceResponse và soap:Fault', () => {
  const ok = parseInvoiceResponseXml(
    buildInvoiceResponseXml({ invoiceId: 'EINV-2026-12345', taxCode: '0312345678', status: 'SYNCED' })
  );
  assert.deepEqual(ok, {
    ok: true,
    invoiceId: 'EINV-2026-12345',
    taxCode: '0312345678',
    status: 'SYNCED',
  });

  const fault = parseInvoiceResponseXml(soapFaultXml('NCC hoá đơn bảo trì', 'soapenv:Server'));
  assert.equal(fault.ok, false);
  assert.equal(fault.faultCode, 'soapenv:Server');
  assert.match(fault.faultString, /bảo trì/);
});

test('processIntegrationOrderCompleted thành công ngay lần đầu (retryCount = 0)', async () => {
  const db = createMemoryDb();
  const delays = [];

  setSoapTransport(async ({ url, xml, traceId }) => {
    assert.ok(url.endsWith('/soap/invoice'));
    assert.equal(traceId, 'trc_evt_001');
    assert.match(xml, /ORD-20261218-0099/);
    return {
      status: 200,
      xml: buildInvoiceResponseXml({
        invoiceId: 'EINV-2026-50001',
        taxCode: '0312345678',
        status: 'SYNCED',
      }),
    };
  });

  try {
    const res = await processIntegrationOrderCompleted(db, SAMPLE_ORDER_EVENT, {
      sleep: async (ms) => delays.push(ms),
    });
    assert.equal(res.skipped, false);
    assert.equal(res.status, 'SYNCED');
    assert.equal(res.invoiceId, 'EINV-2026-50001');
    assert.equal(res.retryCount, 0);
    assert.deepEqual(delays, []);
    assert.equal(db.logs.length, 1);
    assert.equal(db.logs[0].status, 'SYNCED');
    assert.equal(db.logs[0].retry_count, 0);
  } finally {
    setSoapTransport(null);
  }
});

test('processIntegrationOrderCompleted retry Exponential Backoff (timeout → Fault → SYNCED)', async () => {
  const db = createMemoryDb();
  const delays = [];
  let calls = 0;

  setSoapTransport(async () => {
    calls += 1;
    if (calls === 1) {
      throw new Error('SOAP endpoint quá thời gian phản hồi (5000ms).');
    }
    if (calls === 2) {
      return {
        status: 500,
        xml: soapFaultXml('Lỗi tạm thời phía nhà cung cấp', 'soapenv:Server'),
      };
    }
    return {
      status: 200,
      xml: buildInvoiceResponseXml({
        invoiceId: 'EINV-2026-50002',
        taxCode: '0312345678',
        status: 'SYNCED',
      }),
    };
  });

  try {
    const res = await processIntegrationOrderCompleted(db, SAMPLE_ORDER_EVENT, {
      maxRetries: 3,
      baseDelayMs: 1000,
      sleep: async (ms) => delays.push(ms),
    });

    assert.equal(calls, 3);
    assert.deepEqual(delays, [1000, 2000]);
    assert.equal(res.status, 'SYNCED');
    assert.equal(res.invoiceId, 'EINV-2026-50002');
    assert.equal(res.retryCount, 2);

    assert.equal(db.logs.length, 1);
    assert.equal(db.logs[0].status, 'SYNCED');
    assert.equal(db.logs[0].retry_count, 2);
    assert.equal(db.logs[0].error_message, null);
  } finally {
    setSoapTransport(null);
  }
});

test('processIntegrationOrderCompleted hết 3 lần retry vẫn lỗi → ghi FAILED với retryCount = 3', async () => {
  const db = createMemoryDb();
  const delays = [];
  let calls = 0;

  setSoapTransport(async () => {
    calls += 1;
    return {
      status: 502,
      xml: soapFaultXml(`Fault lần ${calls}`, 'soapenv:Server'),
    };
  });

  try {
    const res = await processIntegrationOrderCompleted(db, SAMPLE_ORDER_EVENT, {
      maxRetries: 3,
      baseDelayMs: 1000,
      sleep: async (ms) => delays.push(ms),
    });

    assert.equal(calls, 4);
    assert.deepEqual(delays, [1000, 2000, 4000]);
    assert.equal(res.status, 'FAILED');
    assert.equal(res.invoiceId, null);
    assert.equal(res.retryCount, 3);
    assert.match(res.errorMessage, /Fault lần 4/);

    assert.equal(db.logs.length, 1);
    assert.equal(db.logs[0].status, 'FAILED');
    assert.equal(db.logs[0].retry_count, 3);
    assert.match(db.logs[0].error_message, /Fault lần 4/);
  } finally {
    setSoapTransport(null);
  }
});

test('processIntegrationOrderCompleted chống trùng theo idempotencyKey', async () => {
  const db = createMemoryDb();
  let calls = 0;

  setSoapTransport(async () => {
    calls += 1;
    return {
      status: 200,
      xml: buildInvoiceResponseXml({
        invoiceId: 'EINV-2026-50003',
        taxCode: '0312345678',
        status: 'SYNCED',
      }),
    };
  });

  try {
    const first = await processIntegrationOrderCompleted(db, SAMPLE_ORDER_EVENT, {
      sleep: async () => {},
    });
    const second = await processIntegrationOrderCompleted(db, SAMPLE_ORDER_EVENT, {
      sleep: async () => {},
    });

    assert.equal(first.status, 'SYNCED');
    assert.equal(second.skipped, true);
    assert.equal(second.reason, 'ALREADY_SYNCED');
    assert.equal(second.invoiceId, 'EINV-2026-50003');
    assert.equal(calls, 1);
    assert.equal(db.logs.length, 1);
  } finally {
    setSoapTransport(null);
  }
});

test('loopback HTTP thật: route nội bộ + POST /soap/invoice chỉ ghi đúng 1 bản ghi SYNCED', async () => {
  const db = createMemoryDb();
  const router = createRouter();
  registerIntegrationV1Routes(router);

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const matched = router.match(req.method ?? 'GET', url.pathname);
    if (!matched.route) {
      sendJson(res, 404, { data: null, error: { code: 'NOT_FOUND', message: 'Not found' } }, '');
      return;
    }

    try {
      if (matched.route.internal && req.headers['x-internal-key'] !== config.internalServiceKey) {
        throw new AppError(401, 'UNAUTHORIZED', 'Invalid internal key');
      }

      const result = await matched.route.handler({ db, req, url, query: {}, params: matched.params });
      if (result && typeof result.xml === 'string') {
        sendXml(res, result.status ?? 200, result.xml, '');
        return;
      }
      sendJson(res, result?.status ?? 200, { data: result?.data ?? null, error: null }, '');
    } catch (error) {
      if (url.pathname.startsWith('/soap/')) {
        sendXml(
          res,
          error instanceof AppError ? error.status : 500,
          soapFaultXml(error.message),
          ''
        );
        return;
      }
      sendJson(
        res,
        error instanceof AppError ? error.status : 500,
        { data: null, error: { code: error.code ?? 'INTERNAL_ERROR', message: error.message } },
        ''
      );
    }
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const soapUrl = `http://127.0.0.1:${port}/soap/invoice`;

  try {
    // 1. Gọi trực tiếp processIntegrationOrderCompleted trỏ vào HTTP server loopback
    const directRes = await processIntegrationOrderCompleted(db, SAMPLE_ORDER_EVENT, {
      soapUrl,
      isDefaultLocalEndpoint: true,
      sleep: async () => {},
    });
    assert.equal(directRes.status, 'SYNCED');
    assert.match(directRes.invoiceId, /^EINV-\d{4}-\d{5}$/);

    // 2. Gọi route nội bộ /internal/integrations/events/order-completed với cùng idempotencyKey
    const payload = JSON.stringify(SAMPLE_ORDER_EVENT);
    const internalRes = await new Promise((resolve, reject) => {
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port,
          path: '/internal/integrations/events/order-completed',
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(payload),
            'X-Internal-Key': config.internalServiceKey,
          },
        },
        (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () =>
            resolve({
              status: res.statusCode,
              body: JSON.parse(Buffer.concat(chunks).toString('utf8')),
            })
          );
        }
      );
      req.on('error', reject);
      req.write(payload);
      req.end();
    });

    assert.equal(internalRes.status, 200);
    assert.equal(internalRes.body.data.skipped, true);
    assert.equal(internalRes.body.data.reason, 'ALREADY_SYNCED');
    assert.equal(internalRes.body.data.invoiceId, directRes.invoiceId);

    // 3. Kiểm tra listInvoiceLogs chỉ có đúng 1 bản ghi SYNCED với đầy đủ XML request/response
    const logs = await listInvoiceLogs(db, {});
    assert.equal(logs.data.length, 1);
    assert.equal(logs.data[0].status, 'SYNCED');
    assert.equal(logs.data[0].invoiceId, directRes.invoiceId);

    const detail = await getInvoiceLog(db, logs.data[0].id);
    assert.match(detail.data.requestXml, /<inv:InvoiceRequest>/);
    assert.match(detail.data.responseXml, /<inv:InvoiceResponse>/);
    assert.match(detail.data.responseXml, new RegExp(directRes.invoiceId));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
