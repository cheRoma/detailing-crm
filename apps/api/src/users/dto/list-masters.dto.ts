import { IsDateString, IsOptional, IsString } from 'class-validator';

/**
 * Оба параметра НЕОБЯЗАТЕЛЬНЫ, и это не удобство, а обещание: у маршрута есть живые вызывающие, и без
 * параметров он обязан отвечать ровно тем же, чем отвечал раньше — `{ id, name }` и ничего больше.
 */
export class ListMastersDto {
  /** Услуга, для которой выбирают мастера: умеющие встают выше и помечаются. */
  @IsOptional()
  @IsString()
  serviceId?: string;

  /** День, на который назначают: кто в этот день отсутствует. */
  @IsOptional()
  @IsDateString()
  on?: string;
}
