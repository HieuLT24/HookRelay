import { ApiProperty, PickType } from '@nestjs/swagger';
import { IsObject, IsOptional, IsString, Length, Matches } from 'class-validator';

import { ListDeliveriesDto } from '../deliveries/deliveries.dto';

export class ListEventsDto extends PickType(ListDeliveriesDto, ['page', 'limit', 'from', 'to'] as const) {
  @IsOptional()
  @IsString()
  @Length(1, 255)
  type?: string;
}

export class CreateEventDto {
  @ApiProperty({ example: 'order.paid', maxLength: 255 })
  @IsString()
  @Length(1, 255)
  @Matches(/\S/)
  type!: string;

  @ApiProperty({ type: 'object', additionalProperties: true, example: { orderId: 1042 } })
  @IsObject()
  payload!: Record<string, unknown>;
}
