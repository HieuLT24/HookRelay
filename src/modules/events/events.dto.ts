import { ApiProperty } from '@nestjs/swagger';
import { IsObject, IsString, Length, Matches } from 'class-validator';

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
