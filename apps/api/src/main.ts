import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';
import type { EnvConfig } from './common/config/env.validation';
import { SWAGGER_DOCS_PATH } from './common/swagger/swagger.setup';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  configureApp(app);

  const configService = app.get<ConfigService<EnvConfig, true>>(ConfigService);
  const logger = app.get(Logger);
  const port = configService.get('PORT', { infer: true });
  const swaggerEnabled = configService.get('SWAGGER_ENABLED', { infer: true });

  await app.listen(port, '0.0.0.0');

  logger.log(`Naillix API listening on http://localhost:${port}/api/v1`);
  if (swaggerEnabled) {
    logger.log(`Swagger OpenAPI UI available at http://localhost:${port}/${SWAGGER_DOCS_PATH}`);
  }
}

void bootstrap();
