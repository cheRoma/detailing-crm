'use client';

import { useState, useTransition } from 'react';
import { money } from '@/lib/format';
import type { ServiceRef, VehicleClass } from '@/lib/references';
import { VEHICLE_CLASSES } from '@/lib/service-types';
import { bundleTotal, type Bundle } from '@/lib/bundle-types';
import { ServiceCombobox } from '../orders/service-combobox';
import { createBundle, setBundleActive, updateBundle, type BundlePayload } from './actions';

/**
 * Комплексы as a ledger, same shape as the price list next door (`services-list.tsx`): one row per
 * bundle, one column per vehicle class. The five price columns here are NOT stored — they are the SUM
 * of the bundle's components (`bundleTotal`), computed on read, so a bundle's total never drifts from
 * what its components actually say.
 */

interface ItemDraft {
  serviceId: string;
  /** Strings, same reason every price box in this codebase is a string: a half-typed number is legal. */
  amounts: Record<VehicleClass, string>;
}

interface Draft {
  name: string;
  items: ItemDraft[];
}

const EMPTY_AMOUNTS: Record<VehicleClass, string> = { PASSENGER: '', CROSSOVER: '', SUV: '', PICKUP: '', VAN: '' };

const EMPTY: Draft = { name: '', items: [] };

const draftOf = (b: Bundle): Draft => ({
  name: b.name,
  items: b.items.map((it) => ({
    serviceId: it.serviceId,
    amounts: VEHICLE_CLASSES.reduce(
      (acc, c) => ({ ...acc, [c.key]: it.prices.find((p) => p.vehicleClass === c.key)?.amount ?? '' }),
      {} as Record<VehicleClass, string>,
    ),
  })),
});

export function BundlesList({ bundles, services }: { bundles: Bundle[]; services: ServiceRef[] }) {
  const [editing, setEditing] = useState<{ bundle: Bundle | null; draft: Draft } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const active = bundles.filter((b) => b.active);
  const archived = bundles.filter((b) => !b.active);

  const toggle = (b: Bundle) =>
    start(async () => {
      const res = await setBundleActive(b.id, !b.active);
      setError(res?.error ?? null);
    });

  return (
    <>
      {error && (
        <div className="banner err" role="alert">
          <span aria-hidden>✕</span>
          <span>{error}</span>
        </div>
      )}

      <div className="views">
        <button className="btn primary" type="button" onClick={() => setEditing({ bundle: null, draft: EMPTY })}>
          ＋ Комплекс
        </button>
      </div>

      {active.length === 0 ? (
        <div className="empty">
          <p className="muted">Комплексов пока нет — соберите первый из уже заведённых услуг.</p>
        </div>
      ) : (
        <div className="olist svclist">
          <div className="svhead" aria-hidden>
            <div>Комплекс</div>
            {VEHICLE_CLASSES.map((c) => (
              <div key={c.key} className="r">
                {c.label}
              </div>
            ))}
            <div />
          </div>
          {active.map((b) => (
            <Row key={b.id} bundle={b} onEdit={() => setEditing({ bundle: b, draft: draftOf(b) })} onToggle={() => toggle(b)} pending={pending} />
          ))}
        </div>
      )}

      {/* Archived below the work, same rule as the price list: a bundle that has ever been sold is part
          of the history of every order that bought it. Archiving forbids only the NEXT choice. */}
      {archived.length > 0 && (
        <section className="tsec" style={{ marginTop: '1.8rem' }}>
          <div className="tsec-h">
            <h2>В архиве</h2>
            <span className="n">{archived.length}</span>
            <span className="why">нельзя выбрать в новом заказе — старые не тронуты</span>
          </div>
          <div className="olist svclist">
            {archived.map((b) => (
              <Row key={b.id} bundle={b} onEdit={() => setEditing({ bundle: b, draft: draftOf(b) })} onToggle={() => toggle(b)} pending={pending} />
            ))}
          </div>
        </section>
      )}

      {editing && (
        <Sheet
          bundle={editing.bundle}
          draft={editing.draft}
          services={services}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            setError(null);
          }}
        />
      )}
    </>
  );
}

function Row({
  bundle,
  onEdit,
  onToggle,
  pending,
}: {
  bundle: Bundle;
  onEdit: () => void;
  onToggle: () => void;
  pending: boolean;
}) {
  return (
    <div className={`svrow${bundle.active ? '' : ' off'}`}>
      <div className="ocol">
        <div className="oname">{bundle.name}</div>
        <div className="ocar">
          <span className="muted">
            {bundle.items.length} {bundle.items.length === 1 ? 'услуга' : bundle.items.length < 5 ? 'услуги' : 'услуг'}
          </span>
        </div>
        {bundle.items.length > 0 && (
          <div className="orisks">
            {bundle.items.map((it) => (
              <span key={it.serviceId} className="risk">
                {it.service.name}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* One cell per vehicle class — the SUM of what the components inside cost on that car. */}
      {VEHICLE_CLASSES.map((c) => (
        <div key={c.key} className="ocol svprice tnum" data-class={c.label}>
          {money(bundleTotal(bundle, c.key).toFixed(2))}
        </div>
      ))}

      <div className="ocol svact">
        <button className="btn small" type="button" onClick={onEdit}>
          Править
        </button>
        <button className="btn small" type="button" onClick={onToggle} disabled={pending}>
          {bundle.active ? 'В архив' : 'Вернуть'}
        </button>
      </div>
    </div>
  );
}

/** Create and edit are ONE sheet, same reason as `services-list.tsx`: two forms for one object is how
    two forms start disagreeing. */
function Sheet({
  bundle,
  draft: initial,
  services,
  onClose,
  onSaved,
}: {
  bundle: Bundle | null;
  draft: Draft;
  services: ServiceRef[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [draft, setDraft] = useState<Draft>(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const activeServices = services.filter((s) => s.active);

  const totals = VEHICLE_CLASSES.map((c) => ({
    ...c,
    sum: draft.items.reduce((acc, it) => acc + (Number(it.amounts[c.key]) || 0), 0),
  }));

  const ready = draft.name.trim() !== '' && draft.items.length > 0 && draft.items.every((it) => it.serviceId !== '');

  const save = () => {
    const payload: BundlePayload = {
      name: draft.name.trim(),
      // PATCH replaces the whole item set — every component the sheet shows is sent, with only the
      // classes that have a number, same rule the price list uses: an empty box is «this component
      // does not price on that car», and it has to survive the round trip.
      items: draft.items.map((it) => ({
        serviceId: it.serviceId,
        prices: VEHICLE_CLASSES.filter((c) => it.amounts[c.key].trim() !== '').map((c) => ({
          vehicleClass: c.key,
          amount: Number(it.amounts[c.key]),
        })),
      })),
      // THE VERSION THIS SHEET WAS OPENED ON — same optimistic lock as the price list, and for the
      // same reason: PATCH replaces the whole item set, so an edit built on a stale read would erase a
      // component the admin never saw, not merely lose a race.
      expectedUpdatedAt: bundle?.updatedAt,
    };

    start(async () => {
      const res = bundle ? await updateBundle(bundle.id, payload) : await createBundle(payload);
      if (res?.error) setError(res.error);
      else onSaved();
    });
  };

  return (
    <div className="sheet-backdrop" role="dialog" aria-modal="true" aria-label={bundle ? 'Правка комплекса' : 'Новый комплекс'}>
      <div className="sheet">
        <div className="sheet-h">
          <h2>{bundle ? 'Правка комплекса' : 'Новый комплекс'}</h2>
          <button className="btn small" type="button" onClick={onClose}>
            Закрыть
          </button>
        </div>

        <div className="sheet-b">
          {error && (
            <div className="banner err" role="alert" style={{ marginTop: 0 }}>
              <span aria-hidden>✕</span>
              <span>{error}</span>
            </div>
          )}

          <div className="row">
            <div>
              <label htmlFor="bn-name">Название</label>
              <input
                id="bn-name"
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                placeholder="Комплекс «Стандарт»"
              />
            </div>
          </div>

          <div className="sheet-s">Состав</div>
          {draft.items.length === 0 && <p className="faint">Добавьте хотя бы одну услугу.</p>}
          {draft.items.map((it, idx) => (
            <div key={idx} style={{ marginBottom: '.6rem' }}>
              <div className="row" style={{ alignItems: 'center' }}>
                <div style={{ flex: 1 }}>
                  <ServiceCombobox
                    services={activeServices}
                    value={it.serviceId}
                    onChange={(id) =>
                      setDraft({ ...draft, items: draft.items.map((x, i) => (i === idx ? { ...x, serviceId: id } : x)) })
                    }
                  />
                </div>
                {/* Neutral, not danger — removing an unsaved component has no durable consequence. */}
                <button
                  type="button"
                  className="btn small fixed"
                  aria-label="Убрать услугу"
                  onClick={() => setDraft({ ...draft, items: draft.items.filter((_, i) => i !== idx) })}
                >
                  −
                </button>
              </div>
              <div className="row">
                {VEHICLE_CLASSES.map((c) => (
                  <div key={c.key}>
                    <label htmlFor={`bn-p-${idx}-${c.key}`}>{c.label}</label>
                    <input
                      id={`bn-p-${idx}-${c.key}`}
                      type="number"
                      min="0"
                      step="100"
                      value={it.amounts[c.key]}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          items: draft.items.map((x, i) =>
                            i === idx ? { ...x, amounts: { ...x.amounts, [c.key]: e.target.value } } : x,
                          ),
                        })
                      }
                      placeholder={c.hint}
                    />
                  </div>
                ))}
              </div>
            </div>
          ))}
          <div className="row" style={{ marginTop: '.2rem' }}>
            <button
              type="button"
              className="btn small fixed"
              disabled={activeServices.length === 0}
              onClick={() =>
                setDraft({
                  ...draft,
                  items: [...draft.items, { serviceId: activeServices[0]?.id ?? '', amounts: { ...EMPTY_AMOUNTS } }],
                })
              }
            >
              ＋ Услуга
            </button>
          </div>

          <div className="sheet-s">Цена комплекса клиенту</div>
          {/* Σ of the boxes above — read-only, so nobody types a number that disagrees with its own
              components. This is what a client actually pays, and it is not stored: it is recomputed
              every time the list renders, from whatever the components above say right now. */}
          <div className="row">
            {totals.map((t) => (
              <div key={t.key} className="fixed tnum" style={{ minWidth: '5rem' }}>
                <div className="faint">{t.label}</div>
                <div>{money(t.sum.toFixed(2))}</div>
              </div>
            ))}
          </div>
        </div>

        <div className="sheet-f">
          {bundle && (
            <span className="faint">Новая цена пойдёт в следующие заказы. Уже выписанные не изменятся.</span>
          )}
          <button className="btn primary fixed" type="button" onClick={save} disabled={!ready || pending}>
            {bundle ? 'Сохранить' : 'Завести'}
          </button>
        </div>
      </div>
    </div>
  );
}
