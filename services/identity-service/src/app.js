import express from 'express';
import { attachAuthContext } from './middlewares/authContext.middleware.js';
import { errorHandler, notFoundHandler } from './middlewares/error.middleware.js';
import { traceMiddleware } from './middlewares/trace.middleware.js';
import { createRoutes } from './routes/index.js';

export const createApp = (services = {}) => {
  const app = express();

  app.use(express.json({ limit: '1mb' }));
  app.use(traceMiddleware);
  app.use(attachAuthContext);

  app.use(createRoutes(services));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
};
