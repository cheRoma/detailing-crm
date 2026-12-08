import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { installedModules } from '@/lib/installed-modules';

export const metadata: Metadata = { title: 'Комплексы — инструкция' };

/**
 * The page exists to retire a workaround, not just to describe a screen: before bundles, «мойка в
 * подарок» was built by hand — a separate zero-priced service line with a -100% discount, just so the
 * washer had something to be paid from. That trick is what a bundle replaces, so the page leads with it
 * rather than with the form.
 *
 * The one nuance worth protecting from a future edit: a bundle explodes into its component service
 * lines INSIDE the order (so each master keeps getting paid from his own service), and collapses back
 * into one line ONLY on the act the client signs (`acts.service.ts`, groups by `bundleGroupId`). Do not
 * simplify this to «one line everywhere» — it would be wrong about the order screen the owner actually
 * uses to split pay between masters.
 */
export default async function ComplexesHelp() {
  if (!(await installedModules()).bundles) notFound();
  return (
    <article>
      <h1>Комплексы</h1>
      <p className="lede">
        Комплекс — несколько услуг, которые продаются одной позицией. Полировка, керамика и мойка одним
        нажатием, вместо того чтобы добавлять их в заказ по одной.
      </p>

      <h2>Зачем это нужно</h2>
      <p>
        Раньше, чтобы мойщик получил свою долю за мойку внутри пакета «полировка + керамика + мойка»,
        мойку заводили отдельной услугой с ценой и тут же давали скидку 100% — иначе клиенту в счёте
        вылезала лишняя строка с оплатой. Работало, но криво: в счёте посторонняя цифра, а скидку 100%
        приходилось объяснять при каждой проверке.
      </p>
      <p>
        Комплекс решает это без фокусов: у мойки внутри комплекса своя настоящая цена, она честно входит
        в общую сумму, а клиент видит одну строку — без «−100%» и без лишних позиций.
      </p>

      <h2>Завести комплекс</h2>
      <p>
        Пункт <span className="uiref">Комплексы</span> в меню, рядом с <span className="uiref">Услуги</span>.
        Виден только владельцу и администратору — как и сам прайс.
      </p>
      <ol className="steps">
        <li>
          <b>
            <span className="uiref">＋ Комплекс</span>
          </b>
          <p>Откроется форма: название и состав.</p>
        </li>
        <li>
          <b>Название</b>
          <p>
            Как это увидит клиент, например «Комплекс «Стандарт»» — эта строка потом появится в акте
            приёмки.
          </p>
        </li>
        <li>
          <b>Состав</b>
          <p>
            Кнопкой <span className="uiref">＋ Услуга</span> добавляйте уже заведённые услуги — полировку,
            керамику, мойку. Для каждой впишите цену по классам кузова: <span className="uiref">S</span>,{' '}
            <span className="uiref">M</span>, <span className="uiref">L</span>,{' '}
            <span className="uiref">SUV</span> — теми же числами, что и в обычном прайсе на эту услугу.
          </p>
          <p className="faint">
            Мойку тоже впишите с настоящей ценой, а не с нулём: она войдёт в общую сумму комплекса и
            останется основанием для зарплаты мойщика.
          </p>
        </li>
      </ol>

      <h2>Цена клиенту</h2>
      <p>
        Внизу формы — <span className="uiref">Цена комплекса клиенту</span>: сумма цен всех услуг внутри,
        по каждому классу кузова отдельно. Числа не вводятся руками — система складывает их сама из строк
        выше, так что комплекс не может разойтись со своим составом.
      </p>
      <p className="faint">
        Поднимете цену одной из услуг в прайсе позже — сумма комплекса пересчитается для новых заказов.
        Уже проданные комплексы не пострадают: цена, как и у обычной услуги, копируется в заказ в момент
        продажи.
      </p>

      <h2>Комплекс в заказе</h2>
      <p>
        При оформлении заказа — блок <span className="uiref">Комплекс (необязательно)</span>. Выберите
        комплекс из списка, и все его услуги добавятся разом, по цене для класса кузова этой машины.
      </p>
      <p>
        Внутри заказа комплекс по-прежнему видно по услугам — так и должно быть: в блоке{' '}
        <span className="uiref">Мастера по работам</span> вы, как обычно, распределяете каждую услугу
        между мастерами отдельно. Комплекс не мешает делить работу — он просто избавляет от добавления
        услуг по одной. <Link href="/help/order">Подробнее про заказ →</Link>
      </p>

      <div className="example">
        <span className="t">Пример</span>
        <p>
          Заводите комплекс «Стандарт»: полировка 12 000 ₽, керамика 8 000 ₽, мойка 1 500 ₽ (класс M).
          Клиенту — 21 500 ₽ одной позицией. При выдаче полировку и керамику делает один мастер, мойку —
          другой: каждому зарплата считается со своей услуги, как и раньше.
        </p>
      </div>

      <h2>В акте — одна строка</h2>
      <p>
        В акте приёмки, который подписывает клиент, услуги одного комплекса схлопываются в одну строку:{' '}
        <span className="uiref">Комплекс «Стандарт» — 21 500 ₽</span>, без списка составляющих и без
        скидки. Клиент видит понятную цену за пакет, а не бухгалтерию внутри него.{' '}
        <Link href="/help/act">Про акт приёмки →</Link>
      </p>

      <h2>Архив</h2>
      <p>
        Кнопка <span className="uiref">В архив</span> у комплекса — как и у обычной услуги: убирает его из
        выбора в новых заказах, но ничего не удаляет. Уже проданные комплексы остаются в истории машины
        без изменений. Вернуть из архива можно в любой момент кнопкой{' '}
        <span className="uiref">Вернуть</span>.
      </p>

      <p>
        Про зарплату мастеров с разных услуг внутри одного комплекса — на странице{' '}
        <Link href="/help/money">«Деньги»</Link>.
      </p>
    </article>
  );
}
