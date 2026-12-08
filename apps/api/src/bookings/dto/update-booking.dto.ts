import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsDateString, IsNotEmpty, IsOptional, IsString, ValidateNested } from 'class-validator';
import { VehicleRefDto } from '../../orders/dto/create-walk-in.dto';
import { BookingOpenPriceDto } from './create-booking.dto';

// Reassign slot fields and/or move a booking in time. Used both for plain reschedule
// and for confirming an incoming request (which also sets client/vehicle/status).
export class UpdateBookingDto {
  /** Optional cross-check: must match the post's branch. */
  @IsOptional()
  @IsString()
  branchId?: string;

  // `@IsNotEmpty()` рядом с `@IsOptional()` не избыточен: пустая строка проходит `@IsString()`, дальше
  // читается как ложное значение (проверка владения её пропускает) и уезжает в базу пустым внешним
  // ключом — вместо понятного отказа получается ошибка Prisma. Null по-прежнему проходит: он значит
  // «снять», и `@IsOptional()` пропускает его мимо остальных правил.
  @IsOptional()
  @IsNotEmpty()
  @IsString()
  clientId?: string;

  @IsOptional()
  @IsNotEmpty()
  @IsString()
  vehicleId?: string;

  /**
   * Машина, которую называют ПОСЛЕ создания записи: «приехал вот на этой». Либо id из гаража клиента,
   * либо поля новой — тот же `VehicleRefDto`, что принимает `POST /bookings`, и резолвится он тем же
   * методом внутри той же транзакции.
   *
   * Отдельным запросом («создай машину», потом «прицепи») упавший второй вызов оставил бы в гараже
   * клиента машину-сироту, которой он никогда не владел.
   */
  @IsOptional()
  @ValidateNested()
  @Type(() => VehicleRefDto)
  vehicle?: VehicleRefDto;

  // `string | null` mirrors masterId: an explicit null CLEARS the post (@IsOptional lets null through,
  // and update() reads it as "clear", not "omitted"). Omitting the field keeps the current post.
  @IsOptional()
  @IsNotEmpty()
  @IsString()
  postId?: string | null;

  @IsOptional()
  @IsNotEmpty()
  @IsString()
  masterId?: string | null;

  @IsOptional()
  @IsDateString()
  startsAt?: string;

  @IsOptional()
  @IsDateString()
  endsAt?: string;

  /**
   * Начало, КОТОРОЕ ВИДЕЛ отправитель, когда тянул карточку.
   *
   * Растягивание шлёт только конец, а начало берётся из брони под локом. Если за это время другой
   * админ перенёс запись, конец из старой вкладки лёг бы на новое начало — интервал, которого никто
   * не выбирал. Присланное здесь значение сверяется с текущим и расходится отказом, а не тишиной.
   */
  @IsOptional()
  @IsDateString()
  expectedStartsAt?: string;

  /**
   * Конец, КОТОРЫЙ ВИДЕЛ отправитель, когда тянул карточку.
   *
   * Начала мало. Двое админов тянут одну запись за нижний край: первый растянул до 13:00, второй держал
   * старую карточку и тянет до 12:30. Начало не менялось, `expectedStartsAt` совпадает — и работа
   * первого молча затирается. Растягивание меняет именно КОНЕЦ, значит и сверять надо его.
   */
  @IsOptional()
  @IsDateString()
  expectedEndsAt?: string;

  /**
   * `false` — «верни расчёт по услугам»: конец пересчитывается из состава прямо в этом запросе.
   *
   * `true` слать незачем — флаг ставит сам факт присланного `endsAt`. Принимаем его молча (он честен),
   * но единственный осмысленный вход здесь — именно `false`, кнопка «посчитать по услугам».
   */
  @IsOptional()
  @IsBoolean()
  endsAtManual?: boolean;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  serviceIds?: string[];

  // Present ⇒ replace this booking's BookingServicePrice rows with these (validated against the
  // resolved serviceIds). Omitted ⇒ leave existing open-price amounts untouched (e.g. a plain
  // reschedule/master-reassign that never touches services or prices).
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => BookingOpenPriceDto)
  openPrices?: BookingOpenPriceDto[];
}
