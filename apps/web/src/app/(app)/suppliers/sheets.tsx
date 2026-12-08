'use client';

import { useState, useTransition } from 'react';
import { SheetBackdrop } from '@/app/sheet-backdrop';
import { PHONE_HINT, phoneAcceptable } from '@/lib/phone';
import { blankToNull } from '@/lib/supplier-format';
import type { Supplier, SupplierLegalEntity } from '@/lib/suppliers';
import { addLegalEntityAction, createSupplierAction, updateLegalEntityAction, updateSupplierAction } from './actions';
import { callAction } from '@/lib/call-action';

/**
 * Листы «Поставщик» и «Юрлицо». Кнопка и лист живут вместе: список, карточка и строка юрлица зовут
 * одну и ту же кнопку, а не держат у себя состояние «какой лист открыт».
 *
 * Закрытие кликом мимо — только через `SheetBackdrop`: он не закроет лист, когда человек тянет
 * выделение текста за его край.
 */

export function SupplierButton({
  supplier,
  label,
  className = 'btn small',
}: {
  /** Нет — новый поставщик. */
  supplier?: Supplier;
  label: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>
        {label}
      </button>
      {open && <SupplierSheet supplier={supplier} onClose={() => setOpen(false)} />}
    </>
  );
}

function SupplierSheet({ supplier, onClose }: { supplier?: Supplier; onClose: () => void }) {
  const [name, setName] = useState(supplier?.name ?? '');
  const [contactPerson, setContactPerson] = useState(supplier?.contactPerson ?? '');
  const [phone, setPhone] = useState(supplier?.phone ?? '');
  const [email, setEmail] = useState(supplier?.email ?? '');
  const [notes, setNotes] = useState(supplier?.notes ?? '');
  const [active, setActive] = useState(supplier?.active ?? true);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const title = supplier ? 'Поставщик' : 'Новый поставщик';
  // Same rule as the client form: blank is fine, a number in any common spelling is fine, anything else
  // is refused here — the API stores a supplier's phone as typed, so this is the only gate it has.
  const phoneOk = phoneAcceptable(phone);
  const ready = name.trim() !== '' && phoneOk;

  const submit = () =>
    start(async () => {
      setError(null);
      const input = {
        name: name.trim(),
        contactPerson: blankToNull(contactPerson),
        // Телефон — как набрали, без канонизации: это контакт, а не ключ, и переписывать его молча не за чем.
        phone: blankToNull(phone),
        email: blankToNull(email),
        notes: blankToNull(notes),
      };
      const res = supplier
        ? await callAction(() => updateSupplierAction(supplier.id, { ...input, active }))
        : await callAction(() => createSupplierAction(input));
      if (res) setError(res.error);
      else onClose();
    });

  return (
    <SheetBackdrop onClose={onClose} label={title}>
      <div className="sheet">
        <div className="sheet-h">
          <h2>{title}</h2>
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
            <label>
              Название
              <input value={name} onChange={(e) => setName(e.target.value)} autoFocus placeholder="Детейлинг-опт" />
            </label>
            <div className="faint">Как вы его называете между собой. Юрлица с реквизитами — отдельно, в карточке.</div>
          </div>

          <div className="sheet-s">
            <label>
              Контактное лицо
              <input value={contactPerson} onChange={(e) => setContactPerson(e.target.value)} placeholder="Андрей" />
            </label>
            <div className="row">
              <label className="fixed" style={{ flex: '1 1 10rem' }}>
                Телефон
                <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="+7…" />
                {!phoneOk && <span className="danger-text">{PHONE_HINT}</span>}
              </label>
              <label className="fixed" style={{ flex: '1 1 10rem' }}>
                Почта
                <input value={email} onChange={(e) => setEmail(e.target.value)} inputMode="email" />
              </label>
            </div>
            <label>
              Заметка
              <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="привозит по вторникам" />
            </label>
          </div>

          {supplier && (
            <div className="sheet-s">
              <label className="row" style={{ gap: '.4rem', alignItems: 'center' }}>
                <input
                  type="checkbox"
                  className="fixed"
                  checked={active}
                  onChange={(e) => setActive(e.target.checked)}
                />
                <span>Работаем с ним</span>
              </label>
              <div className="faint">
                Снимите галочку, если больше у него не покупаете: из прихода он пропадёт, а закупки, оплаты и
                долг останутся здесь.
              </div>
            </div>
          )}
        </div>

        <div className="sheet-f">
          <button type="button" className="btn primary fixed" disabled={!ready || pending} onClick={submit}>
            {pending ? 'Сохраняем…' : supplier ? 'Сохранить' : 'Завести'}
          </button>
        </div>
      </div>
    </SheetBackdrop>
  );
}

export function LegalEntityButton({
  supplierId,
  entity,
  label,
  className = 'btn small',
}: {
  supplierId: string;
  /** Нет — новое юрлицо. */
  entity?: SupplierLegalEntity;
  label: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>
        {label}
      </button>
      {open && <LegalEntitySheet supplierId={supplierId} entity={entity} onClose={() => setOpen(false)} />}
    </>
  );
}

const digits = (v: string) => v.replace(/\s/g, '');

/**
 * ИНН юрлица — 10 цифр, ИП — 12; КПП — 9 и только у юрлица: ИП с КПП форма не сохраняет. Проверка мягкая, на форме: API реквизиты
 * поставщика не проверяет, а опечатка в ИНН всплывёт только в споре о платёжке.
 */
export function requisitesProblem(inn: string, kpp: string): string | null {
  const i = digits(inn);
  const k = digits(kpp);
  if (i !== '' && !/^(\d{10}|\d{12})$/.test(i)) return 'ИНН — 10 цифр у организации или 12 у ИП.';
  if (k !== '' && !/^\d{9}$/.test(k)) return 'КПП — 9 цифр.';
  // 12 цифр ИНН — это ИП, а у ИП КПП не существует. Номер в этом поле — опечатка или чужой КПП, и
  // сохранить его значит напечатать его потом в документах как реквизит, которого нет.
  if (/^\d{12}$/.test(i) && k !== '') return 'У ИП нет КПП — ИНН из 12 цифр значит ИП. Очистите поле КПП.';
  return null;
}

function LegalEntitySheet({
  supplierId,
  entity,
  onClose,
}: {
  supplierId: string;
  entity?: SupplierLegalEntity;
  onClose: () => void;
}) {
  const [legalName, setLegalName] = useState(entity?.legalName ?? '');
  const [inn, setInn] = useState(entity?.inn ?? '');
  const [kpp, setKpp] = useState(entity?.kpp ?? '');
  const [address, setAddress] = useState(entity?.address ?? '');
  const [paymentTerms, setPaymentTerms] = useState(entity?.paymentTerms ?? '');
  const [active, setActive] = useState(entity?.active ?? true);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const title = entity ? 'Юрлицо' : 'Новое юрлицо';
  const problem = requisitesProblem(inn, kpp);
  const ready = legalName.trim() !== '' && problem === null;

  const submit = () =>
    start(async () => {
      setError(null);
      const input = {
        legalName: legalName.trim(),
        inn: blankToNull(digits(inn)),
        kpp: blankToNull(digits(kpp)),
        address: blankToNull(address),
        paymentTerms: blankToNull(paymentTerms),
      };
      const res = entity
        ? await callAction(() => updateLegalEntityAction(supplierId, entity.id, { ...input, active }))
        : await callAction(() => addLegalEntityAction(supplierId, input));
      if (res) setError(res.error);
      else onClose();
    });

  return (
    <SheetBackdrop onClose={onClose} label={title}>
      <div className="sheet">
        <div className="sheet-h">
          <h2>{title}</h2>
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
            <label>
              Юридическое название
              <input
                value={legalName}
                onChange={(e) => setLegalName(e.target.value)}
                autoFocus
                placeholder="ООО «Детейлинг-опт» или ИП Смирнов А. В."
              />
            </label>
            <div className="row">
              <label className="fixed" style={{ flex: '1 1 10rem' }}>
                ИНН
                <input value={inn} onChange={(e) => setInn(e.target.value)} maxLength={14} inputMode="numeric" />
              </label>
              <label className="fixed" style={{ flex: '1 1 7rem' }}>
                КПП
                <input value={kpp} onChange={(e) => setKpp(e.target.value)} maxLength={11} inputMode="numeric" />
              </label>
            </div>
            {/* Как в «Настройках» студии: пустое поле рядом с заполненным ИНН читается как «я что-то
                забыл», а у ИП КПП просто не существует. */}
            <div className="faint">У ИП КПП нет — оставьте поле пустым.</div>
            {problem && (inn !== '' || kpp !== '') && <div className="danger-text">{problem}</div>}
          </div>

          <div className="sheet-s">
            <label>
              Адрес
              <input value={address} onChange={(e) => setAddress(e.target.value)} />
            </label>
            <label>
              Условия оплаты
              <input
                value={paymentTerms}
                onChange={(e) => setPaymentTerms(e.target.value)}
                placeholder="отсрочка 14 дней"
              />
            </label>
          </div>

          {entity && (
            <div className="sheet-s">
              <label className="row" style={{ gap: '.4rem', alignItems: 'center' }}>
                <input
                  type="checkbox"
                  className="fixed"
                  checked={active}
                  onChange={(e) => setActive(e.target.checked)}
                />
                <span>Покупаем через это юрлицо</span>
              </label>
              <div className="faint">Без галочки его не будет в приходе. Прошлые закупки через него останутся.</div>
            </div>
          )}
        </div>

        <div className="sheet-f">
          <button type="button" className="btn primary fixed" disabled={!ready || pending} onClick={submit}>
            {pending ? 'Сохраняем…' : entity ? 'Сохранить' : 'Добавить'}
          </button>
        </div>
      </div>
    </SheetBackdrop>
  );
}
