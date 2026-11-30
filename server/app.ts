import cors from 'cors';
import express from 'express';
import { join } from 'path';
import { createCorsOptions, getAllowedOrigins, isCorsAllowed } from './middlewares/cors';
import { authRouter } from './routes/auth.routes';
import { dashboardRouter } from './routes/dashboard.routes';
import { documentsRouter } from './routes/documents.routes';
import { excelRouter } from './routes/excel.routes';
import { formsRouter } from './routes/forms.routes';
import { healthRouter } from './routes/health.routes';
import { notificationsRouter } from './routes/notifications.routes';
import { paymentsRouter } from './routes/payments.routes';
import { phdRouter } from './routes/phd.routes';
import { profileRouter } from './routes/profile.routes';
import { requestsRouter } from './routes/requests.routes';
import { scientistsRouter } from './routes/scientists.routes';
import { settingsRouter } from './routes/settings.routes';

function wrapRouterAsync(router: express.Router): express.Router {
  const stack = (router as any).stack || [];
  for (const layer of stack) {
    const routeStack = layer?.route?.stack;
    if (!Array.isArray(routeStack)) continue;
    for (const handlerLayer of routeStack) {
      const fn = handlerLayer?.handle;
      if (typeof fn === 'function' && fn.length < 4 && !(fn as any).__uetAsyncWrapped) {
        const wrapped = function (req: any, res: any, next: any) {
          try {
            const ret = fn(req, res, next);
            if (ret && typeof ret.catch === 'function') {
              ret.catch(next);
            }
          } catch (err) {
            next(err);
          }
        };
        (wrapped as any).__uetAsyncWrapped = true;
        handlerLayer.handle = wrapped;
      }
    }
  }
  return router;
}

export async function createApp(options: { vite?: boolean } = {}) {
  const app = express();
  app.set('trust proxy', 1);

  const allowedOrigins = getAllowedOrigins();
  const corsOptions = createCorsOptions();
  app.use(cors(corsOptions));
  app.options('/api/*', cors(corsOptions));

  app.use((req, res, next) => {
    const origin = req.headers.origin as string | undefined;
    if (req.path?.startsWith('/api/') && !isCorsAllowed(origin, allowedOrigins)) {
      return res.status(403).json({ error: 'Origin không được phép truy cập API.' });
    }
    next();
  });

  app.use(express.json({ limit: '5mb' }));

  for (const r of [
    healthRouter,
    authRouter,
    dashboardRouter,
    phdRouter,
    profileRouter,
    scientistsRouter,
    documentsRouter,
    excelRouter,
    formsRouter,
    notificationsRouter,
    paymentsRouter,
    requestsRouter,
    settingsRouter,
  ]) {
    app.use(wrapRouterAsync(r));
  }

  app.use((err: any, req: any, res: any, next: any) => {
    if (err?.type === 'entity.too.large') {
      return res.status(413).json({ error: 'Tệp tải lên vượt quá dung lượng cho phép (tối đa 15 MB).' });
    }
    if (err?.message === 'Not allowed by CORS') {
      return res.status(403).json({ error: 'Origin không được phép truy cập API.' });
    }
    if (req.path?.startsWith('/api/')) {
      console.error('[api error]', err?.message || err);
      return res.status(500).json({ error: err?.message || 'Lỗi hệ thống nội bộ.' });
    }
    next(err);
  });

  const attachVite = options.vite ?? process.env.NODE_ENV !== 'production';
  if (attachVite && process.env.NODE_ENV !== 'test') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (process.env.NODE_ENV === 'production') {
    const distPath = join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(join(distPath, 'index.html'));
    });
  }

  return app;
}
