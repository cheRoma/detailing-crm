'use client';

import { useMemo, useState } from 'react';
import { money } from '@/lib/format';
import type { ServiceRef } from '@/lib/references';
import { groupServices, needsHeaders } from '@/lib/service-groups';

/**
 * Выбор услуг для брони: фильтр по мере ввода + чипы, сгруппированные по категориям. В отличие от
 * `ServiceCombobox` на форме заказа здесь набор, а не одна услуга, и на каждом чипе видна
 * длительность — по ней прикидывают слот и из неё считается конец брони.
 *
 * Выбранные услуги рисуются ОТДЕЛЬНЫМ ярусом и фильтру не подчиняются. Иначе, набрав «полир»,
 * пользователь теряет из виду выбранную ранее услугу и не может её снять, пока не очистит поле, —
 * экран перестаёт показывать то, что уже в брони.
 *
 * An open-price service (`ServiceRef.openPrice`) carries no per-class number — the amount is typed by
 * hand right here, next to its chip in the «Выбрано» tier. Empty stays empty: «цена по осмотру» is the
 * point, not a validation gap the booking form has to close.
 */
export function ServicePicker({
  services,
  selectedIds,
  onToggle,
  openPriceAmounts,
  onOpenPriceChange,
}: {
  services: ServiceRef[];
  selectedIds: string[];
  onToggle: (id: string) => void;
  /** Raw text the admin typed per open-price service id, keyed by `Service.id`. Empty/absent ⇒ «по осмотру». */
  openPriceAmounts: Record<string, string>;
  onOpenPriceChange: (serviceId: string, value: string) => void;
}) {
  const [query, setQuery] = useState('');

  const chosen = useMemo(
    () => services.filter((s) => selectedIds.includes(s.id)),
    [services, selectedIds],
  );
  const groups = useMemo(() => groupServices(services, query), [services, query]);
  const headers = needsHeaders(groups);

  if (services.length === 0) return <p className="faint">Нет активных услуг.</p>;

  return (
    <>
      <input
        aria-label="Найти услугу"
        placeholder="Найти услугу…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />

      {chosen.length > 0 && (
        <div className="chosen-services">
          <span className="faint">Выбрано:</span>
          {chosen.map((s) => (
            <span key={s.id} className={s.openPrice ? 'chosen-open-price' : undefined}>
              <span className="chip on">
                {s.name} <span className="faint">· {s.durationMin} мин</span>
                <button
                  type="button"
                  className="chip-remove"
                  aria-label={`Убрать «${s.name}»`}
                  onClick={() => onToggle(s.id)}
                >
                  ✕
                </button>
              </span>
              {s.openPrice && (
                <input
                  type="number"
                  min="0"
                  step="100"
                  className="nospin"
                  aria-label={`Сумма за «${s.name}», ₽`}
                  placeholder={s.priceFrom ? `от ${money(s.priceFrom)}` : 'сумма, ₽'}
                  value={openPriceAmounts[s.id] ?? ''}
                  onChange={(e) => onOpenPriceChange(s.id, e.target.value)}
                />
              )}
            </span>
          ))}
        </div>
      )}

      {groups.length === 0 ? (
        <p className="faint">Ничего не найдено</p>
      ) : (
        groups.map(([cat, list]) => (
          <div key={cat}>
            {headers ? <div className="pickgroup">{cat}</div> : null}
            <div className="chiplist">
              {list.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className={`chip ${selectedIds.includes(s.id) ? 'on' : ''}`}
                  aria-pressed={selectedIds.includes(s.id)}
                  onClick={() => onToggle(s.id)}
                >
                  {s.name} <span className="faint">· {s.durationMin} мин</span>
                </button>
              ))}
            </div>
          </div>
        ))
      )}
    </>
  );
}
