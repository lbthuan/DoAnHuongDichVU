/**
 * Kết nối RabbitMQ cho giao tiếp sự kiện bất đồng bộ (Đặc tả mục 4):
 *   Topic Exchange    : soa.events (durable)
 *   Routing Key       : order.completed
 *   Loyalty Queue     : loyalty.order.completed (durable)
 *   Integration Queue : integration.order.completed (durable)
 *
 * Hỗ trợ cơ chế tự chịu lỗi (Service Autonomy - NFR-02):
 * - Khi RabbitMQ đang chạy: phát/nhận message qua AMQP 0-9-1 (`amqplib`) với manual ack.
 * - Khi môi trường dev chưa bật RabbitMQ container: Order Service không bị lỗi thanh toán
 *   (UC-10 7a), tự động chuyển tiếp sự kiện bất đồng bộ sang endpoint nội bộ của Loyalty
 *   và Integration, đồng thời định kỳ thử kết nối lại RabbitMQ ở nền.
 */
import amqplib from 'amqplib';
import { config } from '../config.mjs';
import { callInternalService } from './httpClient.mjs';

export const EXCHANGE_NAME = 'soa.events';
export const ORDER_COMPLETED_ROUTING_KEY = 'order.completed';
export const LOYALTY_ORDER_QUEUE = 'loyalty.order.completed';
export const INTEGRATION_ORDER_QUEUE = 'integration.order.completed';

let pubConnection = null;
let pubChannel = null;
let pubConnecting = null;
let lastBrokerWarnAt = 0;
let amqpConnector = (url, options) => amqplib.connect(url, options);

/** Cho phép unit test giả lập kết nối AMQP để kiểm chứng lỗi channel/reconnect. */
export const setAmqpConnector = (fn) => {
  amqpConnector = fn ?? ((url, options) => amqplib.connect(url, options));
};

/** Reset trạng thái publisher channel (dùng trong unit test hoặc khi cần kết nối lại). */
export const resetRabbitmqPublisherState = () => {
  pubChannel = null;
  pubConnection = null;
  pubConnecting = null;
};

/** Tính timeout dự phòng cho fallback gọi Integration (bao gồm toàn bộ lượt gọi + backoff). */
export const computeIntegrationFallbackTimeoutMs = (cfg = config) => {
  const maxRetries = Number(cfg.invoiceMaxRetries ?? 3);
  const soapTimeoutMs = Number(cfg.invoiceSoapTimeoutMs ?? 5000);
  const baseDelayMs = Number(cfg.invoiceRetryBaseDelayMs ?? 1000);
  const totalDelayMs = maxRetries > 0 ? baseDelayMs * (2 ** maxRetries - 1) : 0;
  return Math.max(20_000, (maxRetries + 1) * soapTimeoutMs + totalDelayMs + 2_000);
};

const warnBrokerOnce = (tag, message) => {
  const now = Date.now();
  if (now - lastBrokerWarnAt > 30_000) {
    lastBrokerWarnAt = now;
    console.warn(`[rabbitmq:${tag}] ${message}`);
  }
};

const ensurePublisherChannel = async () => {
  if (pubChannel) return pubChannel;
  if (pubConnecting) return pubConnecting;

  pubConnecting = (async () => {
    try {
      const conn = await amqpConnector(config.rabbitmqUrl, { timeout: 2500 });
      conn.on('error', () => {
        pubChannel = null;
        pubConnection = null;
      });
      conn.on('close', () => {
        pubChannel = null;
        pubConnection = null;
      });
      const ch = await conn.createChannel();
      ch.on('error', (err) => {
        warnBrokerOnce('publisher-channel', `Lỗi AMQP publisher channel: ${err?.message ?? err}`);
        if (pubChannel === ch) pubChannel = null;
      });
      ch.on('close', () => {
        if (pubChannel === ch) pubChannel = null;
      });
      await ch.assertExchange(EXCHANGE_NAME, 'topic', { durable: true });
      await ch.assertQueue(LOYALTY_ORDER_QUEUE, { durable: true });
      await ch.bindQueue(LOYALTY_ORDER_QUEUE, EXCHANGE_NAME, ORDER_COMPLETED_ROUTING_KEY);
      await ch.assertQueue(INTEGRATION_ORDER_QUEUE, { durable: true });
      await ch.bindQueue(INTEGRATION_ORDER_QUEUE, EXCHANGE_NAME, ORDER_COMPLETED_ROUTING_KEY);
      pubConnection = conn;
      pubChannel = ch;
      console.log(`  [rabbitmq:order] Đã kết nối RabbitMQ (${config.rabbitmqUrl})`);
      return ch;
    } catch (err) {
      warnBrokerOnce(
        'publisher',
        `RabbitMQ chưa sẵn sàng tại ${config.rabbitmqUrl} (${err.message}) — dùng chế độ dự phòng bất đồng bộ nội bộ.`
      );
      return null;
    } finally {
      pubConnecting = null;
    }
  })();

  return pubConnecting;
};

/**
 * Phát sự kiện `order.completed` bất đồng bộ (không bao giờ làm fail đơn hàng đã COMPLETED).
 */
export const publishOrderCompletedEvent = async (eventPayload) => {
  const channel = await ensurePublisherChannel();
  if (channel) {
    try {
      const buffer = Buffer.from(JSON.stringify(eventPayload), 'utf8');
      channel.publish(EXCHANGE_NAME, ORDER_COMPLETED_ROUTING_KEY, buffer, {
        persistent: true,
        contentType: 'application/json',
        messageId: eventPayload.eventId,
        timestamp: Date.now(),
        headers: {
          'x-trace-id': eventPayload.traceId ?? '',
          'x-idempotency-key': eventPayload.idempotencyKey ?? '',
        },
      });
      return { transport: 'rabbitmq', published: true };
    } catch (err) {
      console.error(`[rabbitmq:publisher] Lỗi publish message: ${err.message}`);
      pubChannel = null;
    }
  }

  // Fallback bất đồng bộ trong trường hợp máy dev chưa bật RabbitMQ container
  setImmediate(() => {
    callInternalService({
      service: 'loyalty',
      method: 'POST',
      path: '/internal/loyalty/events/order-completed',
      body: eventPayload,
      caller: 'order-event-fallback',
      traceId: eventPayload.traceId,
      idempotencyKey: eventPayload.eventId,
    }).catch((err) => {
      console.error(
        `[rabbitmq:fallback] Chưa gửi được order.completed sang Loyalty (${eventPayload.orderId}): ${err.message}`
      );
    });

    callInternalService({
      service: 'integration',
      method: 'POST',
      path: '/internal/integrations/events/order-completed',
      body: eventPayload,
      caller: 'order-event-fallback',
      traceId: eventPayload.traceId,
      idempotencyKey: eventPayload.idempotencyKey || eventPayload.eventId,
      timeoutMs: computeIntegrationFallbackTimeoutMs(),
    }).catch((err) => {
      console.error(
        `[rabbitmq:fallback] Chưa gửi được order.completed sang Integration (${eventPayload.orderId}): ${err.message}`
      );
    });
  });

  return { transport: 'async-fallback', published: true };
};

/**
 * Helper khởi động AMQP consumer dùng chung cho các service lắng nghe `order.completed`.
 * Tự động kết nối lại mỗi 15 giây nếu RabbitMQ khởi động sau service.
 */
const startOrderQueueConsumer = ({ tag, queueName, onOrderCompleted }) => {
  let stopped = false;
  let activeConn = null;
  let activeChannel = null;
  let reconnectTimer = null;

  const scheduleReconnect = () => {
    if (stopped || reconnectTimer) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connectConsumer();
    }, 15_000);
    reconnectTimer.unref?.();
  };

  const connectConsumer = async () => {
    if (stopped) return;
    try {
      const conn = await amqpConnector(config.rabbitmqUrl, { timeout: 2500 });
      if (stopped) {
        await conn.close().catch(() => {});
        return;
      }
      activeConn = conn;
      conn.on('error', () => {});
      conn.on('close', () => {
        activeChannel = null;
        activeConn = null;
        if (!stopped) scheduleReconnect();
      });

      const ch = await conn.createChannel();
      activeChannel = ch;
      ch.on('error', (err) => {
        warnBrokerOnce(`${tag}-channel`, `Lỗi AMQP consumer channel: ${err?.message ?? err}`);
        if (activeChannel === ch) activeChannel = null;
      });
      ch.on('close', () => {
        if (activeChannel === ch) activeChannel = null;
      });
      await ch.assertExchange(EXCHANGE_NAME, 'topic', { durable: true });
      await ch.assertQueue(queueName, { durable: true });
      await ch.bindQueue(queueName, EXCHANGE_NAME, ORDER_COMPLETED_ROUTING_KEY);
      await ch.prefetch(10);

      console.log(
        `  [rabbitmq:${tag}] Đang lắng nghe sự kiện "${ORDER_COMPLETED_ROUTING_KEY}" trên queue "${queueName}"`
      );

      await ch.consume(queueName, async (msg) => {
        if (!msg) return;
        try {
          const payload = JSON.parse(msg.content.toString('utf8'));
          await onOrderCompleted(payload);
          ch.ack(msg);
        } catch (err) {
          console.error(`[rabbitmq:${tag}] Lỗi xử lý sự kiện order.completed:`, err.message);
          const redelivered = !!msg.fields?.redelivered;
          // Tránh vòng lặp vô hạn nếu payload hỏng; thử lại 1 lần nếu lỗi tạm thời.
          ch.nack(msg, false, !redelivered);
        }
      });
    } catch (err) {
      warnBrokerOnce(
        `${tag}-consumer`,
        `Chưa kết nối được RabbitMQ tại ${config.rabbitmqUrl} (${err.message}). Sẽ tự thử lại ở nền.`
      );
      scheduleReconnect();
    }
  };

  connectConsumer();

  return () => {
    stopped = true;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    if (activeChannel) activeChannel.close().catch(() => {});
    if (activeConn) activeConn.close().catch(() => {});
  };
};

/**
 * Khởi động Consumer của Loyalty Service lắng nghe queue `loyalty.order.completed`.
 */
export const startLoyaltyOrderConsumer = (onOrderCompleted) =>
  startOrderQueueConsumer({
    tag: 'loyalty',
    queueName: LOYALTY_ORDER_QUEUE,
    onOrderCompleted,
  });

/**
 * Khởi động Consumer của Integration Service lắng nghe queue `integration.order.completed`.
 */
export const startIntegrationOrderConsumer = (onOrderCompleted) =>
  startOrderQueueConsumer({
    tag: 'integration',
    queueName: INTEGRATION_ORDER_QUEUE,
    onOrderCompleted,
  });
