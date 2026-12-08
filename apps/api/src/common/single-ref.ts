import { badRequestWithCode } from './coded-exception';
import { COMMON_CODES } from './common-error-codes';

/**
 * «Либо id существующего, либо поля нового» — и РОВНО ОДНО из двух.
 *
 * `ClientRefDto` и `VehicleRefDto` объявляют оба поля необязательными, поэтому запрос с обоими сразу
 * проходит валидацию. Дальше разрешающий метод берёт `id` и молча выбрасывает `create`: вызывающий
 * уверен, что завёл новую машину, а бронь висит на старой. Отказ здесь превращает эту тишину в
 * ошибку, которую видно сразу.
 *
 * Отсутствие ОБОИХ полей проверяет сам вызывающий: у него для этого своё сообщение, и оно уже
 * закреплено тестами.
 */
export function assertSingleRef(ref: { id?: string; create?: unknown }, subject: 'клиент' | 'машина'): void {
  if (ref.id && ref.create) {
    throw badRequestWithCode(
      `Передан и id, и поля нового: ${subject} может быть либо существующим, либо новым — не обоими сразу`,
      COMMON_CODES.REF_ID_AND_CREATE,
    );
  }
}
