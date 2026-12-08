import Link from 'next/link';
import type { Role } from '@/lib/roles';
import { formatMonth, formatMonthGenitive, SALARY_UNIT_LABELS, type PayrollProfile } from '@/lib/payroll';
import { updatePayTerms } from './actions';
import { SalaryFields } from './salary-fields';

/** Salary and studio-profit terms are versioned by month, separately from dated master rates. */
export function PayTermsSection({
  userId,
  role,
  profile,
  month,
  week,
}: {
  userId: string;
  role: Role;
  profile: PayrollProfile;
  /** Открыта неделя (её понедельник) — после сохранения вернуться на неё, а не в месяц. */
  week?: string | null;
  /** Месяц, который сейчас показан в деньгах: условия показываются за него же. */
  month: string;
}) {
  const salary = profile.salary;
  const unit = profile.salaryUnit;
  const mode = salary === null ? 'NONE' : (unit ?? 'PER_PERIOD');
  // «40000.00» в поле ввода читается хуже, чем «40000».
  const salaryValue = salary === null ? '' : String(Number(salary));
  /**
   * Форма правит ТОТ МЕСЯЦ, КОТОРЫЙ ПОКАЗАН, а не молча текущий.
   *
   * Секция показывает условия за выбранный месяц и подставляет его сумму, поэтому «поправить» здесь
   * означает поправить его. Пока умолчанием стоял текущий месяц, владелец, листавший июнь и
   * исправлявший июньский оклад до сведения, писал бы июль — и заметил бы это только если бы
   * приглядывался к полю с датой.
   *
   * Если показанный месяц уже сведён, API откажет с внятной причиной — это лучше, чем молча
   * перенаправить правку на другой месяц.
   */
  const defaultMonth = month;

  return (
    <section className="card" style={{ marginBottom: '1rem' }} aria-label="Условия оплаты">
      <div className="card-b">
        <h2 className="dr-s">Условия оплаты</h2>
        <p className="faint" style={{ marginTop: 0 }}>
          Здесь задаются оклад и процент от остатка студии.
          {role === 'MASTER' && <> Процент с работ можно задать ниже, в блоке «Личная ставка мастера».
            По умолчанию действуют ставки из <Link href="/services">услуг</Link>.</>}
        </p>

        <p className="faint">
          {salary === null ? (
            <>
              За {formatMonth(month)}: оклада нет.
            </>
          ) : (
            <>
              За {formatMonth(month)}:{' '}
              <strong className="tnum">{Number(salary).toLocaleString('ru-RU')} ₽</strong>{' '}
              {unit ? SALARY_UNIT_LABELS[unit] : ''}.
            </>
          )}
        </p>

        <form action={updatePayTerms.bind(null, userId)} style={{ display: 'flex', flexDirection: 'column', gap: '.6rem' }}>
          {week && <input type="hidden" name="returnWeek" value={week} />}
          <div className="row">
            {/* `key` remounts the pair after a save: the redirect brings new saved values, and a
                client component would otherwise keep showing what was typed before. */}
            <SalaryFields key={`${month}:${mode}:${salaryValue}`} mode={mode} salary={salaryValue} />
            <label className="fixed" style={{ flex: '0 1 11rem' }}>
              % от «осталось студии»
              <input
                key={`pct:${month}:${profile.studioProfitPct ?? ''}`}
                name="studioPct"
                inputMode="decimal"
                defaultValue={profile.studioProfitPct === null ? '' : String(Number(profile.studioProfitPct))}
                placeholder="—"
              />
            </label>
            {/*
              * Месяц действия — обязательное поле, а не молчаливое «сегодня». Владелец, меняющий
              * оклад, обязан видеть, с какого месяца он поедет: прошлое не переписывается, и
              * сведённый месяц API откажется менять вовсе.
              */}
            <label className="fixed" style={{ flex: '0 1 9rem' }}>
              Действует с
              <input type="month" name="month" defaultValue={defaultMonth} required />
            </label>
          </div>

          <small className="faint">
            У администратора процент считается с остатка по выданным заказам, за которые он отвечает.
            CRM вычитает из суммы заказа зарплаты, материалы и прочие расходы. Оставьте поле пустым, если процента нет.
          </small>
          <small className="faint">
            {role === 'ADMIN'
              ? 'Для оплаты за выход выберите «За смену» и укажите сумму, например 2 500 ₽. Дни выхода отмечайте в календаре.'
              : 'При оплате за смену укажите число смен в расчёте зарплаты.'}
          </small>

          <button className="btn fixed" type="submit" style={{ alignSelf: 'flex-end' }}>
            Сохранить условия
          </button>
        </form>

        {/*
          * История — это ИЗМЕНЕНИЯ, а одна-единственная версия изменением не является: действующие
          * условия и так названы выше. Особенно это касается строки «с января 1970» — она появилась
          * при переезде на версионирование и означает «условия действовали всегда», а не решение,
          * которое кто-то принимал. Выдавать её за событие — врать о прошлом.
          */}
        {profile.history.length > 1 && (
          /*
           * Лента изменений видна намеренно. Условия оплаты — предмет разговора между людьми, и
           * «мне обещали другое» должно разрешаться экраном, а не памятью.
           */
          <>
            <h3 className="dr-s">Как платили раньше</h3>
            <ul className="plain">
              {profile.history.map((v) => (
                <li key={v.month} style={{ display: 'flex', gap: '.6rem', alignItems: 'baseline' }}>
                  <span className="tnum" style={{ minWidth: '8rem' }}>
                    с {formatMonthGenitive(v.month)}
                  </span>
                  <span>
                    {v.salary === null ? (
                      'без оклада'
                    ) : (
                      <>
                        <span className="tnum">{Number(v.salary).toLocaleString('ru-RU')} ₽</span>{' '}
                        {v.salaryUnit ? SALARY_UNIT_LABELS[v.salaryUnit] : ''}
                      </>
                    )}
                    {v.studioProfitPct !== null &&
                      ` · ${Number(v.studioProfitPct).toLocaleString('ru-RU')} % от «осталось студии»`}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  );
}
