import { Transform, Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

import { ReturnStatus } from '../returns.enums';

export class AdminReturnsQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 15;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(120)
  search?: string;

  @IsOptional()
  @IsEnum(ReturnStatus)
  status?: ReturnStatus;
}

export class UpdateReturnStatusDto {
  @IsEnum(ReturnStatus)
  status: ReturnStatus;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(1000)
  rejectionReason?: string;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(1000)
  note?: string;
}

export class InspectionChecklistDto {
  @IsBoolean()
  unusedAndUnwashed: boolean;

  @IsBoolean()
  tagsAndLabelsIntact: boolean;

  @IsBoolean()
  originalPackagingIntact: boolean;

  @IsBoolean()
  noPhysicalDamageOrOdor: boolean;

  @IsBoolean()
  matchesSubmittedPhotos: boolean;

  @IsBoolean()
  claimedReasonVerified: boolean;

  @IsBoolean()
  skuAndVariantMatch: boolean;
}

export class SubmitItemInspectionDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  returnItemId: number;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  acceptedQuantity: number;

  @IsBoolean()
  passed: boolean;

  @ValidateNested()
  @Type(() => InspectionChecklistDto)
  checklist: InspectionChecklistDto;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(1000)
  inspectorNote?: string;
}

export class SubmitReturnInspectionDto {
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => SubmitItemInspectionDto)
  items: SubmitItemInspectionDto[];

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(1500)
  summaryNote?: string;
}

export class ExecuteWalletRefundDto {
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(120)
  idempotencyKey?: string;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class UpdateReturnDestinationDto {
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(2)
  @MaxLength(180)
  title?: string;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(5)
  @MaxLength(600)
  address?: string;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(5)
  @MaxLength(40)
  postalBox?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
