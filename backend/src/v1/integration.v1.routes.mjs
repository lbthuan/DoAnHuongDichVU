/**
 * Integration Service v1 — Hoá đơn điện tử (SOAP giả lập theo mẫu XML của đặc tả,
 * mục 2.7 và 5.2) — Bạn B, 2026-12-18.
 *
 *   - GET  /soap/invoice?wsdl                     (public) → tài liệu WSDL 1.1
 *   - POST /soap/invoice                          (public) → nhận XML InvoiceRequest,
 *     trả XML InvoiceResponse hoặc soap:Fault (lỗi)
 *   - GET  /api/v1/integrations/invoices/logs     (Admin)  → lịch sử đồng bộ, lọc + phân trang
 *   - GET  /api/v1/integrations/invoices/logs/:id (Admin)  → chi tiết 1 log kèm XML gửi/nhận
 *   - POST /internal/integrations/events/order-completed (internal) → nhận sự kiện dự phòng khi chưa bật RabbitMQ
 *
 * Chưa nối nhà cung cấp thật (MISA/Viettel...). `INVOICE_PROVIDER` hiện chỉ có `mock`.
 * Mỗi lần gọi được ghi vào bảng `invoice_sync_logs` để đối soát; gọi lại cùng
 * `idempotencyKey` trả lại đúng `invoiceId` đã cấp.
 * Khi nhận sự kiện `order.completed` từ RabbitMQ (queue `integration.order.completed`),
 * service tự đóng gói XML InvoiceRequest, gửi SOAP kèm Retry Exponential Backoff
 * (1s → 2s → 4s, tối đa 3 lần retry) và cập nhật kết quả vào `invoice_sync_logs`.
 */
import crypto from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import { config } from '../config.mjs';
import { escapeXml, readJsonBody, readTextBody } from '../http/respond.mjs';
import { badRequest, notFound, AppError, hasFields } from '../utils/errors.mjs';
import { newId } from '../utils/ids.mjs';

export const SOAP_ENV_NS = 'http://schemas.xmlsoap.org/soap/envelope/';
export const INVOICE_NS = 'http://chainstore.local/soap/invoice';
export const MAX_SOAP_BODY_BYTES = 200_000;

const asText = (value) => (typeof value === 'string' ? value.trim() : '');

/* ------------------------------------------------------------------ */
/*  Đọc / ghép XML đơn giản (không cần thư viện ngoài)                 */
/* ------------------------------------------------------------------ */

const XML_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** Giải mã entity XML cơ bản (&amp;, &lt;, &gt;, &quot;, &apos;, &#NN;). */
export const decodeXml = (text = '') =>
  String(text)
    .replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1')
    .replace(/&(#x?[0-9a-fA-F]+|amp|lt|gt|quot|apos);/g, (match, code) => {
      if (code.startsWith('#')) {
        const hex = code[1] === 'x' || code[1] === 'X';
        const point = Number.parseInt(code.slice(hex ? 2 : 1), hex ? 16 : 10);
        return Number.isFinite(point) ? String.fromCodePoint(point) : match;
      }
      return XML_ENTITIES[code] ?? match;
    });

const tagPattern = (name) => `(?:[\\w.-]+:)?${name}(?:\\s[^>]*)?`;

/** Lấy nội dung thô (chưa giải mã) của các khối <name>…</name>. */
const xmlBlocks = (xml, name) => {
  const pattern = new RegExp(`<${tagPattern(name)}>([\\s\\S]*?)</(?:[\\w.-]+:)?${name}>`, 'g');
  return [...String(xml).matchAll(pattern)].map((match) => match[1]);
};

/** Giá trị text (đã giải mã) của thẻ đầu tiên, không có → null. */
export const pickXmlTag = (xml, name) => {
  const [block] = xmlBlocks(xml, name);
  return block === undefined ? null : decodeXml(block).trim();
};

/* ------------------------------------------------------------------ */
/*  InvoiceRequest / InvoiceResponse                                   */
/* ------------------------------------------------------------------ */

/**
 * Tách XML InvoiceRequest theo mẫu đặc tả 5.2.
 * Ném AppError 400 (VALIDATION_ERROR) khi thiếu/sai dữ liệu.
 */
export const parseInvoiceRequest = (xml) => {
  const raw = typeof xml === 'string' ? xml.trim() : '';
  if (!raw) throw badRequest('Body SOAP rỗng.');
  if (!xmlBlocks(raw, 'Envelope').length || !xmlBlocks(raw, 'Body').length) {
    throw badRequest('XML không đúng cấu trúc SOAP Envelope/Body.');
  }
  const [requestXml] = xmlBlocks(raw, 'InvoiceRequest');
  if (!requestXml) throw badRequest('Thiếu phần tử InvoiceRequest.');

  const idempotencyKey = pickXmlTag(requestXml, 'idempotencyKey') ?? '';
  const orderId = pickXmlTag(requestXml, 'orderId') ?? '';
  const totalAmountRaw = pickXmlTag(requestXml, 'totalAmount') ?? '';
  const itemBlocks = xmlBlocks(requestXml, 'item');

  const fields = {};
  if (!idempotencyKey) fields.idempotencyKey = 'Thiếu idempotencyKey.';
  else if (idempotencyKey.length > 64) fields.idempotencyKey = 'idempotencyKey tối đa 64 ký tự.';
  if (!orderId) fields.orderId = 'Thiếu orderId.';
  else if (orderId.length > 40) fields.orderId = 'orderId tối đa 40 ký tự.';

  const totalAmount = Number(totalAmountRaw);
  if (!totalAmountRaw || !Number.isFinite(totalAmount) || totalAmount < 0) {
    fields.totalAmount = 'totalAmount phải là số không âm.';
  }

  const items = itemBlocks.map((block) => {
    const sku = pickXmlTag(block, 'sku') ?? '';
    const quantityRaw = pickXmlTag(block, 'quantity') ?? '';
    const priceRaw = pickXmlTag(block, 'price') ?? '';
    const quantity = Number(quantityRaw);
    const price = Number(priceRaw);
    return { sku, quantity, price, quantityRaw, priceRaw };
  });

  if (items.length === 0) {
    fields.items = 'Cần ít nhất một dòng hàng (item).';
  } else {
    items.forEach((item, index) => {
      if (!item.sku) fields[`items[${index}].sku`] = 'Thiếu sku.';
      if (!item.quantityRaw || !Number.isInteger(item.quantity) || item.quantity < 1) {
        fields[`items[${index}].quantity`] = 'quantity phải là số nguyên dương.';
      }
      if (!item.priceRaw || !Number.isFinite(item.price) || item.price < 0) {
        fields[`items[${index}].price`] = 'price phải là số không âm.';
      }
    });
  }

  if (hasFields(fields)) {
    throw badRequest(
      `Dữ liệu InvoiceRequest không hợp lệ: ${Object.values(fields).join(' ')}`,
      fields
    );
  }

  return {
    idempotencyKey,
    orderId,
    totalAmount,
    items: items.map(({ sku, quantity, price }) => ({ sku, quantity, price })),
  };
};

/** XML InvoiceRequest theo mẫu đặc tả 5.2 từ sự kiện `order.completed`. */
export const buildInvoiceRequestXml = (event = {}) => {
  const idempotencyKey = truncate(
    asText(event.idempotencyKey) || (asText(event.orderId) ? `order:${asText(event.orderId)}` : ''),
    64
  );
  const orderId = truncate(asText(event.orderId), 40);
  const totalAmount = Math.trunc(Number(event.totalAmount ?? 0));
  const rawItems = Array.isArray(event.items) ? event.items : [];

  const itemsXml = rawItems
    .map((item) => {
      const sku = asText(item?.sku || item?.productId);
      const quantity = Math.trunc(Number(item?.quantity ?? 0));
      const price = Math.trunc(Number(item?.price ?? 0));
      return (
        '        <inv:item>\n' +
        `          <inv:sku>${escapeXml(sku)}</inv:sku>\n` +
        `          <inv:quantity>${escapeXml(quantity)}</inv:quantity>\n` +
        `          <inv:price>${escapeXml(price)}</inv:price>\n` +
        '        </inv:item>'
      );
    })
    .join('\n');

  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    `<soapenv:Envelope xmlns:soapenv="${SOAP_ENV_NS}" xmlns:inv="${INVOICE_NS}">\n` +
    '  <soapenv:Header/>\n' +
    '  <soapenv:Body>\n' +
    '    <inv:InvoiceRequest>\n' +
    `      <inv:idempotencyKey>${escapeXml(idempotencyKey)}</inv:idempotencyKey>\n` +
    `      <inv:orderId>${escapeXml(orderId)}</inv:orderId>\n` +
    `      <inv:totalAmount>${escapeXml(totalAmount)}</inv:totalAmount>\n` +
    (itemsXml ? `      <inv:items>\n${itemsXml}\n      </inv:items>\n` : '      <inv:items/>\n') +
    '    </inv:InvoiceRequest>\n' +
    '  </soapenv:Body>\n' +
    '</soapenv:Envelope>'
  );
};

/** Đọc XML phản hồi SOAP (InvoiceResponse hoặc soap:Fault). */
export const parseInvoiceResponseXml = (xml) => {
  const raw = typeof xml === 'string' ? xml.trim() : '';
  if (!raw) {
    return { ok: false, errorMessage: 'Phản hồi SOAP rỗng.' };
  }

  const [faultBlock] = xmlBlocks(raw, 'Fault');
  if (faultBlock !== undefined) {
    const faultCode = pickXmlTag(faultBlock, 'faultcode') || 'soapenv:Server';
    const faultString = pickXmlTag(faultBlock, 'faultstring') || 'SOAP Fault không xác định.';
    return { ok: false, faultCode, faultString, errorMessage: `${faultCode}: ${faultString}` };
  }

  const [responseBlock] = xmlBlocks(raw, 'InvoiceResponse');
  if (!responseBlock) {
    return {
      ok: false,
      errorMessage: 'Phản hồi SOAP không hợp lệ (thiếu InvoiceResponse hoặc invoiceId).',
    };
  }

  const invoiceId = pickXmlTag(responseBlock, 'invoiceId');
  if (!invoiceId) {
    return {
      ok: false,
      errorMessage: 'Phản hồi SOAP không hợp lệ (thiếu InvoiceResponse hoặc invoiceId).',
    };
  }

  return {
    ok: true,
    invoiceId,
    taxCode: pickXmlTag(responseBlock, 'taxCode') || config.invoiceMockTaxCode,
    status: pickXmlTag(responseBlock, 'status') || 'SYNCED',
  };
};

/** XML InvoiceResponse theo mẫu đặc tả 5.2. */
export const buildInvoiceResponseXml = ({ invoiceId, taxCode, status }) =>
  '<?xml version="1.0" encoding="UTF-8"?>\n' +
  `<soapenv:Envelope xmlns:soapenv="${SOAP_ENV_NS}" xmlns:inv="${INVOICE_NS}">\n` +
  '  <soapenv:Body>\n' +
  '    <inv:InvoiceResponse>\n' +
  `      <inv:invoiceId>${escapeXml(invoiceId)}</inv:invoiceId>\n` +
  `      <inv:taxCode>${escapeXml(taxCode)}</inv:taxCode>\n` +
  `      <inv:status>${escapeXml(status)}</inv:status>\n` +
  '    </inv:InvoiceResponse>\n' +
  '  </soapenv:Body>\n' +
  '</soapenv:Envelope>';

/** Sinh mã hoá đơn giả: EINV-<năm>-<5 chữ số>. */
export const newInvoiceId = (year = new Date().getFullYear()) =>
  `EINV-${year}-${crypto.randomInt(10000, 100000)}`;

/* ------------------------------------------------------------------ */
/*  WSDL 1.1                                                           */
/* ------------------------------------------------------------------ */

export const buildWsdlXml = (serviceUrl = `http://localhost:${config.gatewayPort}/soap/invoice`) =>
  '<?xml version="1.0" encoding="UTF-8"?>\n' +
  '<wsdl:definitions xmlns:wsdl="http://schemas.xmlsoap.org/wsdl/"\n' +
  '  xmlns:soap="http://schemas.xmlsoap.org/wsdl/soap/"\n' +
  '  xmlns:xsd="http://www.w3.org/2001/XMLSchema"\n' +
  `  xmlns:tns="${INVOICE_NS}"\n` +
  '  name="InvoiceService"\n' +
  `  targetNamespace="${INVOICE_NS}">\n` +
  '  <wsdl:types>\n' +
  `    <xsd:schema targetNamespace="${INVOICE_NS}" elementFormDefault="qualified">\n` +
  '      <xsd:element name="InvoiceRequest">\n' +
  '        <xsd:complexType>\n' +
  '          <xsd:sequence>\n' +
  '            <xsd:element name="idempotencyKey" type="xsd:string"/>\n' +
  '            <xsd:element name="orderId" type="xsd:string"/>\n' +
  '            <xsd:element name="totalAmount" type="xsd:int"/>\n' +
  '            <xsd:element name="items">\n' +
  '              <xsd:complexType>\n' +
  '                <xsd:sequence>\n' +
  '                  <xsd:element name="item" minOccurs="1" maxOccurs="unbounded">\n' +
  '                    <xsd:complexType>\n' +
  '                      <xsd:sequence>\n' +
  '                        <xsd:element name="sku" type="xsd:string"/>\n' +
  '                        <xsd:element name="quantity" type="xsd:int"/>\n' +
  '                        <xsd:element name="price" type="xsd:int"/>\n' +
  '                      </xsd:sequence>\n' +
  '                    </xsd:complexType>\n' +
  '                  </xsd:element>\n' +
  '                </xsd:sequence>\n' +
  '              </xsd:complexType>\n' +
  '            </xsd:element>\n' +
  '          </xsd:sequence>\n' +
  '        </xsd:complexType>\n' +
  '      </xsd:element>\n' +
  '      <xsd:element name="InvoiceResponse">\n' +
  '        <xsd:complexType>\n' +
  '          <xsd:sequence>\n' +
  '            <xsd:element name="invoiceId" type="xsd:string"/>\n' +
  '            <xsd:element name="taxCode" type="xsd:string"/>\n' +
  '            <xsd:element name="status" type="xsd:string"/>\n' +
  '          </xsd:sequence>\n' +
  '        </xsd:complexType>\n' +
  '      </xsd:element>\n' +
  '    </xsd:schema>\n' +
  '  </wsdl:types>\n' +
  '  <wsdl:message name="InvoiceRequestMessage">\n' +
  '    <wsdl:part name="parameters" element="tns:InvoiceRequest"/>\n' +
  '  </wsdl:message>\n' +
  '  <wsdl:message name="InvoiceResponseMessage">\n' +
  '    <wsdl:part name="parameters" element="tns:InvoiceResponse"/>\n' +
  '  </wsdl:message>\n' +
  '  <wsdl:portType name="InvoicePortType">\n' +
  '    <wsdl:operation name="SyncInvoice">\n' +
  '      <wsdl:input message="tns:InvoiceRequestMessage"/>\n' +
  '      <wsdl:output message="tns:InvoiceResponseMessage"/>\n' +
  '    </wsdl:operation>\n' +
  '  </wsdl:portType>\n' +
  '  <wsdl:binding name="InvoiceBinding" type="tns:InvoicePortType">\n' +
  '    <soap:binding style="document" transport="http://schemas.xmlsoap.org/soap/http"/>\n' +
  '    <wsdl:operation name="SyncInvoice">\n' +
  `      <soap:operation soapAction="${INVOICE_NS}/SyncInvoice"/>\n` +
  '      <wsdl:input>\n' +
  '        <soap:body use="literal"/>\n' +
  '      </wsdl:input>\n' +
  '      <wsdl:output>\n' +
  '        <soap:body use="literal"/>\n' +
  '      </wsdl:output>\n' +
  '    </wsdl:operation>\n' +
  '  </wsdl:binding>\n' +
  '  <wsdl:service name="InvoiceService">\n' +
  '    <wsdl:port name="InvoicePort" binding="tns:InvoiceBinding">\n' +
  `      <soap:address location="${escapeXml(serviceUrl)}"/>\n` +
  '    </wsdl:port>\n' +
  '  </wsdl:service>\n' +
  '</wsdl:definitions>';

/* ------------------------------------------------------------------ */
/*  Ghi log & xử lý POST /soap/invoice                                 */
/* ------------------------------------------------------------------ */

const truncate = (text, max) => {
  const value = String(text ?? '');
  return value.length > max ? value.slice(0, max) : value;
};

const insertLog = (db, entry) =>
  db.run(
    `INSERT INTO invoice_sync_logs
       (id, idempotency_key, order_id, trace_id, status, invoice_id, tax_code,
        total_amount, item_count, request_xml, response_xml, error_message, retry_count)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    entry.id,
    entry.idempotencyKey,
    entry.orderId,
    entry.traceId,
    entry.status,
    entry.invoiceId,
    entry.taxCode,
    entry.totalAmount,
    entry.itemCount,
    entry.requestXml,
    entry.responseXml,
    entry.errorMessage,
    entry.retryCount
  );

const updateLog = (db, id, entry) =>
  db.run(
    `UPDATE invoice_sync_logs
     SET trace_id = ?, status = ?, invoice_id = ?, tax_code = ?,
         total_amount = ?, item_count = ?, request_xml = ?, response_xml = ?,
         error_message = ?, retry_count = ?
     WHERE id = ?`,
    entry.traceId,
    entry.status,
    entry.invoiceId,
    entry.taxCode,
    entry.totalAmount,
    entry.itemCount,
    entry.requestXml,
    entry.responseXml,
    entry.errorMessage,
    entry.retryCount,
    id
  );

/** Ghi log lỗi (best-effort — không che lỗi gốc). */
const writeFailedLog = async (db, { traceId, raw, error }) => {
  const safeNumber = (value) => {
    const num = Number(value);
    return Number.isFinite(num) ? Math.trunc(num) : null;
  };
  try {
    await insertLog(db, {
      id: newId('inv'),
      idempotencyKey: truncate(pickXmlTag(raw, 'idempotencyKey'), 64) || null,
      orderId: truncate(pickXmlTag(raw, 'orderId'), 40) || null,
      traceId,
      status: 'FAILED',
      invoiceId: null,
      taxCode: null,
      totalAmount: safeNumber(pickXmlTag(raw, 'totalAmount')),
      itemCount: xmlBlocks(raw, 'item').length,
      requestXml: truncate(raw, 200_000) || null,
      responseXml: null,
      errorMessage: truncate(error?.message ?? 'Lỗi không xác định.', 400),
      retryCount: 0,
    });
  } catch (logError) {
    console.error('[integration] Không ghi được log lỗi hoá đơn:', logError.message);
  }
};

/**
 * Xử lý POST /soap/invoice. Trả `{ xml, status }` là InvoiceResponse.
 * Lỗi dữ liệu → ghi log FAILED rồi ném lại để app.mjs trả soap:Fault.
 * Khi consumer nội bộ gọi loopback (đính kèm x-internal-caller + x-internal-key),
 * bỏ qua bước ghi log trong syncInvoice để tránh ghi đúp dòng (consumer tự quản lý retry_count).
 */
export const syncInvoice = async (db, req) => {
  const traceId = truncate(asText(req.headers?.['x-trace-id']) || 'soap-local', 40);
  const isInternalConsumer =
    req.headers?.['x-internal-caller'] === 'integration-order-consumer' &&
    req.headers?.['x-internal-key'] === config.internalServiceKey;
  let raw = '';
  try {
    raw = await readTextBody(req, MAX_SOAP_BODY_BYTES);
    const input = parseInvoiceRequest(raw);

    const previous = await db.get(
      `SELECT invoice_id, tax_code, status FROM invoice_sync_logs
       WHERE idempotency_key = ? AND status = ? ORDER BY created_at DESC`,
      input.idempotencyKey,
      'SYNCED'
    );

    if (previous?.invoice_id) {
      // Gọi lại cùng idempotencyKey → trả đúng hoá đơn đã cấp, không ghi thêm log.
      return {
        xml: buildInvoiceResponseXml({
          invoiceId: previous.invoice_id,
          taxCode: previous.tax_code,
          status: previous.status,
        }),
        status: 200,
      };
    }

    const invoiceId = newInvoiceId();
    const taxCode = config.invoiceMockTaxCode;
    const status = 'SYNCED';
    const responseXml = buildInvoiceResponseXml({ invoiceId, taxCode, status });

    if (!isInternalConsumer) {
      const failedRow = await db.get(
        `SELECT COUNT(*) AS total FROM invoice_sync_logs
         WHERE idempotency_key = ? AND status = ?`,
        input.idempotencyKey,
        'FAILED'
      );
      const retryCount = Number(failedRow?.total ?? 0);

      await insertLog(db, {
        id: newId('inv'),
        idempotencyKey: input.idempotencyKey,
        orderId: truncate(input.orderId, 40),
        traceId,
        status,
        invoiceId,
        taxCode,
        totalAmount: Math.trunc(input.totalAmount),
        itemCount: input.items.length,
        requestXml: raw,
        responseXml,
        errorMessage: null,
        retryCount,
      });
    }

    return { xml: responseXml, status: 200 };
  } catch (error) {
    if (error instanceof AppError && !isInternalConsumer) {
      await writeFailedLog(db, { traceId, raw, error });
    }
    throw error;
  }
};

/* ------------------------------------------------------------------ */
/*  RabbitMQ Consumer / Fallback + Retry Exponential Backoff           */
/* ------------------------------------------------------------------ */

let customSoapTransport = null;

/** Cho phép unit test giả lập lời gọi SOAP HTTP mà không cần mở socket thật. */
export const setSoapTransport = (fn) => {
  customSoapTransport = fn;
};

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Gửi XML InvoiceRequest qua HTTP/HTTPS POST tới endpoint SOAP. */
export const sendSoapHttpRequest = ({
  url,
  xml,
  traceId = 'rmq-integration',
  timeoutMs = config.invoiceSoapTimeoutMs,
  isDefaultLocalEndpoint = false,
}) => {
  const payload = String(xml ?? '');
  let parsedUrl;
  try {
    parsedUrl = new URL(url);
  } catch {
    return Promise.reject(new Error(`URL SOAP không hợp lệ: ${url}`));
  }

  const client = parsedUrl.protocol === 'https:' ? https : http;
  const headers = {
    Accept: 'text/xml, application/xml, */*',
    'Content-Type': 'text/xml; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload, 'utf8'),
    SOAPAction: `"${INVOICE_NS}/SyncInvoice"`,
    'X-Trace-Id': traceId,
    ...(isDefaultLocalEndpoint
      ? {
          'X-Internal-Caller': 'integration-order-consumer',
          'X-Internal-Key': config.internalServiceKey,
        }
      : {}),
  };

  return new Promise((resolve, reject) => {
    const req = client.request(
      {
        protocol: parsedUrl.protocol,
        hostname: parsedUrl.hostname,
        port: parsedUrl.port || (parsedUrl.protocol === 'https:' ? 443 : 80),
        path: `${parsedUrl.pathname}${parsedUrl.search}`,
        method: 'POST',
        headers,
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 502,
            xml: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error(`SOAP endpoint quá thời gian phản hồi (${timeoutMs}ms).`));
    });
    req.on('error', reject);
    req.write(payload);
    req.end();
  });
};

/** Nhận diện URL trỏ về chính endpoint /soap/invoice của Integration Service (hoặc Gateway). */
export const isSelfSoapEndpoint = (url) => {
  try {
    const parsed = new URL(String(url ?? ''));
    const normalizedPath = parsed.pathname.replace(/\/+$/, '');
    if (normalizedPath !== '/soap/invoice') return false;
    const hostname = parsed.hostname.toLowerCase();
    const selfHosts = new Set([
      '127.0.0.1',
      'localhost',
      '::1',
      '[::1]',
      '0.0.0.0',
      'integration-service',
      'api-gateway',
      String(config.serviceHosts?.integration ?? '').toLowerCase(),
    ]);
    if (!selfHosts.has(hostname)) return false;
    const port = parsed.port ? Number(parsed.port) : parsed.protocol === 'https:' ? 443 : 80;
    return port === Number(config.servicePorts.integration) || port === Number(config.gatewayPort);
  } catch {
    return false;
  }
};

/**
 * Xử lý sự kiện `order.completed` từ RabbitMQ (hoặc internal fallback):
 * - Đóng gói XML InvoiceRequest (mục 5.2).
 * - Gửi sang SOAP endpoint kèm Retry Exponential Backoff (mặc định 1s → 2s → 4s, tối đa 3 lần retry).
 * - Đảm bảo idempotent theo idempotencyKey và cập nhật duy nhất 1 bản ghi trong invoice_sync_logs.
 */
export const processIntegrationOrderCompleted = async (db, event = {}, options = {}) => {
  const orderId = truncate(asText(event?.orderId), 40);
  const idempotencyKey = truncate(
    asText(event?.idempotencyKey) || (orderId ? `order:${orderId}` : ''),
    64
  );
  if (!idempotencyKey) {
    return { skipped: true, reason: 'INVALID_EVENT' };
  }

  const traceId = truncate(asText(event?.traceId) || 'rmq-integration', 40);
  const totalAmount = Number.isFinite(Number(event?.totalAmount))
    ? Math.trunc(Number(event.totalAmount))
    : null;
  const itemCount = Array.isArray(event?.items) ? event.items.length : 0;

  const syncedRow = await db.get(
    `SELECT id, invoice_id, tax_code, status, retry_count FROM invoice_sync_logs
     WHERE idempotency_key = ? AND status = ? ORDER BY created_at DESC`,
    idempotencyKey,
    'SYNCED'
  );
  if (syncedRow?.invoice_id) {
    return {
      skipped: true,
      reason: 'ALREADY_SYNCED',
      logId: syncedRow.id,
      invoiceId: syncedRow.invoice_id,
      taxCode: syncedRow.tax_code,
      status: 'SYNCED',
      retryCount: Number(syncedRow.retry_count ?? 0),
    };
  }

  const requestXml = buildInvoiceRequestXml({
    ...event,
    orderId,
    idempotencyKey,
  });

  const existingFailed = await db.get(
    `SELECT id FROM invoice_sync_logs
     WHERE idempotency_key = ? AND status = ? ORDER BY created_at DESC`,
    idempotencyKey,
    'FAILED'
  );
  let logId = existingFailed?.id ?? null;

  const upsertSyncLog = async (entry) => {
    if (entry.status === 'SYNCED' && entry.idempotencyKey) {
      const existingSynced = await db.get(
        `SELECT id, invoice_id, tax_code, retry_count FROM invoice_sync_logs
         WHERE idempotency_key = ? AND status = ? ORDER BY created_at DESC`,
        entry.idempotencyKey,
        'SYNCED'
      );
      if (existingSynced?.id && existingSynced.id !== logId) {
        const previousFailedId = logId;
        logId = existingSynced.id;
        await db.run(
          `UPDATE invoice_sync_logs SET retry_count = ?, error_message = NULL WHERE id = ?`,
          entry.retryCount,
          existingSynced.id
        );
        if (previousFailedId) {
          await db.run('DELETE FROM invoice_sync_logs WHERE id = ?', previousFailedId).catch(() => {});
        }
        return logId;
      }
    }

    if (logId) {
      await updateLog(db, logId, entry);
      return logId;
    }

    const newLogId = newId('inv');
    try {
      await insertLog(db, { id: newLogId, ...entry });
      logId = newLogId;
      return logId;
    } catch (err) {
      if (entry.status === 'SYNCED' && (err?.number === 2601 || err?.number === 2627)) {
        const winner = await db.get(
          `SELECT id FROM invoice_sync_logs
           WHERE idempotency_key = ? AND status = ? ORDER BY created_at DESC`,
          entry.idempotencyKey,
          'SYNCED'
        );
        if (winner?.id) {
          logId = winner.id;
          return logId;
        }
      }
      throw err;
    }
  };

  const defaultLocalSoapUrl = `http://127.0.0.1:${config.servicePorts.integration}/soap/invoice`;
  const soapUrl = options.soapUrl ?? (config.invoiceSoapUrl || defaultLocalSoapUrl);
  const isDefaultLocalEndpoint =
    options.isDefaultLocalEndpoint ??
    ((!options.soapUrl && !config.invoiceSoapUrl) || isSelfSoapEndpoint(soapUrl));
  const maxRetries = options.maxRetries ?? config.invoiceMaxRetries;
  const baseDelayMs = options.baseDelayMs ?? config.invoiceRetryBaseDelayMs;
  const timeoutMs = options.timeoutMs ?? config.invoiceSoapTimeoutMs;
  const sleep = options.sleep ?? defaultSleep;
  const transport = options.transport ?? customSoapTransport ?? sendSoapHttpRequest;

  let lastError = 'Đồng bộ hoá đơn thất bại.';

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    if (attempt > 0) {
      const delayMs = baseDelayMs * 2 ** (attempt - 1);
      await sleep(delayMs);
    }

    let responseXml = null;
    try {
      const response = await transport({
        url: soapUrl,
        xml: requestXml,
        traceId,
        timeoutMs,
        isDefaultLocalEndpoint,
      });
      responseXml = typeof response?.xml === 'string' ? response.xml : null;
      const status = Number(response?.status ?? 502);
      const parsed = parseInvoiceResponseXml(responseXml ?? '');

      if (status >= 200 && status < 300 && parsed.ok) {
        await upsertSyncLog({
          idempotencyKey,
          orderId: orderId || null,
          traceId,
          status: 'SYNCED',
          invoiceId: parsed.invoiceId,
          taxCode: parsed.taxCode,
          totalAmount,
          itemCount,
          requestXml,
          responseXml,
          errorMessage: null,
          retryCount: attempt,
        });

        return {
          skipped: false,
          logId,
          status: 'SYNCED',
          invoiceId: parsed.invoiceId,
          taxCode: parsed.taxCode,
          retryCount: attempt,
        };
      }

      lastError = parsed.ok
        ? `SOAP endpoint trả mã HTTP ${status}.`
        : parsed.errorMessage || `SOAP endpoint trả mã HTTP ${status}.`;
    } catch (error) {
      lastError = error?.message || 'Lỗi kết nối SOAP endpoint.';
    }

    await upsertSyncLog({
      idempotencyKey,
      orderId: orderId || null,
      traceId,
      status: 'FAILED',
      invoiceId: null,
      taxCode: null,
      totalAmount,
      itemCount,
      requestXml,
      responseXml: responseXml ? truncate(responseXml, 200_000) : null,
      errorMessage: truncate(lastError, 400),
      retryCount: attempt,
    });
  }

  return {
    skipped: false,
    logId,
    status: 'FAILED',
    invoiceId: null,
    taxCode: null,
    retryCount: maxRetries,
    errorMessage: truncate(lastError, 400),
  };
};

/* ------------------------------------------------------------------ */
/*  GET /api/v1/integrations/invoices/logs                             */
/* ------------------------------------------------------------------ */

const LOG_STATUSES = ['SYNCED', 'FAILED'];

const parsePositiveInt = (raw, fallback, field, max) => {
  const text = asText(raw);
  if (!text) return fallback;
  const value = Number(text);
  if (!Number.isInteger(value) || value < 1) {
    throw badRequest(`Tham số ${field} không hợp lệ.`, { [field]: 'Phải là số nguyên dương.' });
  }
  return max && value > max ? max : value;
};

export const mapInvoiceLog = (row) => ({
  id: row.id,
  idempotencyKey: row.idempotency_key,
  orderId: row.order_id,
  traceId: row.trace_id,
  status: row.status,
  invoiceId: row.invoice_id,
  taxCode: row.tax_code,
  totalAmount: row.total_amount,
  itemCount: row.item_count,
  errorMessage: row.error_message,
  retryCount: row.retry_count,
  createdAt: row.created_at,
});

export const listInvoiceLogs = async (db, query = {}) => {
  const rawStatus = asText(query.status).toUpperCase();
  let status = '';
  if (rawStatus && rawStatus !== 'ALL') {
    if (!LOG_STATUSES.includes(rawStatus)) {
      throw badRequest('Trạng thái log không hợp lệ.', {
        status: 'Chỉ nhận SYNCED | FAILED.',
      });
    }
    status = rawStatus;
  }
  const page = parsePositiveInt(query.page, 1, 'page');
  const size = parsePositiveInt(query.size, 20, 'size', 100);

  const where = status ? ' WHERE status = ?' : '';
  const params = status ? [status] : [];

  const totalRow = await db.get(
    `SELECT COUNT(*) AS total FROM invoice_sync_logs${where}`,
    ...params
  );
  const total = Number(totalRow?.total ?? 0);
  const offset = (page - 1) * size;

  const rows = await db.all(
    `SELECT id, idempotency_key, order_id, trace_id, status, invoice_id, tax_code,
            total_amount, item_count, error_message, retry_count, created_at
     FROM invoice_sync_logs${where}
     ORDER BY created_at DESC, id DESC
     OFFSET ${offset} ROWS FETCH NEXT ${size} ROWS ONLY`,
    ...params
  );

  return {
    data: rows.map(mapInvoiceLog),
    meta: {
      page,
      size,
      total,
      totalPages: Math.max(1, Math.ceil(total / size)),
    },
  };
};

export const getInvoiceLog = async (db, logId) => {
  const id = asText(logId);
  if (!id) throw badRequest('Thiếu mã log hoá đơn.');

  const row = await db.get(
    `SELECT id, idempotency_key, order_id, trace_id, status, invoice_id, tax_code,
            total_amount, item_count, request_xml, response_xml, error_message, retry_count, created_at
     FROM invoice_sync_logs WHERE id = ?`,
    id
  );
  if (!row) throw notFound('Không tìm thấy log đồng bộ hoá đơn.');

  return {
    data: {
      ...mapInvoiceLog(row),
      requestXml: row.request_xml,
      responseXml: row.response_xml,
    },
  };
};

/* ------------------------------------------------------------------ */
/*  Routes                                                             */
/* ------------------------------------------------------------------ */

export const registerIntegrationV1Routes = (router) => {
  // GET /soap/invoice?wsdl — tài liệu WSDL, công khai cho đối tác SOAP.
  router.get(
    '/soap/invoice',
    async ({ query }) => {
      if (!('wsdl' in query)) throw badRequest('Thiếu tham số ?wsdl.');
      return { xml: buildWsdlXml(), status: 200 };
    },
    { public: true }
  );

  // POST /soap/invoice — nhận XML InvoiceRequest, trả XML InvoiceResponse.
  router.post(
    '/soap/invoice',
    async ({ db, req }) => syncInvoice(db, req),
    { public: true }
  );

  // GET /api/v1/integrations/invoices/logs — Admin xem lịch sử đồng bộ.
  router.get(
    '/api/v1/integrations/invoices/logs',
    async ({ db, query }) => listInvoiceLogs(db, query),
    { roles: ['ADMIN'], permission: null }
  );

  // GET /api/v1/integrations/invoices/logs/:id — Admin xem chi tiết 1 log kèm XML.
  router.get(
    '/api/v1/integrations/invoices/logs/:id',
    async ({ db, params }) => getInvoiceLog(db, params.id),
    { roles: ['ADMIN'], permission: null }
  );

  // INTERNAL: nhận sự kiện order.completed dự phòng khi máy dev chưa bật RabbitMQ.
  router.post(
    '/internal/integrations/events/order-completed',
    async ({ db, req }) => ({
      data: await processIntegrationOrderCompleted(db, await readJsonBody(req)),
    }),
    { internal: true }
  );
};
