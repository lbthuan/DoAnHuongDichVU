import crypto from 'node:crypto';

export const traceMiddleware = (req, res, next) => {
  const incomingTrace = req.headers['x-trace-id'];
  const traceId =
    typeof incomingTrace === 'string' && incomingTrace.trim() !== ''
      ? incomingTrace.trim()
      : `trc_${crypto.randomUUID()}`;

  const rawPlatform = String(req.headers['x-client-platform'] || 'web')
    .trim()
    .toLowerCase();
  const clientPlatform = rawPlatform === 'mobile' ? 'mobile' : 'web';

  req.traceId = traceId;
  req.clientPlatform = clientPlatform;
  res.setHeader('X-Trace-Id', traceId);
  next();
};

