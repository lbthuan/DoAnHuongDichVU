/**
 * Integration Service v1 — Hoá đơn điện tử (SOAP giả lập theo mẫu XML của đặc tả,
 * mục 2.7 và 5.2) — Bạn B, 2026-12-18.
 *
 *   - GET  /soap/invoice?wsdl                     (public) → tài liệu WSDL 1.1
 *   - POST /soap/invoice                          (public) → nhận XML InvoiceRequest,
 *     trả XML InvoiceResponse hoặc soap:Fault (lỗi)
 *   - GET  /api/v1/integrations/invoices/logs     (Admin)  → lịch sử đồng bộ, lọc + phân trang
 *   - GET  /api/v1/integrations/invoices/logs/:id (Admin)  → chi tiết 1 log kèm XML gửi/nhận
 *
 * Chưa nối nhà cung cấp thật (MISA/Viettel...). `INVOICE_PROVIDER` hiện chỉ có `mock`.
 * Mỗi lần gọi được ghi vào bảng `invoice_sync_logs` để đối soát; gọi lại cùng
 * `idempotencyKey` trả lại đúng `invoiceId` đã cấp.
 */
import crypto from 'node:crypto';
import { config } from '../config.mjs';
import { escapeXml, readTextBody } from '../http/respond.mjs';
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
 */
export const syncInvoice = async (db, req) => {
  const traceId = truncate(asText(req.headers?.['x-trace-id']) || 'soap-local', 40);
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

    const failedRow = await db.get(
      `SELECT COUNT(*) AS total FROM invoice_sync_logs
       WHERE idempotency_key = ? AND status = ?`,
      input.idempotencyKey,
      'FAILED'
    );
    const retryCount = Number(failedRow?.total ?? 0);

    const invoiceId = newInvoiceId();
    const taxCode = config.invoiceMockTaxCode;
    const status = 'SYNCED';
    const responseXml = buildInvoiceResponseXml({ invoiceId, taxCode, status });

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

    return { xml: responseXml, status: 200 };
  } catch (error) {
    if (error instanceof AppError) {
      await writeFailedLog(db, { traceId, raw, error });
    }
    throw error;
  }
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
};
