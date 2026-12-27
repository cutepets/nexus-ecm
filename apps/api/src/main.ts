import type { NestExpressApplication } from '@nestjs/platform-express';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe, Logger } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { json, urlencoded } from 'express';
import type { IncomingMessage } from 'node:http';
import { AppModule } from './app.module';
import { PrismaService } from './core/prisma/prisma.service';
import { assertProductionSecurityConfig } from './core/config/production-security';
import { getCachedTrustedOrigins, isLocalDevLanOrigin } from './core/config/cors-origin';
import {
  resolveStorageRequestOrigin,
  runWithStorageRequestOrigin,
} from './core/storage/storage-request-context';

async function bootstrap() {
  assertProductionSecurityConfig();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: false,
    bodyParser: false,
  });
  // Preserve Express 4 array and nested query parameters.
  app.set('query parser', 'extended');
  // Audit photos are captured at a reviewable resolution. Keep a bounded
  // payload limit rather than the default Express limit, which is too small
  // for those JPEG data URLs.
  const isStorageUpload = (request: IncomingMessage) =>
    request.url?.split('?', 1)[0].endsWith('/storage/upload') ?? false;
  const contentType = (request: IncomingMessage) =>
    (request.headers['content-type'] ?? '').split(';', 1)[0].trim().toLowerCase();
  app.use(
    json({
      limit: '4mb',
      type: (request: IncomingMessage) =>
        !isStorageUpload(request) &&
        (contentType(request) === 'application/json' || contentType(request).endsWith('+json')),
    }),
  );
  app.use(
    urlencoded({
      extended: true,
      limit: '4mb',
      type: (request: IncomingMessage) =>
        !isStorageUpload(request) && contentType(request) === 'application/x-www-form-urlencoded',
    }),
  );

  if (process.env.NODE_ENV !== 'production') {
    app.use((request: IncomingMessage, _response: unknown, next: () => void) =>
      runWithStorageRequestOrigin(resolveStorageRequestOrigin(request), next),
    );
  }

  // API needs only a restrictive CSP; the web CSP is set at its reverse proxy.
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'none'"],
          frameAncestors: ["'none'"],
          baseUri: ["'none'"],
        },
      },
    }),
  );

  if (process.env.NODE_ENV === 'production') {
    const proxyHops = Number(process.env.TRUST_PROXY_HOPS ?? 0);
    if (!Number.isInteger(proxyHops) || proxyHops < 0 || proxyHops > 5) {
      throw new Error('TRUST_PROXY_HOPS must be an integer from 0 to 5');
    }
    app
      .getHttpAdapter()
      .getInstance()
      .set('trust proxy', proxyHops || false);
    app.use((request, response, next) => {
      if (request.secure) return next();
      return response.status(400).json({ statusCode: 400, message: 'HTTPS_REQUIRED' });
    });
  }

  // CORS is controlled by the audited company setting. CORS_ORIGIN remains an
  // emergency deployment allow-list override, never a wildcard in production.
  const prisma = app.get(PrismaService);
  const webPort = process.env.WEB_PORT?.trim() || '3100';
  app.enableCors({
    origin: async (origin, callback) => {
      if (!origin) return callback(null, true);
      const configured = (process.env.CORS_ORIGIN ?? '')
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean);
      const localhost = process.env.NODE_ENV === 'production' ? [] : ['http://localhost:3100'];
      try {
        const trustedWebOrigins = await getCachedTrustedOrigins(async () => {
          const setting = await prisma.companySetting.findUnique({
            where: { id: 'default' },
            select: { trustedWebOrigins: true },
          });
          return setting?.trustedWebOrigins ?? [];
        });
        const allowedOrigins = new Set([...configured, ...localhost, ...trustedWebOrigins]);
        const allowed =
          allowedOrigins.has(origin) ||
          (process.env.NODE_ENV !== 'production' && isLocalDevLanOrigin(origin, webPort));
        return callback(null, allowed);
      } catch {
        return callback(null, false);
      }
    },
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'Accept',
      'Origin',
      'X-Requested-With',
      'X-Request-Id',
      'X-Client-Release',
      'X-Client-Screen',
      'X-Client-Action',
      'X-Client-Steps',
      'X-View-As-Role',
      'X-View-As-Branch-Id',
      'X-View-As-User-Id',
    ],
    credentials: true,
  });

  // Global validation
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    }),
  );

  // Versioned API prefix
  app.setGlobalPrefix('api/v1');

  // Graceful shutdown (flushes Prisma connections on SIGTERM).
  app.enableShutdownHooks();

  // Swagger / OpenAPI
  const config = new DocumentBuilder()
    .setTitle('Nexus ECM API')
    .setDescription('Enterprise Company Management System — REST API')
    .setVersion('1.0')
    .addBearerAuth()
    .build();
  const enableSwagger =
    process.env.NODE_ENV !== 'production' || process.env.ENABLE_SWAGGER === 'true';
  if (enableSwagger) {
    const document = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('api/docs', app, document, {
      swaggerOptions: { persistAuthorization: true },
    });
  }

  const port = Number(process.env.API_PORT ?? 4100);
  await app.listen(port);
  Logger.log(`🚀 API ready at http://localhost:${port}/api/v1`, 'Bootstrap');
  if (enableSwagger) Logger.log(`📚 Swagger at  http://localhost:${port}/api/docs`, 'Bootstrap');
}

bootstrap();
