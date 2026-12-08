'use client';

import { useState, useTransition } from 'react';
import { SheetBackdrop } from '@/app/sheet-backdrop';
import { createInvoice } from './actions';

interface CompanyOption {
  id: string;
  name: string;
}

/**
 * «＋ Новый счёт» — a draft over a company's un-billed delivered work in a period. Same sheet shape as
 * `NewOrderModal` (`app/orders/new-order-modal.tsx`): a button that opens a backdrop-sheet, a client
 * component holding the form state, a server action that either redirects to the new card or returns
 * `{ error }` for THIS sheet to show. Copying that shape rather than inventing a second one is the
 * point — a form is a mechanism, and two mechanisms for "create a thing and go to its card" is exactly
 * how they drift (see the law at the top of this task's brief).
 */
export function NewInvoiceModal({
  companies,
  defaultPeriod,
}: {
  companies: CompanyOption[];
  defaultPeriod: { start: string; end: string };
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="btn primary" type="button" onClick={() => setOpen(true)}>
        ＋ Новый счёт
      </button>
      {open && <Sheet companies={companies} defaultPeriod={defaultPeriod} onClose={() => setOpen(false)} />}
    </>
  );
}

function Sheet({
  companies,
  defaultPeriod,
  onClose,
}: {
  companies: CompanyOption[];
  defaultPeriod: { start: string; end: string };
  onClose: () => void;
}) {
  const [clientId, setClientId] = useState(companies[0]?.id ?? '');
  const [periodStart, setPeriodStart] = useState(defaultPeriod.start);
  const [periodEnd, setPeriodEnd] = useState(defaultPeriod.end);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const hasCompanies = companies.length > 0;
  const canSubmit = hasCompanies && clientId !== '' && periodStart !== '' && periodEnd !== '' && !pending;

  const submit = () => {
    setError(null);
    startTransition(async () => {
      const res = await createInvoice({ clientId, periodStart, periodEnd });
      if (res?.error) setError(res.error); // success redirects and never returns here
    });
  };

  return (
    <SheetBackdrop onClose={onClose}>
      <div className="sheet">
        <div className="sheet-h">
          <h2>Новый счёт</h2>
          <button className="btn small" type="button" onClick={onClose}>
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

          {!hasCompanies ? (
            <p className="faint">
              Нет ни одной компании — сначала добавьте клиента с типом «Юрлицо» в разделе «Клиенты».
            </p>
          ) : (
            <>
              <h3 className="sheet-s">Компания</h3>
              <select value={clientId} onChange={(e) => setClientId(e.target.value)} aria-label="Компания">
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>

              <h3 className="sheet-s">Период</h3>
              <div className="row" style={{ alignItems: 'flex-end' }}>
                <div>
                  <label htmlFor="ni-start">С</label>
                  <input
                    id="ni-start"
                    type="date"
                    value={periodStart}
                    onChange={(e) => setPeriodStart(e.target.value)}
                    required
                  />
                </div>
                <div>
                  <label htmlFor="ni-end">По</label>
                  <input
                    id="ni-end"
                    type="date"
                    value={periodEnd}
                    onChange={(e) => setPeriodEnd(e.target.value)}
                    required
                  />
                </div>
              </div>
              <p className="faint" style={{ marginTop: '.6rem' }}>
                В счёт войдут все выданные заказы компании за этот период, ещё не попавшие в другой счёт.
                Если таких нет, счёт создать не получится.
              </p>
            </>
          )}
        </div>

        <div className="sheet-f">
          <button className="btn primary fixed" type="button" disabled={!canSubmit} onClick={submit}>
            {pending ? 'Создаём…' : 'Создать черновик'}
          </button>
        </div>
      </div>
    </SheetBackdrop>
  );
}
