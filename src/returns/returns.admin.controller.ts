import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { Roles } from 'src/common/decorators/roles.decorator';
import { Role } from 'src/common/enum/role.enum';
import { AuthGuard } from 'src/common/guards/auth.guard';
import { RolesGuard } from 'src/common/guards/roles.guard';

import {
  AdminReturnsQueryDto,
  ExecuteWalletRefundDto,
  SubmitReturnInspectionDto,
  UpdateReturnDestinationDto,
  UpdateReturnStatusDto,
} from './dto/admin-returns.dto';
import { ReturnsService } from './returns.service';

@Controller('admin/returns')
@UseGuards(AuthGuard, RolesGuard)
@Roles(Role.Admin)
export class AdminReturnsController {
  constructor(private readonly returnsService: ReturnsService) {}

  @Get('destinations')
  async listDestinations() {
    return this.returnsService.listDestinationsForAdmin();
  }

  @Patch('destinations/:id')
  async updateDestination(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateReturnDestinationDto,
  ) {
    return this.returnsService.updateDestinationByAdmin(id, dto);
  }

  @Get()
  async listReturns(@Query() query: AdminReturnsQueryDto) {
    return this.returnsService.listAdminReturns(query);
  }

  @Get(':id')
  async getReturnDetail(@Param('id', ParseIntPipe) id: number) {
    return this.returnsService.getAdminReturnDetail(id);
  }

  @Patch(':id/status')
  async updateStatus(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateReturnStatusDto,
    @Request() req: any,
  ) {
    return this.returnsService.updateStatusByAdmin(id, dto, {
      id: req.user.id,
      fullName: req.user.fullName,
      phone: req.user.phone,
      roles: req.user.roles,
    });
  }

  @Post(':id/inspect')
  async submitInspection(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: SubmitReturnInspectionDto,
    @Request() req: any,
  ) {
    return this.returnsService.submitInspectionByAdmin(id, dto, {
      id: req.user.id,
      fullName: req.user.fullName,
      phone: req.user.phone,
      roles: req.user.roles,
    });
  }

  @Get(':id/refund-preview')
  async getRefundPreview(@Param('id', ParseIntPipe) id: number) {
    return this.returnsService.getWalletRefundPreview(id);
  }

  @Post(':id/refund-wallet')
  async refundToWallet(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ExecuteWalletRefundDto,
    @Request() req: any,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.returnsService.executeWalletRefund(
      id,
      dto,
      {
        id: req.user.id,
        fullName: req.user.fullName,
        phone: req.user.phone,
        roles: req.user.roles,
      },
      idempotencyKey,
    );
  }
}
