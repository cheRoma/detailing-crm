import { NextRequest, NextResponse } from 'next/server';
import { ApiError, apiGet } from '@/lib/api';
import type { MasterRef } from '@/lib/references';

/**
 * Список мастеров с подсказками — для КЛИЕНТСКИХ экранов.
 *
 * Зачем маршрут, а не готовый список со страницы: подсказки зависят от выбранных даты и услуги, а их
 * меняют уже внутри формы. Посчитанные на сервере один раз, они устарели бы при первом же изменении
 * даты — и экран уверенно показывал бы вчерашнюю правду.
 *
 * Считает по-прежнему API (`GET /users/masters?serviceId&on`) — второй, «похожей» реализации подсказок
 * не заводим. Этот файл только переносит вопрос через границу: браузер ходит на свой origin, а токен
 * сессии живёт в куке веба и в заголовке `Authorization` у API. Тот же приём, что у печати акта.
 */
export async function GET(req: NextRequest) {
  const serviceId = req.nextUrl.searchParams.get('serviceId') ?? '';
  const on = req.nextUrl.searchParams.get('on') ?? '';

  const q = new URLSearchParams();
  if (serviceId) q.set('serviceId', serviceId);
  // Только календарный день, ничего кроме: параметр уезжает в чужой запрос, и пропускать через себя
  // что попало — значит однажды пропустить не то.
  if (/^\d{4}-\d{2}-\d{2}$/.test(on)) q.set('on', on);

  try {
    const masters = await apiGet<MasterRef[]>(`/users/masters${q.toString() ? `?${q}` : ''}`);
    return NextResponse.json(masters);
  } catch (e) {
    if (e instanceof ApiError) return NextResponse.json({ message: e.message }, { status: e.status });
    throw e;
  }
}
