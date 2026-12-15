#!/usr/bin/env node
'use strict';

/**
 * Boots the compiled NestJS application against the local test/dev environment,
 * exports the live OpenAPI 3.0 specification to docs/openapi-v1.json, and
 * generates a Postman Collection v2.1 + dev environment template with zero real secrets.
 */

const fs = require('node:fs');
const path = require('node:path');
const { NestFactory } = require('@nestjs/core');
const { DocumentBuilder, SwaggerModule } = require('@nestjs/swagger');

async function main() {
  const rootDir = path.resolve(__dirname, '..');
  const distDir = path.join(rootDir, 'apps', 'api', 'dist');
  const { AppModule } = require(path.join(distDir, 'app.module'));
  const { configureApp } = require(path.join(distDir, 'app.setup'));

  const app = await NestFactory.create(AppModule, { logger: false });
  configureApp(app);
  await app.init();

  const swaggerConfig = new DocumentBuilder()
    .setTitle('Naillix API')
    .setDescription('Naillix Telehealth & AI Nail Screening Backend API (v1)')
    .setVersion('1.0.0')
    .addBearerAuth(
      { type: 'http', scheme: 'bearer', bearerFormat: 'JWT', in: 'header' },
      'jwt-access',
    )
    .build();

  const document = SwaggerModule.createDocument(app, swaggerConfig);

  const openapiPath = path.join(rootDir, 'docs', 'openapi-v1.json');
  fs.writeFileSync(openapiPath, JSON.stringify(document, null, 2) + '\n', 'utf8');

  const paths = Object.entries(document.paths || {});
  const methods = ['get', 'post', 'put', 'patch', 'delete'];
  let operationCount = 0;

  /** @type {Map<string, any[]>} */
  const folders = new Map();

  for (const [routePath, pathItem] of paths) {
    for (const method of methods) {
      const op = pathItem[method];
      if (!op) continue;
      operationCount++;
      const tag = (op.tags && op.tags[0]) || 'General';
      if (!folders.has(tag)) folders.set(tag, []);

      const postmanPath = routePath.replace(/\{([^}]+)\}/g, ':$1');
      const pathSegments = postmanPath.split('/').filter(Boolean);
      const queryParams = (op.parameters || [])
        .filter((p) => p.in === 'query')
        .map((p) => ({
          key: p.name,
          value: '',
          disabled: !p.required,
          description: p.description || '',
        }));

      const headers = [];
      if (op.security && op.security.length > 0) {
        headers.push({ key: 'Authorization', value: 'Bearer {{accessToken}}' });
      }
      if (['post', 'put', 'patch'].includes(method)) {
        headers.push({ key: 'Content-Type', value: 'application/json' });
      }
      for (const p of op.parameters || []) {
        if (p.in === 'header') {
          headers.push({
            key: p.name,
            value: p.name.toLowerCase() === 'idempotency-key' ? '{{$guid}}' : '',
          });
        }
      }

      folders.get(tag).push({
        name: `${method.toUpperCase()} ${routePath}`,
        request: {
          method: method.toUpperCase(),
          header: headers,
          url: {
            raw: `{{baseUrl}}${postmanPath}`,
            host: ['{{baseUrl}}'],
            path: pathSegments,
            ...(queryParams.length > 0 ? { query: queryParams } : {}),
          },
          description: op.summary || op.description || '',
        },
      });
    }
  }

  const postmanDir = path.join(rootDir, 'docs', 'postman');
  fs.mkdirSync(postmanDir, { recursive: true });

  const collection = {
    info: {
      name: 'Naillix Backend API (v1)',
      description:
        'Auto-generated from live NestJS OpenAPI v1 specification. Contains zero real tokens or credentials.',
      schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
    },
    variable: [
      { key: 'baseUrl', value: 'http://127.0.0.1:3000', type: 'string' },
      { key: 'accessToken', value: '', type: 'string' },
    ],
    item: Array.from(folders.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, items]) => ({ name, item: items })),
  };

  const environment = {
    name: 'Naillix Local Development',
    values: [
      { key: 'baseUrl', value: 'http://127.0.0.1:3000', enabled: true, type: 'default' },
      { key: 'accessToken', value: '', enabled: true, type: 'secret' },
      { key: 'refreshToken', value: '', enabled: true, type: 'secret' },
      { key: 'patientId', value: '', enabled: true, type: 'default' },
      { key: 'doctorId', value: '', enabled: true, type: 'default' },
      { key: 'scanId', value: '', enabled: true, type: 'default' },
      { key: 'consultationId', value: '', enabled: true, type: 'default' },
    ],
  };

  fs.writeFileSync(
    path.join(postmanDir, 'naillix-api.postman_collection.json'),
    JSON.stringify(collection, null, 2) + '\n',
    'utf8',
  );
  fs.writeFileSync(
    path.join(postmanDir, 'naillix-dev.postman_environment.json'),
    JSON.stringify(environment, null, 2) + '\n',
    'utf8',
  );

  await app.close();
  console.log(
    `EXPORTED_OPENAPI_AND_POSTMAN: paths=${paths.length} operations=${operationCount} folders=${folders.size}`,
  );
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
