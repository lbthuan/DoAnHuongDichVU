/**
 * Tiện ích HTTP dùng chung: CORS, envelope JSON, đọc body có giới hạn dung lượng.
 * Mọi response JSON dùng một envelope chuẩn v1:
 * thành công `{ data, meta?, stale?, error: null }`,
 * lỗi `{ data: null, error: { code, message, fields? } }`.
 */
import { config } from '../config.mjs';
import { AppError } from '../utils/errors.mjs';

export const corsHeaders = (origin) => {
  const allowed = config.corsOrigin;
  const allowOrigin = allowed ? (origin === allowed ? origin : allowed) : origin || '*';
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS',
    'Access-Control-Allow-Headers':
      'Accept,Content-Type,Authorization,X-Client-Platform,X-Trace-Id,Idempotency-Key',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
    'Cache-Control': 'no-store',
  };
};

export const sendJson = (res, status, payload, origin) => {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    ...corsHeaders(origin),
  });
  res.end(body);
};

export const sendSuccess = (res, result = {}, origin) => {
  const { data = null, message, meta, status = 200, stale } = result;
  const mergedMeta = { ...(meta ?? {}), ...(message ? { message } : {}) };
  return sendJson(
    res,
    status,
    {
      data,
      ...(Object.keys(mergedMeta).length > 0 ? { meta: mergedMeta } : {}),
      ...(stale !== undefined ? { stale } : {}),
      error: null,
    },
    origin
  );
};

export const sendError = (res, error, origin) => {
  const isAppError = error instanceof AppError;
  if (!isAppError) console.error('[backend] Lỗi không mong muốn:', error);

  const status = isAppError ? error.status : 500;
  sendJson(
    res,
    status,
    {
      data: null,
      error: {
        code: isAppError ? error.code : 'INTERNAL_ERROR',
        message: isAppError ? error.message : 'Máy chủ gặp lỗi không mong muốn.',
        ...(isAppError && error.fields ? { fields: error.fields } : {}),
      },
    },
    origin
  );
};

/** Ghi response XML (SOAP) — không bọc envelope JSON. */
export const sendXml = (res, status, xml, origin) => {
  const body = String(xml ?? '');
  res.writeHead(status, {
    'Content-Type': 'text/xml; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    ...corsHeaders(origin),
  });
  res.end(body);
};

export const escapeXml = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

/** SOAP Fault theo chuẩn SOAP 1.1. */
export const soapFaultXml = (message, faultCode = 'soapenv:Client') =>
  `<?xml version="1.0" encoding="UTF-8"?>\r\n` +
  `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/">\r\n` +
  '  <soapenv:Body>\r\n' +
  '    <soapenv:Fault>\r\n' +
  `      <faultcode>${faultCode}</faultcode>\r\n` +
  `      <faultstring>${escapeXml(message)}</faultstring>\r\n` +
  '    </soapenv:Fault>\r\n' +
  '  </soapenv:Body>\r\n' +
  '</soapenv:Envelope>';

/** Đọc body thô (XML/SOAP); body rỗng → ''. */
export const readTextBody = (req, limit = config.bodyLimitBytes) =>
  new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;

    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new AppError(413, 'PAYLOAD_TOO_LARGE', 'Dữ liệu gửi lên quá lớn.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });

/** Đọc body JSON; body rỗng → {}. */
export const readJsonBody = (req, limit = config.bodyLimitBytes) =>
  new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;

    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new AppError(413, 'PAYLOAD_TOO_LARGE', 'Dữ liệu gửi lên quá lớn.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(new AppError(400, 'VALIDATION_ERROR', 'Dữ liệu gửi lên phải là JSON object.'));
          return;
        }
        resolve(parsed);
      } catch {
        reject(new AppError(400, 'VALIDATION_ERROR', 'Dữ liệu JSON không hợp lệ.'));
      }
    });

    req.on('error', reject);
  });
