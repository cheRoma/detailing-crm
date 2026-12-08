import { IsEmpty, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Max, Min } from 'class-validator';

export class CreateVehicleDto {
  @IsString()
  clientId: string;

  @IsString()
  @IsNotEmpty()
  make: string;

  /**
   * Необязательна — см. `NewVehicleDto` в create-walk-in.dto.ts: марки без модели достаточно.
   *
   * Тип допускает `null` не для красоты: `@IsOptional()` пропускает его мимо `@IsString()`, и карточка
   * записи присылает именно `null`, когда модель стирают. Тип, который это скрывает, оставляет
   * `null.trim()` в сервисе — то есть пятисотку на живой кнопке.
   */
  @IsOptional()
  @IsString()
  model?: string | null;

  /** `null` — тот же живой вход, что и у модели: карточка записи стирает номер именно так. */
  @IsOptional()
  @IsString()
  plate?: string | null;

  @IsOptional()
  @IsString()
  vin?: string;

  @IsOptional()
  @IsInt()
  @Min(1950)
  @Max(2100)
  year?: number;

  @IsOptional()
  @IsString()
  color?: string;

  @IsOptional()
  @IsIn(['PASSENGER', 'CROSSOVER', 'SUV', 'PICKUP', 'VAN'])
  vehicleClass?: 'PASSENGER' | 'CROSSOVER' | 'SUV' | 'PICKUP' | 'VAN';

  // See the note in create-walk-in.dto.ts: an old tab posting `sizeClass` must not be silently
  // whitelisted away into a car that quietly becomes «Легковой».
  @IsEmpty({ message: 'Обновите страницу: класс машины теперь выбирается заново' })
  sizeClass?: never;
}
