/**
 * HTTP Client nội bộ cho giao tiếp đồng bộ Service-to-Service (Đặc tả mục 3).
 *
 * - Chỉ gọi tới cổng nội bộ (127.0.0.1:<port> hoặc <SERVICE>_HOST trong Docker).
 * - Timeout mặc định 5000ms theo đặc tả NFR-10.
 * - Tự động đính kèm X-Trace-Id, X-Internal-Key, X-Internal-Caller và Idempotency-Key.
 */
import crypto from 'node:crypto';
import http from 'node:http';
import { config } from '../config.mjs';
import { AppError } from '../utils/errors.mjs';

let customTransport = null;

/** Cho phép unit test giả lập lời gọi HTTP liên service mà không cần mở socket thật. */
export const setInternalTransport = (fn) => {
  customTransport = fn;
};

export const callInternalService = ({
  service,
  method = 'POST',
  path,
  body = null,
  headers = {},
  caller = 'internal',
  traceId = '',
  idempotencyKey = '',
  timeoutMs = config.internalTimeoutMs,
}) => {
  const effectiveTraceId =
    traceId || `trc_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;

  if (customTransport) {
    return customTransport({
      service,
      method,
      path,
      body,
      headers,
      caller,
      traceId: effectiveTraceId,
      idempotencyKey,
      timeoutMs,
    });
  }

  const port = config.servicePorts[service];
  if (!port) {
    throw new AppError(500, 'INVALID_TARGET_SERVICE', `Service nội bộ không hợp lệ: ${service}`);
  }
  const hostEnv = process.env[`${service.toUpperCase()}_HOST`];
  const host = hostEnv && hostEnv.trim() ? hostEnv.trim() : '127.0.0.1';

  const payload = body !== null && body !== undefined ? JSON.stringify(body) : '';
  const reqHeaders = {
    Accept: 'application/json',
    'X-Internal-Key': config.internalServiceKey,
    'X-Internal-Caller': caller,
    'X-Trace-Id': effectiveTraceId,
    ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    ...(payload
      ? {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Length': Buffer.byteLength(payload),
        }
      : {}),
    ...headers,
  };

  return new Promise((resolve, reject) => {
    const req = http.request(
      { host, port, method, path, headers: reqHeaders, timeout: timeoutMs },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          let parsed = null;
          try {
            parsed = raw ? JSON.parse(raw) : null;
          } catch {
            parsed = null;
          }

          const status = res.statusCode ?? 502;
          if (status >= 200 && status < 300 && parsed && !parsed.error) {
            resolve(parsed.data);
            return;
          }

          const errCode = parsed?.error?.code || 'UPSTREAM_SERVICE_ERROR';
          const errMessage =
            parsed?.error?.message ||
            `Lỗi khi gọi service nội bộ ${service} (${method} ${path} → HTTP ${status})`;
          console.error(
            `[${caller}→${service}] trace=${effectiveTraceId} HTTP ${status} ${errCode}: ${errMessage}`
          );
          reject(new AppError(status >= 400 && status < 600 ? status : 502, errCode, errMessage, parsed?.error?.fields));
        });
      }
    );

    req.on('timeout', () => {
      req.destroy();
      console.error(
        `[${caller}→${service}] trace=${effectiveTraceId} TIMEOUT sau ${timeoutMs}ms (${method} ${path})`
      );
      reject(
        new AppError(
          504,
          'UPSTREAM_TIMEOUT',
          `Service ${service} phản hồi quá thời gian quy định (${timeoutMs}ms).`
        )
      );
    });

    req.on('error', (err) => {
      console.error(
        `[${caller}→${service}] trace=${effectiveTraceId} LỖI MẠNG (${method} ${path}): ${err.message}`
      );
      reject(
        new AppError(
          502,
          'SERVICE_UNAVAILABLE',
          `Không kết nối được tới service ${service}: ${err.message}`
        )
      );
    });

    if (payload) req.write(payload);
    req.end();
  });
};
