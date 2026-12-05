import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

import { ReturnReason, ReturnShippingMethod } from '../returns.enums';

export class CreateReturnItemDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  orderItemId: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  quantity: number;

  @IsEnum(ReturnReason, {
    message: 'لطفاً یکی از دلایل معتبر مرجوعی را انتخاب کنید.',
  })
  reason: ReturnReason;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'توضیحات تکمیلی برای هر کالای مرجوعی الزامی است.' })
  @MinLength(5, {
    message: 'توضیحات تکمیلی باید حداقل ۵ کاراکتر مفید داشته باشد.',
  })
  @MaxLength(2000, {
    message: 'توضیحات تکمیلی نباید بیشتر از ۲۰۰۰ کاراکتر باشد.',
  })
  description: string;

  @IsArray()
  @ArrayMinSize(1, {
    message: 'بارگذاری حداقل یک تصویر برای هر کالای مرجوعی الزامی است.',
  })
  @ArrayMaxSize(8, {
    message: 'حداکثر ۸ تصویر برای هر کالای مرجوعی مجاز است.',
  })
  @Type(() => Number)
  @IsInt({ each: true })
  @Min(1, { each: true })
  imageIds: number[];
}

export class CreateReturnRequestDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  orderId: number;

  @IsEnum(ReturnShippingMethod, {
    message: 'لطفاً روش ارسال بسته مرجوعی را انتخاب کنید.',
  })
  shippingMethod: ReturnShippingMethod;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  destinationId?: number;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(120)
  idempotencyKey?: string;

  @IsArray()
  @ArrayMinSize(1, {
    message: 'حداقل یک کالا باید برای ثبت درخواست مرجوعی انتخاب شود.',
  })
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => CreateReturnItemDto)
  items: CreateReturnItemDto[];
}
