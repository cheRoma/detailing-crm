import { IsEnum } from 'class-validator';
import { ShelfState } from '@prisma/client';

/** The master's narrow door: the shelf state and nothing else. */
export class ShelfStateDto {
  @IsEnum(ShelfState)
  state: ShelfState;
}
