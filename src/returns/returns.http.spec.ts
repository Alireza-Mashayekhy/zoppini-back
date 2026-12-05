import { ForbiddenException, ValidationPipe } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import { Role } from 'src/common/enum/role.enum';
import { ResponseInterceptor } from 'src/common/interceptors/response.interceptor';
import request from 'supertest';

import { AdminReturnsController } from './returns.admin.controller';
import { ReturnsController } from './returns.controller';
import { ReturnsService } from './returns.service';

const JPEG_BYTES = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46,
]);

describe('Returns HTTP Security, Validation & Private Image Streaming', () => {
  let app: any;
  let jwtService: JwtService;
  let mockReturnsService: Record<string, jest.Mock>;

  beforeAll(async () => {
    process.env.JWT_ACCESS_SECRET = 'test-returns-jwt-secret';

    mockReturnsService = {
      getReturnConfiguration: jest.fn().mockResolvedValue({
        destination: { title: 'مرکز مرجوعی زوپینی', postalBox: '1145653154' },
      }),
      readAuthorizedImage: jest.fn((imageId: number, actor: any) => {
        if (actor.roles?.includes(Role.Admin) || actor.id === 10) {
          return Promise.resolve({
            buffer: JPEG_BYTES,
            mimeType: 'image/jpeg',
            originalName: 'photo.jpg',
            sizeBytes: JPEG_BYTES.length,
          });
        }
        return Promise.reject(
          new ForbiddenException(
            'شما مجاز به دسترسی به تصاویر خصوصی این مرجوعی نیستید.',
          ),
        );
      }),
      createReturnRequest: jest.fn().mockResolvedValue({
        id: 1,
        trackingCode: 'ZRT-1405-000001',
        status: 'PENDING_REVIEW',
      }),
      listAdminReturns: jest
        .fn()
        .mockResolvedValue({ data: [], pagination: {}, stats: {} }),
      executeWalletRefund: jest.fn(),
    };

    const moduleRef = await Test.createTestingModule({
      imports: [
        JwtModule.register({
          global: true,
          secret: process.env.JWT_ACCESS_SECRET,
        }),
      ],
      controllers: [ReturnsController, AdminReturnsController],
      providers: [{ provide: ReturnsService, useValue: mockReturnsService }],
    }).compile();

    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.useGlobalPipes(new ValidationPipe({ transform: true }));
    app.useGlobalInterceptors(new ResponseInterceptor(app.get(Reflector)));
    await app.init();

    jwtService = moduleRef.get(JwtService);
  });

  afterAll(async () => {
    await app?.close();
  });

  function makeCookie(user: { id: number; roles: Role[]; fullName: string }) {
    const token = jwtService.sign(user, {
      secret: process.env.JWT_ACCESS_SECRET,
    });
    return `access_token=${token}`;
  }

  it('blocks unauthenticated access to private return images with 401', async () => {
    await request(app.getHttpServer()).get('/returns/images/1').expect(401);
  });

  it('blocks another customer from accessing private return images with 403', async () => {
    const cookie = makeCookie({
      id: 999,
      roles: [Role.User],
      fullName: 'کاربر غریبه',
    });

    await request(app.getHttpServer())
      .get('/returns/images/1')
      .set('Cookie', cookie)
      .expect(403);
  });

  it('streams raw binary image with private no-store & nosniff headers to owner and admin', async () => {
    const ownerCookie = makeCookie({
      id: 10,
      roles: [Role.User],
      fullName: 'صاحب سفارش',
    });

    const res = await request(app.getHttpServer())
      .get('/returns/images/1')
      .set('Cookie', ownerCookie)
      .buffer(true)
      .parse((response, cb) => {
        const chunks: Buffer[] = [];
        response.on('data', c => chunks.push(c));
        response.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);

    expect(res.headers['content-type']).toContain('image/jpeg');
    expect(res.headers['cache-control']).toContain('private, no-store');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(Buffer.isBuffer(res.body)).toBe(true);
    expect((res.body as Buffer).equals(JPEG_BYTES)).toBe(true);
  });

  it('forbids non-admin users from accessing admin return management or wallet refund endpoints', async () => {
    const userCookie = makeCookie({
      id: 10,
      roles: [Role.User],
      fullName: 'مشتری عادی',
    });

    await request(app.getHttpServer())
      .get('/admin/returns')
      .set('Cookie', userCookie)
      .expect(403);

    await request(app.getHttpServer())
      .post('/admin/returns/1/refund-wallet')
      .set('Cookie', userCookie)
      .send({})
      .expect(403);

    expect(mockReturnsService.executeWalletRefund).not.toHaveBeenCalled();
  });

  it('rejects whitespace-only descriptions and empty imageIds via DTO validation', async () => {
    const userCookie = makeCookie({
      id: 10,
      roles: [Role.User],
      fullName: 'مشتری',
    });

    await request(app.getHttpServer())
      .post('/returns')
      .set('Cookie', userCookie)
      .send({
        orderId: 5,
        shippingMethod: 'STANDARD_COURIER',
        items: [
          {
            orderItemId: 12,
            quantity: 1,
            reason: 'WRONG_SIZE',
            description: '      ',
            imageIds: [],
          },
        ],
      })
      .expect(400);

    expect(mockReturnsService.createReturnRequest).not.toHaveBeenCalled();
  });
});
