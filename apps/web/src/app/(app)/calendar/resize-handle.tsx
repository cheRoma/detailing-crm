'use client';

import { useRef, useState } from 'react';
import { OUTER_WINDOW, ROW_H, SLOT_MIN } from './grid';

/**
 * Нижний край карточки, за который тянут, чтобы сказать, сколько работа заняла НА САМОМ ДЕЛЕ.
 *
 * Pointer events, а не HTML5 drag-and-drop: перенос карточки сделан на нём и поэтому не работает на
 * планшете вовсе. Повторять это в ручке, которой будут пользоваться как раз у машины, незачем.
 * `setPointerCapture` держит жест, даже когда палец ушёл за пределы карточки — а он уходит всегда,
 * потому что карточка растёт следом за ним.
 *
 * Арифметика живёт здесь, а не в `day-grid`: тот про раскладку, этот про жест.
 */
export function ResizeHandle({
  startMin,
  endMin,
  onPreview,
  onCommit,
}: {
  /** Начало записи в минутах от полуночи (московских) — ниже него край не пускаем. */
  startMin: number;
  endMin: number;
  /** Показать будущий конец, пока тянут; `null` — жест кончился, показывать нечего. */
  onPreview: (endMin: number | null) => void;
  onCommit: (endMin: number) => void;
}) {
  const from = useRef<{ y: number; end: number } | null>(null);
  const swallowClick = useRef(false);
  const [dragging, setDragging] = useState(false);

  /** Пиксели пальца → минуты, округлённые к сетке и зажатые в те же границы, что проверяет сервер. */
  const minutesAt = (clientY: number): number => {
    const anchor = from.current;
    if (!anchor) return endMin;
    // Палец не сдвинулся — значит это касание, а не жест: возвращаем ТО ЖЕ время, не округляя.
    // Иначе простой тап по ручке «поправил» бы бронь, кончающуюся в 22:15, до половины часа.
    if (Math.abs(clientY - anchor.y) < 2) return anchor.end;
    const raw = anchor.end + ((clientY - anchor.y) / ROW_H) * SLOT_MIN;
    const snapped = Math.round(raw / SLOT_MIN) * SLOT_MIN;
    // Верхняя граница жеста — внешнее закрытие (22:00), а не край сегодняшней сетки: РУКАМИ дальше него
    // конец не ставится, и предложить это
    // значило бы отправить на сервер время, которое он обязан отвергнуть. Запись, уходящую за окно по
    // прайсу, это не портит: касание без движения вернулось выше, не дойдя сюда.
    return Math.min(Math.max(snapped, startMin + SLOT_MIN), OUTER_WINDOW.closeMin);
  };

  const finish = (clientY: number | null) => {
    if (!dragging) return;
    const next = clientY === null ? null : minutesAt(clientY);
    setDragging(false);
    from.current = null;
    onPreview(null);
    if (next !== null && next !== endMin) {
      // Клик, который последует за настоящим жестом, гасим — иначе после растягивания сама собой
      // открывалась бы карточка. ПРОСТОЙ клик по ручке не гасим: нижняя полоса карточки остаётся
      // кликабельной, как и вся остальная её площадь.
      swallowClick.current = true;
      onCommit(next);
    }
  };

  return (
    <div
      className="calbk-grip"
      role="separator"
      aria-label="Изменить длительность"
      onClick={(e) => {
        // Гасим ТОЛЬКО клик, завершивший растягивание. Глушить каждый клик по этой полосе значило бы
        // отобрать у нижней трети карточки возможность открыться — на получасовой броне это почти вся
        // карточка.
        if (!swallowClick.current) return;
        swallowClick.current = false;
        e.stopPropagation();
      }}
      onPointerDown={(e) => {
        // Иначе жест перехватит перетаскивание карточки, и вместо растягивания получится перенос.
        e.stopPropagation();
        e.preventDefault();
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        from.current = { y: e.clientY, end: endMin };
        setDragging(true);
      }}
      onPointerMove={(e) => {
        if (!dragging) return;
        onPreview(minutesAt(e.clientY));
      }}
      onPointerUp={(e) => finish(e.clientY)}
      onPointerCancel={() => finish(null)}
    />
  );
}
