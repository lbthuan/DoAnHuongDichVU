/**
 * Idempotency-Key Contract dùng chung (Đặc tả mục 4 & NFR-09).
 *
 * Bảng `dbo.idempotency_keys`:
 *   UNIQUE([key], service_name) · TTL = 24 giờ · SHA-256 request_hash.
 */
import crypto from 'node:crypto';
import { AppError, badRequest } from '../utils/errors.mjs';
import { newId } from '../utils/ids.mjs';

const stableStringify = (value) => {
  if (value === null || value === undefined || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
};

export const hashRequestPayload = (payload) =>
  crypto.createHash('sha256').update(stableStringify(payload ?? {})).digest('hex');

export const requireIdempotencyKey = (req) => {
  const raw = req.headers['idempotency-key'];
  const key = typeof raw === 'string' ? raw.trim() : '';
  if (!key) {
    throw badRequest('Thiếu header Idempotency-Key bắt buộc cho giao dịch này.', {
      'Idempotency-Key': 'Bắt buộc (UUID hoặc chuỗi tối đa 64 ký tự)',
    });
  }
  if (key.length > 64) {
    throw badRequest('Idempotency-Key không được vượt quá 64 ký tự.', {
      'Idempotency-Key': 'Tối đa 64 ký tự',
    });
  }
  return key;
};

/**
 * Thực thi hàm `work()` dưới sự bảo vệ của Idempotency-Key.
 * Nếu `(key, serviceName)` đã hoàn tất (SUCCESS) và cùng hash -> trả ngay kết quả cũ.
 */
export const executeIdempotent = async (
  db,
  { key, serviceName, payload, ttlHours = 24 },
  work
) => {
  const requestHash = hashRequestPayload(payload);
  const now = new Date();

  const existing = await db.get(
    'SELECT * FROM idempotency_keys WHERE [key] = ? AND service_name = ?',
    key,
    serviceName
  );

  if (existing) {
    const expired = existing.expires_at && new Date(existing.expires_at).getTime() <= now.getTime();
    if (expired || existing.status === 'FAILED') {
      await db.run('DELETE FROM idempotency_keys WHERE id = ?', existing.id);
    } else {
      if (existing.request_hash !== requestHash) {
        throw new AppError(
          409,
          'IDEMPOTENCY_KEY_CONFLICT',
          'Idempotency-Key này đã được sử dụng với dữ liệu yêu cầu khác.'
        );
      }
      if (existing.status === 'SUCCESS' && existing.response_payload) {
        const saved = JSON.parse(existing.response_payload);
        return {
          status: existing.response_status ?? 200,
          data: saved.data,
          ...(saved.meta ? { meta: saved.meta } : {}),
          replayed: true,
        };
      }
      if (existing.status === 'PROCESSING') {
        throw new AppError(
          409,
          'IDEMPOTENCY_IN_PROGRESS',
          'Giao dịch với Idempotency-Key này đang được xử lý.'
        );
      }
    }
  }

  const id = newId('idem');
  const expiresAt = new Date(now.getTime() + ttlHours * 60 * 60 * 1000);

  try {
    await db.run(
      `INSERT INTO idempotency_keys
         (id, [key], service_name, request_hash, status, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      id,
      key,
      serviceName,
      requestHash,
      'PROCESSING',
      expiresAt,
      now
    );
  } catch (err) {
    // Hai request song song cùng lúc chạm UNIQUE([key], service_name)
    const concurrent = await db.get(
      'SELECT * FROM idempotency_keys WHERE [key] = ? AND service_name = ?',
      key,
      serviceName
    );
    if (concurrent?.status === 'SUCCESS' && concurrent.response_payload) {
      if (concurrent.request_hash !== requestHash) {
        throw new AppError(
          409,
          'IDEMPOTENCY_KEY_CONFLICT',
          'Idempotency-Key này đã được sử dụng với dữ liệu yêu cầu khác.'
        );
      }
      const saved = JSON.parse(concurrent.response_payload);
      return {
        status: concurrent.response_status ?? 200,
        data: saved.data,
        ...(saved.meta ? { meta: saved.meta } : {}),
        replayed: true,
      };
    }
    throw new AppError(
      409,
      'IDEMPOTENCY_IN_PROGRESS',
      'Giao dịch với Idempotency-Key này đang được xử lý.',
      err?.fields
    );
  }

  try {
    const result = await work();
    const status = result?.status ?? 200;
    const serialized = JSON.stringify({
      data: result?.data ?? null,
      ...(result?.meta ? { meta: result.meta } : {}),
    });
    await db.run(
      `UPDATE idempotency_keys
       SET status = ?, response_status = ?, response_payload = ?
       WHERE id = ?`,
      'SUCCESS',
      status,
      serialized,
      id
    );
    return result;
  } catch (error) {
    await db
      .run('UPDATE idempotency_keys SET status = ? WHERE id = ?', 'FAILED', id)
      .catch(() => {});
    throw error;
  }
};

/** Dọn dẹp định kỳ bản ghi FAILED hoặc quá hạn TTL 24 giờ. */
export const purgeExpiredIdempotencyKeys = async (db) => {
  const res = await db.run(
    `DELETE FROM idempotency_keys
     WHERE status = N'FAILED' OR expires_at <= ?`,
    new Date()
  );
  return res.changes;
};
