'use client';

import { useState, useTransition } from 'react';
import { qty } from '@/lib/stock-format';
import type { Material } from '@/lib/stock';
import type { ServiceWithNorms, VehicleFactors } from '@/lib/norms';
import { setNormsAction, setVehicleFactorsAction } from './actions';
import { callAction } from '@/lib/call-action';

/**
 * «Сколько чего уходит на работу».
 *
 * The screen that turns the warehouse from a list into an accounting system. With no norms on file a
 * hand-over writes off nothing at all — stock never moves, materials cost zero, and the margin lies in
 * the owner's favour on every car. Filling this table is what makes those numbers true.
 *
 * Norms are per service and per MATERIAL, one figure, for the average car. The car's vehicle class is
 * handled by five dials at the top rather than by a «service × material × 5 classes» matrix — which
 * would be hundreds of fields, and hundreds of fields do not get filled in.
 */

const CLASSES: Array<{ key: keyof VehicleFactors; label: string; hint: string }> = [
  { key: 'factorPassenger', label: 'Легковой', hint: 'Rio, Camry, Octavia' },
  { key: 'factorCrossover', label: 'Кроссовер', hint: 'RAV4, Tucson' },
  { key: 'factorSuv', label: 'Внедорожник', hint: 'X5, Land Cruiser' },
  { key: 'factorPickup', label: 'Пикап', hint: 'Hilux, Amarok, RAM, F-150' },
  { key: 'factorVan', label: 'Минивэн', hint: 'T5, T6, Multivan' },
];

export function NormsList({
  services,
  materials,
  factors,
  canEditFactors,
}: {
  services: ServiceWithNorms[];
  materials: Material[];
  factors: VehicleFactors;
  canEditFactors: boolean;
}) {
  const [editing, setEditing] = useState<ServiceWithNorms | null>(null);
  const [error, setError] = useState<string | null>(null);

  const withoutNorms = services.filter((s) => s.norms.length === 0);

  return (
    <>
      {error && (
        <div className="banner err" role="alert">
          <span aria-hidden>✕</span>
          <span>{error}</span>
        </div>
      )}

      {/* The whole reason this screen exists, stated where it cannot be missed. */}
      {withoutNorms.length > 0 && (
        <div className="banner stale" role="status">
          <span aria-hidden>!</span>
          <span>
            <b>
              У {withoutNorms.length === services.length ? 'всех работ' : `${withoutNorms.length} работ`} не
              задан расход — по ним ничего не списывается.
            </b>
            Пока норма пуста, выдача машины не трогает склад, а материалы в отчётах равны нулю. Значит и
            маржа выглядит больше настоящей.
          </span>
        </div>
      )}

      <VehicleFactorsCard factors={factors} canEdit={canEditFactors} onError={setError} />

      <section className="card">
        <div className="card-h">
          <h2>Расход по работам</h2>
        </div>
        <div className="card-b">
          {services.length === 0 ? (
            <div className="empty">
              <p className="muted">Услуг пока нет.</p>
            </div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Работа</th>
                  <th>Что уходит</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {services.map((s) => (
                  <tr key={s.id}>
                    <td>
                      {s.name}
                      {!s.active && <span className="faint"> · архив</span>}
                    </td>
                    <td>
                      {s.norms.length === 0 ? (
                        <span className="pill stale">не задан</span>
                      ) : (
                        <span className="muted">
                          {s.norms
                            .map((n) => `${n.material.name} — ${qty(n.qtyNorm)} ${n.material.unit}`)
                            .join(' · ')}
                        </span>
                      )}
                    </td>
                    <td className="right">
                      <button type="button" className="btn small fixed" onClick={() => setEditing(s)}>
                        {s.norms.length === 0 ? 'Задать' : 'Изменить'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>

      {editing && (
        <NormSheet
          service={editing}
          materials={materials}
          factors={factors}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}

function VehicleFactorsCard({
  factors,
  canEdit,
  onError,
}: {
  factors: VehicleFactors;
  canEdit: boolean;
  onError: (e: string | null) => void;
}) {
  const [values, setValues] = useState<Record<string, string>>({
    factorPassenger: factors.factorPassenger,
    factorCrossover: factors.factorCrossover,
    factorSuv: factors.factorSuv,
    factorPickup: factors.factorPickup,
    factorVan: factors.factorVan,
  });
  const [pending, start] = useTransition();
  const [saved, setSaved] = useState(false);

  const dirty = CLASSES.some((c) => Number(values[c.key]) !== Number(factors[c.key]));
  const valid = CLASSES.every((c) => Number(values[c.key]) > 0);

  return (
    <section className="card">
      <div className="card-h">
        <h2>Класс машины</h2>
      </div>
      <div className="card-b">
        <p className="muted" style={{ margin: '0 0 .8rem', fontSize: '14px' }}>
          На внедорожник пасты уходит больше, чем на малолитражку. Норма ниже задаётся <b>на среднюю
          машину</b>, а эти коэффициенты подгоняют её под класс кузова. 1 — ровно по норме.
        </p>

        <div className="row">
          {CLASSES.map((c) => (
            <label key={c.key} className="fixed" style={{ flex: '1 1 7rem' }}>
              {c.label}
              <input
                type="number"
                min={0.001}
                max={10}
                step={0.05}
                value={values[c.key]}
                disabled={!canEdit || pending}
                aria-label={`Коэффициент: ${c.label}`}
                onChange={(e) => setValues((v) => ({ ...v, [c.key]: e.target.value }))}
              />
              <span className="faint">{c.hint}</span>
            </label>
          ))}
        </div>

        {canEdit ? (
          <div className="row" style={{ marginTop: '.8rem', justifyContent: 'flex-end' }}>
            {saved && !dirty && <span className="faint fixed">Сохранено</span>}
            <button
              type="button"
              className="btn fixed"
              disabled={!dirty || !valid || pending}
              onClick={() =>
                start(async () => {
                  onError(null);
                  const res = await callAction(() => setVehicleFactorsAction({
                    factorPassenger: Number(values.factorPassenger),
                    factorCrossover: Number(values.factorCrossover),
                    factorSuv: Number(values.factorSuv),
                    factorPickup: Number(values.factorPickup),
                    factorVan: Number(values.factorVan),
                  }));
                  if (res) onError(res.error);
                  else setSaved(true);
                })
              }
            >
              {pending ? 'Сохраняем…' : 'Сохранить'}
            </button>
          </div>
        ) : (
          <div className="faint" style={{ marginTop: '.6rem' }}>
            Коэффициенты меняет владелец.
          </div>
        )}
      </div>
    </section>
  );
}

function NormSheet({
  service,
  materials,
  factors,
  onClose,
}: {
  service: ServiceWithNorms;
  materials: Material[];
  factors: VehicleFactors;
  onClose: () => void;
}) {
  const [rows, setRows] = useState<Array<{ materialId: string; qtyNorm: string }>>(
    service.norms.length > 0
      ? service.norms.map((n) => ({ materialId: n.materialId, qtyNorm: n.qtyNorm }))
      : [{ materialId: '', qtyNorm: '' }],
  );
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const filled = rows.filter((r) => r.materialId !== '' && r.qtyNorm !== '' && Number(r.qtyNorm) > 0);
  const dupes = new Set(filled.map((r) => r.materialId)).size !== filled.length;

  /**
   * Emptying a norm that EXISTED is not an edit, it is a demolition: `PUT /norms` replaces the set, so an
   * empty array puts this job straight back into «списывается ничего, маржа врёт» — the exact bug this
   * screen was built to end. Deleting the last row must therefore be a decision, not a slip of the hand,
   * so the button changes its name and its colour and says what it is about to do.
   *
   * An empty set is still a legitimate ANSWER — an inspection consumes nothing. It just cannot be the
   * accidental one.
   */
  const wipesExisting = service.norms.length > 0 && filled.length === 0;

  // Rows below the shelf's own precision write off nothing: stock is Decimal(12,3), so 0.0004 × 1 rounds
  // to 0.000. The norm would exist, the warning would go quiet, and nothing would move — the same lie in
  // a smaller font. Caught before it is saved, not after.
  const vanishing = filled.filter((r) =>
    CLASSES.every((c) => Number(r.qtyNorm) * Number(factors[c.key]) < 0.0005),
  );

  const ready =
    !dupes &&
    vanishing.length === 0 &&
    filled.length === rows.filter((r) => r.materialId !== '').length;

  const submit = () =>
    start(async () => {
      setError(null);
      const res = await callAction(() => setNormsAction(
        service.id,
        filled.map((r) => ({ materialId: r.materialId, qtyNorm: Number(r.qtyNorm) })),
      ));
      if (res) setError(res.error);
      else onClose();
    });

  return (
    <div className="sheet-backdrop" role="dialog" aria-modal="true" aria-label="Расход на работу">
      <div className="sheet">
        <div className="sheet-h">
          <h2>Расход: {service.name}</h2>
          <button type="button" className="btn small" onClick={onClose}>
            Закрыть
          </button>
        </div>

        <div className="sheet-b">
          {error && (
            <div className="banner err" role="alert">
              <span aria-hidden>✕</span>
              <span>{error}</span>
            </div>
          )}

          <div className="sheet-s">
            <div className="faint">
              Сколько уходит <b>на одну работу, на среднюю машину</b>. На другие классы система пересчитает
              сама.
            </div>

            {rows.map((row, i) => {
              const m = materials.find((x) => x.id === row.materialId);
              return (
                <div key={i} className="row">
                  <label className="fixed" style={{ flex: '2 1 10rem' }}>
                    Материал
                    <select
                      value={row.materialId}
                      aria-label={`Материал ${i + 1}`}
                      onChange={(e) =>
                        setRows((rs) => rs.map((r, j) => (j === i ? { ...r, materialId: e.target.value } : r)))
                      }
                    >
                      <option value="">— выбрать —</option>
                      {materials.map((mat) => (
                        <option key={mat.id} value={mat.id}>
                          {mat.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="fixed" style={{ flex: '1 1 6rem' }}>
                    Сколько {m ? m.unit : ''}
                    <input
                      type="number"
                      min={0}
                      step={0.001}
                      value={row.qtyNorm}
                      aria-label={`Норма ${i + 1}`}
                      onChange={(e) =>
                        setRows((rs) => rs.map((r, j) => (j === i ? { ...r, qtyNorm: e.target.value } : r)))
                      }
                    />
                  </label>
                  <button
                    type="button"
                    className="btn small danger fixed"
                    aria-label={`Убрать ${i + 1}`}
                    onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}
                  >
                    −
                  </button>
                </div>
              );
            })}

            {dupes && <div className="faint" style={{ color: 'var(--danger-ink)' }}>Материал повторяется.</div>}

            {vanishing.length > 0 && (
              <div className="faint" style={{ color: 'var(--danger-ink)' }}>
                Слишком мало — при таком расходе не спишется ничего. Склад считает до тысячных.
              </div>
            )}

            <button
              type="button"
              className="btn small"
              onClick={() => setRows((rs) => [...rs, { materialId: '', qtyNorm: '' }])}
            >
              ＋ Материал
            </button>
          </div>

          {/* The demolition, named. Removing the last row of an existing norm is a legitimate thing to
              want («осмотр материалов не тратит») and a catastrophic thing to do by accident. */}
          {wipesExisting && (
            <div className="banner stale" role="status">
              <span aria-hidden>!</span>
              <span>
                <b>Расход будет убран полностью.</b>
                По этой работе перестанут списываться материалы, а её себестоимость станет нулевой. Так и
                надо, если работа действительно ничего не тратит.
              </span>
            </div>
          )}

          {/* What this will actually take off the shelf, per class. The dials are abstract until you see
              them spend paste. */}
          {filled.length > 0 && (
            <div className="sheet-s">
              <h3 style={{ fontSize: '14px' }}>Спишется при выдаче</h3>
              <div className="receipt">
                {CLASSES.map((c) => (
                  <div key={c.key} className="rline">
                    <span>{c.label}</span>
                    <span>
                      {filled
                        .map((r) => {
                          const m = materials.find((x) => x.id === r.materialId);
                          if (!m) return null;
                          const amount = Number(r.qtyNorm) * Number(factors[c.key]);
                          return `${qty(amount)} ${m.unit}`;
                        })
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="sheet-f">
          <span className="faint">Изменится только то, что спишется дальше. Прошлые заказы не тронутся.</span>
          <button
            type="button"
            className={`btn fixed ${wipesExisting ? 'danger' : 'primary'}`}
            disabled={!ready || pending}
            onClick={submit}
          >
            {pending ? 'Сохраняем…' : wipesExisting ? 'Убрать расход' : 'Сохранить'}
          </button>
        </div>
      </div>
    </div>
  );
}
