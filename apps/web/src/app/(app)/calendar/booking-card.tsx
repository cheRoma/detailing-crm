'use client';

/**
 * Карточка записи в сетке дня. Клиентская — и только она: `DayGrid` принимает `keyOf` ФУНКЦИЕЙ, а
 * функцию через границу сервер→клиент не передать, поэтому сетка остаётся серверной, а состояние
 * ЖЕСТОВ живёт здесь.
 *
 * Жестов два, и оба рисуют будущее до того, как о нём узнает сервер:
 * — РАСТЯГИВАНИЕ за нижнюю кромку (`resize-handle.tsx`) — сколько работа заняла на самом деле;
 * — ПЕРЕНОС всей карточки — когда и у кого запись стоит. Он крупнее и живёт прямо здесь: считает
 *   ДЕЛЬТУ жеста (`movedStartMin`), прилипает к ряду и к колонке ещё во время движения, а колонку
 *   берёт из геометрии, снятой при захвате. Поэтому то, что видно, и то, что уезжает на сервер, —
 *   одно число по каждой оси, а не два похожих.
 */
import { useEffect, useRef, useState } from 'react';
import {
  amountLabel,
  BOOKING_STATUS_LABELS,
  CalendarBooking,
  holdsSlot,
  isDimmed,
  payMethodLabel,
  servicesLabel,
} from '@/lib/booking-types';
import { formatTime, moscowMinutes } from '@/lib/format';
import { Plate } from '@/app/plate';
import { NO_VEHICLE_LABEL } from '@/lib/vehicle';
import { vehicleClassLabel } from '@/lib/service-types';
import { GridWindow, ROW_H, SLOT_MIN, movedStartMin, topOf } from './grid';
import { ResizeHandle } from './resize-handle';
import { useResizeBooking } from './resize-context';
import { useMoveBooking } from './move-context';

const label = (min: number): string =>
  `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

/**
 * Ниже этого сдвига жеста не было — было нажатие, и карточка обязана открыться.
 *
 * Порог у пальца ВЫШЕ, чем у мыши, и это не вкусовщина: обычный тап уводит точку касания на 5–10 px,
 * и по мышиной мерке каждый тап по броне на планшете считался бы жестом. Цена ошибки здесь
 * несимметрична: слишком низкий порог — «запись не открывается, и на экране ничего про это не
 * сказано»; слишком высокий — всего лишь «карточка тронулась с места чуть позже руки».
 */
const MOVE_THRESHOLD_MOUSE_PX = 4;
const MOVE_THRESHOLD_TOUCH_PX = 10;

/** Насколько близко к краю окна начинается прокрутка, и на сколько пикселей за кадр она идёт. */
const EDGE_PX = 72;
const SCROLL_STEP_PX = 14;

/** Колонка сетки, снятая на входе в жест: её id и горизонтальные края в координатах окна. */
type ColumnBox = { id: string | null; left: number; right: number };

export function BookingCard({
  booking: b,
  interactive,
  win,
}: {
  booking: CalendarBooking;
  interactive: boolean;
  win: GridWindow;
}) {
  const clamp = (min: number): number => Math.min(Math.max(min, win.openMin), win.closeMin);
  // Конец, который ПОКАЗЫВАЕТСЯ, пока тянут ручку. Пусто — показываем сохранённый.
  const [preview, setPreview] = useState<number | null>(null);
  // `null` ⇒ этот показ календаря растягивать не даёт (мастер, печать, неинтерактивная сетка).
  const onResize = useResizeBooking();
  const onMove = useMoveBooking();
  /**
   * Куда карточку уже увели. `null` — жеста нет (или он не дорос до порога).
   *
   * `dx` — сдвиг ПРИЛИПШИЙ: не «сколько прошёл курсор», а «насколько левее/правее стоит колонка, в
   * которую он целится». `colId` — она же. Колонка и есть единица переезда по горизонтали, делить её
   * нечем, и стоять верхом на двух сразу карточка не должна: тогда решал бы курсор, а видно этого
   * не было бы — тот самый дефект, который мы чиним по вертикали.
   */
  const [drag, setDrag] = useState<{ dx: number; dy: number; colId: string | null } | null>(null);
  /**
   * Всё, что о жесте известно с момента захвата. Точка отсчёта — В СТРАНИЧНЫХ координатах: прокрутка
   * не должна выглядеть как движение руки. `pointerId` — чтобы второй палец, легший на карточку, не
   * переставил эту точку посреди жеста: карточка прыгнула бы на расстояние между пальцами и
   * сохранила время, которого человек не выбирал.
   */
  const anchor = useRef<{
    pointerId: number;
    x: number;
    y: number;
    threshold: number;
    colId: string | null;
    ownLeft: number;
    columns: ColumnBox[];
  } | null>(null);
  /** Последнее известное положение курсора В ОКНЕ — краю окна нужны именно оконные координаты. */
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const frame = useRef<number | null>(null);
  const swallowClick = useRef(false);
  // Карточку могли снять с экрана посреди жеста (сменили день, ушли со страницы) — кадровый цикл
  // пережил бы её и продолжил дёргать страницу. Здесь, а не рядом с самим циклом: ниже стоит ранний
  // выход для брони без времени, а хук обязан вызываться на каждом рендере одинаково.
  useEffect(
    () => () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
    },
    [],
  );
  if (!b.startsAt || !b.endsAt) return null;
  const start = moscowMinutes(b.startsAt);
  const rawEnd = moscowMinutes(b.endsAt);
  // A booking that runs past Moscow midnight comes back with end < start (the date is dropped). Show
  // it continuing to close rather than computing a negative height.
  const storedEnd = rawEnd > start ? rawEnd : win.closeMin;
  // Куда карточка встанет, если отпустить сейчас. Она ПРИЛИПАЕТ к сетке уже во время жеста, поэтому
  // то, что видно, и то, что уедет на сервер, — одно число, а не два похожих.
  const movedStart = drag ? movedStartMin(start, drag.dy, win) : null;
  const shownStart = movedStart ?? start;
  const shownEnd = preview ?? (movedStart === null ? storedEnd : movedStart + (storedEnd - start));
  const top = topOf(clamp(shownStart), win);
  const height = Math.max(((clamp(shownEnd) - clamp(shownStart)) / SLOT_MIN) * ROW_H, 22);
  // ПОДПИСЬ — НЕ ГЕОМЕТРИЯ. `storedEnd` подрезан закрытием, чтобы у брони через московскую полночь
  // не вышло отрицательной высоты; печатать это число нельзя — «19:00–22:00» вместо «19:00–02:00»
  // назовёт клиенту чужой срок готовности. Геометрия берёт подрезанное, текст — настоящее.
  const durationMin = rawEnd > start ? rawEnd - start : rawEnd + 24 * 60 - start;
  const startLabel = movedStart === null ? formatTime(b.startsAt) : label(movedStart);
  const endLabel =
    preview !== null
      ? label(preview)
      : movedStart === null
        ? formatTime(b.endsAt)
        : label((movedStart + durationMin) % (24 * 60));
  // Ручка есть только там, где растягивание пройдёт: у записи, ЗАНИМАЮЩЕЙ время. Заявка со слотом
  // рисуется в сетке, но API её растянуть не даст — предлагать это значило бы врать кнопкой.
  const resizable = interactive && holdsSlot(b) && onResize !== null;
  // Двигать можно то же, что раньше таскалось: живую запись в интерактивной сетке. Мастеру сетка
  // приходит с `interactive={false}`, отменённые и неявки слот не держат.
  const movable = interactive && !isDimmed(b) && onMove !== null;
  /**
   * Пока курсор держат у края окна, страница едет под ним.
   *
   * Отдельным кадровым циклом, а не в обработчике движения: человек доводит карточку до края и
   * ОСТАНАВЛИВАЕТСЯ — событий движения больше нет, а ехать надо. И раз рука стоит, а страница едет,
   * страничная координата под ней меняется сама, поэтому вертикаль пересчитывается здесь же.
   *
   * День рисуется на 1232 px, а окно — 720: без этого перенос с утра на вечер был бы недостижим
   * вовсе. HTML5-перенос прокручивал сам, и терять это вместе с ним нельзя.
   */
  const tick = () => {
    frame.current = null;
    const p = pointer.current;
    const a = anchor.current;
    if (!p || !a) return;
    const step =
      p.y < EDGE_PX ? -SCROLL_STEP_PX : p.y > window.innerHeight - EDGE_PX ? SCROLL_STEP_PX : 0;
    if (step !== 0) {
      window.scrollBy(0, step);
      // Трогаем ТОЛЬКО вертикаль: прокрутка не двигает горизонтальных краёв колонок, а `dx` и
      // `colId` уже прилипли к колонке, и пересчитывать их не из чего.
      setDrag((prev) => (prev ? { ...prev, dy: p.y + window.scrollY - a.y } : prev));
    }
    frame.current = requestAnimationFrame(tick);
  };

  const stopScrolling = () => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
    pointer.current = null;
  };
  // Полоса слева — про деньги, фон — про статус записи. У записи без заказа денег ещё не существует,
  // поэтому полосы нет вовсе: серая означала бы «заказ открыт и не оплачен». У мастера `paid` пуст —
  // API ему состояние оплаты не отдаёт, и полосы он не видит.
  const pay = b.order?.paid ? ` pay-${b.order.paid}` : '';
  const price = amountLabel(b.amount);
  const payWord = payMethodLabel(b.order?.payMethod ?? null);
  const work = servicesLabel(b.services);
  /**
   * Подсказка — полный ответ про запись: статус, все услуги, причина неполной суммы, заметка. На плитке
   * всё это не помещается по построению (получасовая бронь — 44 px), и наведение остаётся единственным
   * способом дочитать.
   */
  const title = [
    BOOKING_STATUS_LABELS[b.status],
    b.services.length > 0 ? b.services.map((s) => s.name).join(', ') : null,
    b.amount && b.amount.unpricedFixed > 0 ? 'часть услуг без цены для этого класса кузова' : null,
    b.vehicle?.notes ? `О машине: ${b.vehicle.notes}` : null,
    b.comment,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div
      className={`calbk st-${b.status.toLowerCase()}${pay}${isDimmed(b) ? ' dimmed' : ''}${interactive ? ' live' : ''}${drag ? ' moving' : ''}`}
      style={{
        top: `${top}px`,
        height: `${height}px`,
        // Прилипание по ОБЕИМ осям: по вертикали — через `top`, по горизонтали — сдвигом к краю той
        // колонки, в которую целится курсор. Карточка стоит ровно над тем местом, куда уедет, и
        // никогда верхом на двух колонках сразу.
        ...(drag ? { transform: `translateX(${drag.dx}px)` } : {}),
      }}
      // Заметка длиннее строки обрезается многоточием, поэтому целиком она живёт здесь: наведение —
      // единственный способ дочитать её, не открывая карточку. Здесь же — все услуги и причина, по
      // которой сумма неполная.
      title={title}
      data-booking-id={interactive ? b.id : undefined}
      onPointerDown={(e) => {
        if (!movable || e.button !== 0) return;
        if (anchor.current !== null) return; // жест уже идёт — второй указатель в него не вмешивается
        // Взвод с прошлого жеста не должен пережить его. Если после переноса клик почему-то не
        // пришёл (курсор отпустили над другим элементом), взведённый флаг съел бы СЛЕДУЮЩИЙ клик, и
        // запись не открылась бы без всякой видимой причины.
        swallowClick.current = false;
        const el = e.currentTarget as HTMLElement;
        // Захват держит жест, даже когда курсор ушёл с карточки, — а он уходит всегда.
        el.setPointerCapture(e.pointerId);
        // Геометрия колонок снимается ОДИН раз, на входе в жест: во время него сетка не
        // перекладывается, а чтение прямоугольников на каждое движение — это layout на каждый кадр.
        // Она же избавляет от попадания курсором. Старый перенос решал именно попаданием — и потому
        // не давал сдвинуть длинную запись на полчаса: её собственные 176 пикселей не были зоной
        // сброса, карточка накрывала цель собой, и ближайшая живая точка лежала за её краем. Теперь
        // колонку считает арифметика, и накрыть ею нечего.
        const columns = [...document.querySelectorAll<HTMLElement>('.calcol')].map((col) => {
          const r = col.getBoundingClientRect();
          return { id: col.dataset.colId ?? null, left: r.left, right: r.right };
        });
        const colId = el.closest<HTMLElement>('.calcol')?.dataset.colId ?? null;
        anchor.current = {
          pointerId: e.pointerId,
          x: e.pageX,
          y: e.pageY,
          threshold: e.pointerType === 'touch' ? MOVE_THRESHOLD_TOUCH_PX : MOVE_THRESHOLD_MOUSE_PX,
          colId,
          ownLeft: columns.find((c) => c.id === colId)?.left ?? 0,
          columns,
        };
      }}
      onPointerMove={(e) => {
        const a = anchor.current;
        if (!a || e.pointerId !== a.pointerId) return;
        // Порог считается по СЫРЫМ дельтам — по руке. Прилипание ниже только показывает результат, и
        // мерить им «было ли движение» значило бы спрашивать о жесте у его собственного ответа.
        const rawDx = e.pageX - a.x;
        const rawDy = e.pageY - a.y;
        // Курсор в ОКОННЫХ координатах и заведённый цикл — до порога: у края решает именно окно, и
        // цикл должен уже крутиться к тому моменту, когда рука остановится и движений больше не будет.
        pointer.current = { x: e.clientX, y: e.clientY };
        if (frame.current === null) frame.current = requestAnimationFrame(tick);
        // До порога ничего не рисуем: иначе нажатие на карточку дёргало бы её перед открытием.
        if (drag === null && Math.abs(rawDx) < a.threshold && Math.abs(rawDy) < a.threshold) return;
        const target = a.columns.find((c) => c.id !== null && e.clientX >= c.left && e.clientX < c.right);
        // Вне колонок цели нет вовсе, и честнее показать это возвратом на место, чем оставить
        // карточку висеть над пустотой, будто её там примут.
        setDrag({ dx: target ? target.left - a.ownLeft : 0, dy: rawDy, colId: target?.id ?? null });
      }}
      onPointerUp={(e) => {
        const a = anchor.current;
        if (a && e.pointerId !== a.pointerId) return;
        stopScrolling();
        const d = drag;
        anchor.current = null;
        setDrag(null);
        // Нажали и отпустили, не уводя, — это клик, и он обязан открыть запись.
        if (!a || !d) return;
        if (d.colId === null) return; // отпустили вне сетки — молча возвращаемся
        const nextStart = movedStartMin(start, d.dy, win);
        // Жест, который ничего не изменил, — тоже клик: палец при обычном тапе уводит дальше мыши и
        // легко переваливает порог. Гасить его значило бы, что тап по броне на планшете её не
        // открывает, и на экране ничего про это не сказано.
        if (d.colId === a.colId && nextStart === start) return;
        // Клик, который последует за НАСТОЯЩИМ переносом, гасим: иначе поверх него сама собой
        // открывалась бы карточка. Тот же приём и то же условие, что у ручки длительности.
        swallowClick.current = true;
        // Колонка — из состояния жеста, а не из DOM: сохраняется ровно то, что человек видел.
        onMove!(b.id, d.colId, nextStart);
      }}
      onPointerCancel={(e) => {
        if (anchor.current && e.pointerId !== anchor.current.pointerId) return;
        stopScrolling();
        anchor.current = null;
        setDrag(null);
      }}
      onClick={(e) => {
        if (!swallowClick.current) return;
        swallowClick.current = false;
        e.stopPropagation();
      }}
    >
      {/* Пока тянут, подпись показывает БУДУЩЕЕ время: результат виден до сохранения, а не после
          ответа сервера. Сохранённое значение возвращается само, когда жест кончился.
          ЦЕНА СТОИТ ЗДЕСЬ, а не отдельной строкой: на получасовой броне видны только две строки, и
          деньги обязаны попасть в них. */}
      <div className="calbk-t tnum">
        <span>
          {startLabel}–{endLabel}
        </span>
        {price && <span className="calbk-m">{price}</span>}
        {payWord && <span className="calbk-pm">{payWord}</span>}
      </div>
      <div className="calbk-c">
        {b.client?.name ?? 'Без клиента'}
        {/* Записалась сама, с Яндекс Карт: поста нет, машины может не быть — админу стоит на неё взглянуть. */}
        {b.source === 'ONLINE' && <span className="calbk-online"> · онлайн</span>}
      </div>
      {b.vehicle ? (
        <div className="calbk-v">
          {b.vehicle.plate && <Plate plate={b.vehicle.plate} size="sm" />}
          {/* КЛАСС КУЗОВА, А НЕ МАРКА: по классу считается цена, и именно он говорит, сколько на этой
              машине работы. Марка и модель остались в карточке записи, где машину опознают. */}
          <span className="muted">{vehicleClassLabel(b.vehicle.vehicleClass)}</span>
        </div>
      ) : (
        // Молчание читалось бы как «не отрисовалось». Плитка говорит вслух, что машину ещё не
        // назвали, — иначе админ узнает об этом только у двери заказа.
        <div className="calbk-v">
          <span className="faint">{NO_VEHICLE_LABEL}</span>
        </div>
      )}
      {/* ЧТО делают с машиной — то, ради чего её и записали. Ниже машины, потому что сначала «чья»,
          потом «что»: у стойки сперва узнают клиента. */}
      {work && <div className="calbk-s">{work}</div>}
      {!interactive && b.vehicle?.notes && <div className="calbk-n">О машине: {b.vehicle.notes}</div>}
      {/* Последней строкой и приглушённо: заметка — это просьба клиента, а не заголовок записи. На
          получасовой брони она просто не поместится, обрезку делает `.calbk`'s overflow:hidden. */}
      {b.comment && <div className="calbk-n">{b.comment}</div>}
      {resizable && (
        <ResizeHandle
          startMin={start}
          endMin={storedEnd}
          onPreview={setPreview}
          onCommit={(endMin) => onResize!(b.id, endMin, b.startsAt!, b.endsAt!)}
        />
      )}
    </div>
  );
}
