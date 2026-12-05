import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Request,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { memoryStorage } from 'multer';
import { RawResponse } from 'src/common/decorators/raw-response.decorator';
import { AuthGuard } from 'src/common/guards/auth.guard';

import { CreateReturnRequestDto } from './dto/create-return-request.dto';
import { ReturnsService } from './returns.service';
import { RETURN_IMAGE_MAX_SIZE_BYTES } from './utils/return-file-validator.util';

@Controller('returns')
@UseGuards(AuthGuard)
export class ReturnsController {
  constructor(private readonly returnsService: ReturnsService) {}

  @Get('config')
  async getConfig() {
    return this.returnsService.getReturnConfiguration();
  }

  @Get('orders-summary')
  async getOrdersSummary(
    @Request() req: any,
    @Query('orderIds') orderIdsRaw?: string,
  ) {
    const ids = orderIdsRaw
      ? orderIdsRaw
          .split(',')
          .map(part => Number(part.trim()))
          .filter(n => Number.isInteger(n) && n > 0)
      : undefined;

    return this.returnsService.getCustomerOrdersReturnSummary(req.user.id, ids);
  }

  @Get('order/:orderId/eligibility')
  async getOrderEligibility(
    @Request() req: any,
    @Param('orderId', ParseIntPipe) orderId: number,
  ) {
    return this.returnsService.getCustomerOrderReturnEligibility(
      req.user.id,
      orderId,
    );
  }

  @Post('uploads')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: RETURN_IMAGE_MAX_SIZE_BYTES },
    }),
  )
  async uploadImage(
    @Request() req: any,
    @UploadedFile() file: Express.Multer.File,
    @Body('orderId') orderIdRaw?: string,
    @Body('orderItemId') orderItemIdRaw?: string,
  ) {
    if (!file) {
      throw new BadRequestException('فایل تصویر انتخاب نشده است.');
    }

    const orderId = orderIdRaw ? Number(orderIdRaw) : undefined;
    const orderItemId = orderItemIdRaw ? Number(orderItemIdRaw) : undefined;

    return this.returnsService.stageReturnImage(req.user.id, file, {
      orderId: Number.isInteger(orderId) && orderId! > 0 ? orderId : undefined,
      orderItemId:
        Number.isInteger(orderItemId) && orderItemId! > 0
          ? orderItemId
          : undefined,
    });
  }

  @Delete('uploads/:imageId')
  async deleteStagedUpload(
    @Request() req: any,
    @Param('imageId', ParseIntPipe) imageId: number,
  ) {
    return this.returnsService.deleteStagedImage(req.user.id, imageId);
  }

  @Get('images/:imageId')
  @RawResponse()
  async streamPrivateImage(
    @Request() req: any,
    @Param('imageId', ParseIntPipe) imageId: number,
    @Res() res: Response,
  ) {
    const file = await this.returnsService.readAuthorizedImage(imageId, {
      id: req.user.id,
      roles: req.user.roles,
    });

    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Length', String(file.sizeBytes));
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${encodeURIComponent(file.originalName)}"`,
    );
    res.send(file.buffer);
  }

  @Post()
  async createReturn(
    @Request() req: any,
    @Body() dto: CreateReturnRequestDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.returnsService.createReturnRequest(
      req.user.id,
      dto,
      idempotencyKey,
    );
  }

  @Get()
  async listMyReturns(
    @Request() req: any,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.returnsService.listCustomerReturns(
      req.user.id,
      page ? Number(page) : 1,
      limit ? Number(limit) : 10,
    );
  }

  @Get(':idOrCode')
  async getMyReturnDetail(
    @Request() req: any,
    @Param('idOrCode') idOrCode: string,
  ) {
    return this.returnsService.getCustomerReturnDetail(req.user.id, idOrCode);
  }
}
