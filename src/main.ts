import { ValidationPipe } from '@nestjs/common';
import { NestFactory, Reflector } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { join } from 'path';

import { AppModule } from './app.module';
import { setupBodyParsers } from './common/config/body-parser.config';
import { setupSwagger } from './common/config/swagger.config';
import { ResponseInterceptor } from './common/interceptors/response.interceptor';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  // اعتماد به هدرهای پروکسی (Nginx / Cloudflare / ArvanCloud) برای استخراج
  // آی‌پی واقعی کاربر در req.ip و req.ips — بدون این، آی‌پی پروکسی ثبت می‌شود.
  const proxyCount = Number(process.env.TRUST_PROXY_COUNT ?? '1');
  app.set('trust proxy', Number.isNaN(proxyCount) ? 1 : proxyCount);

  app.setGlobalPrefix('api');

  setupSwagger(app);

  app.use(
    helmet({
      contentSecurityPolicy: false,

      crossOriginResourcePolicy: {
        policy: 'cross-origin',
      },

      referrerPolicy: {
        policy: 'strict-origin-when-cross-origin',
      },

      frameguard: {
        action: 'sameorigin',
      },

      hsts:
        process.env.NODE_ENV === 'production'
          ? {
              maxAge: 31536000,
              includeSubDomains: true,
            }
          : false,
    }),
  );

  // پارس بدنه با تحمل Content-Type های رایج (JSON، +json و text/plain) و فرم‌ها.
  setupBodyParsers(app);
  app.use(compression());
  app.use(cookieParser());

  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
    }),
  );

  app.useGlobalInterceptors(new ResponseInterceptor(app.get(Reflector)));

  app.useStaticAssets(join(process.cwd(), 'uploads'), {
    prefix: '/uploads',
  });

  const isDev = process.env.NODE_ENV !== 'production';

  app.enableCors({
    origin: isDev
      ? 'http://localhost:3000'
      : ['https://zoppinico.com', 'https://www.zoppinico.com'],

    credentials: true,

    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],

    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'Idempotency-Key',
      'X-Guest-ID',
      'X-Analytics-Context',
      'X-Torob-Attribution',
    ],
  });

  await app.listen(process.env.PORT ?? 3000);
}

void bootstrap();
