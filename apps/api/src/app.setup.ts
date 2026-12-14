import { INestApplication, ValidationPipe, VersioningType } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ChatTransport, ChatIoAdapter } from './modules/chat/chat-transport';
import { json, raw, urlencoded, type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import type { EnvConfig } from './common/config/env.validation';
import { GlobalHttpExceptionFilter } from './common/filters/global-http-exception.filter';
import { setupSwagger } from './common/swagger/swagger.setup';

export function configureApp(app: INestApplication): void {
  const configService = app.get<ConfigService<EnvConfig, true>>(ConfigService);

  app.useWebSocketAdapter(new ChatIoAdapter(app, app.get(ChatTransport)));
  app.useLogger(app.get(Logger));

  const isProd = configService.get('NODE_ENV', { infer: true }) === 'production';
  const expressApp = app.getHttpAdapter().getInstance() as { disable?: (k: string) => void };
  expressApp.disable?.('x-powered-by');

  app.use(
    helmet({
      contentSecurityPolicy: isProd ? undefined : false,
      frameguard: { action: 'deny' },
      noSniff: true,
      referrerPolicy: { policy: 'no-referrer' },
      hsts: isProd ? { maxAge: 31536000, includeSubDomains: true } : false,
      hidePoweredBy: true,
    }),
  );
  app.use('/api/v1/video/webhook', raw({ type: 'application/webhook+json', limit: '64kb' }));
  app.use(json({ limit: '256kb' }));
  app.use(urlencoded({ extended: true, limit: '256kb' }));
  app.use(
    [
      '/api/v1/conversations',
      '/api/v1/payments',
      '/api/v1/admin/payments',
      '/api/v1/billing',
      '/api/v1/subscriptions',
      '/api/v1/doctors/me',
      '/api/v1/admin/settlements',
      '/api/v1/admin/plans',
      '/api/v1/admin',
      '/api/v1/notifications',
    ],
    (_req: Request, res: Response, next: NextFunction) => {
      res.setHeader('Cache-Control', 'private, no-store');
      next();
    },
  );

  const corsOrigins = configService
    .get('API_CORS_ORIGINS', { infer: true })
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  app.enableCors({
    origin: corsOrigins,
    credentials: true,
  });

  app.setGlobalPrefix('api');
  app.enableVersioning({
    type: VersioningType.URI,
    defaultVersion: '1',
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: {
        enableImplicitConversion: false,
      },
    }),
  );

  app.useGlobalFilters(new GlobalHttpExceptionFilter());

  if (configService.get('SWAGGER_ENABLED', { infer: true })) {
    setupSwagger(app);
  }

  app.enableShutdownHooks();
}
