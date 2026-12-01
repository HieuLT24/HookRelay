import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { EndpointStatus } from '@prisma/client';
import { ArrayMaxSize, ArrayNotEmpty, ArrayUnique, IsArray, IsEnum, IsOptional, IsString, Length, Matches, MaxLength, ValidateIf } from 'class-validator';

export class CreateEndpointDto {
  @ApiProperty({ example: 'https://receiver.example.com/webhooks', maxLength: 2048 })
  @IsString()
  @Length(1, 2048)
  url!: string;

  @ApiPropertyOptional({ nullable: true, maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string | null;

  @ApiProperty({ type: [String], example: ['order.paid', '*'] })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsString({ each: true })
  @Length(1, 255, { each: true })
  @Matches(/\S/, { each: true })
  eventTypes!: string[];

  @ApiPropertyOptional({ enum: EndpointStatus, default: EndpointStatus.ACTIVE })
  @ValidateIf((_object, value) => value !== undefined)
  @IsEnum(EndpointStatus)
  status?: EndpointStatus;
}

export class UpdateEndpointDto {
  @ApiPropertyOptional({ maxLength: 2048 })
  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @Length(1, 2048)
  url?: string;

  @ApiPropertyOptional({ nullable: true, maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string | null;

  @ApiPropertyOptional({ type: [String] })
  @ValidateIf((_object, value) => value !== undefined)
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsString({ each: true })
  @Length(1, 255, { each: true })
  @Matches(/\S/, { each: true })
  eventTypes?: string[];

  @ApiPropertyOptional({ enum: EndpointStatus })
  @ValidateIf((_object, value) => value !== undefined)
  @IsEnum(EndpointStatus)
  status?: EndpointStatus;
}
