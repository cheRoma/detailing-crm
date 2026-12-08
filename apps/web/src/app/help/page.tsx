import Link from 'next/link';
import { installedModules } from '@/lib/installed-modules';

/**
 * The hub. Two jobs, in this order:
 *   1. tell a person who has never seen the system what it is FOR, in one screen;
 *   2. get them to the page written for THEIR role, because a master and an owner share almost no
 *      screens and reading each other's instructions is how people learn the wrong buttons.
 */
export default async function HelpHome() {
  const modules = await installedModules();
  return (
    <article>
      <h1>Инструкция</h1>
      <p className="lede">
        Здесь написано, как пользоваться системой: кто что видит, что нажимать и в каком порядке. Без
        технических слов. Найдите свою роль и начните с неё.
      </p>

      <h2>Что делает система</h2>
      <p>
        Она ведёт машину от звонка до выдачи и помнит всё, что с ней было. Клиент записывается — запись
        появляется в календаре. Машина приехала — из записи открывается <strong>заказ</strong>. По
        заказу видно, какие работы делают, кто их делает, сколько это стоит и оплачено ли.
      </p>
      <p>
        Заказ — это главное, что есть в системе. Всё остальное к нему пристроено: календарь приводит к
        нему машину, акт приёмки фиксирует, о чём договорились с клиентом, оплаты закрывают долг, а
        зарплата мастера считается из работ в заказах, которые он сделал.
      </p>

      <div className="example">
        <span className="t">Один день одной машины</span>
        <p>
          Клиент записался на полировку. Утром администратор увидел его в календаре,
          нажал <span className="uiref">Прибыл</span>, затем <span className="uiref">Создать заказ</span>.
          Перед работой мастер составил акт приёмки: сфотографировал царапину на двери, дал клиенту
          подписать. Полировка заняла день; мастер перевёл заказ в{' '}
          <span className="uiref">Готов</span>. Клиент приехал, оплатил картой, машину выдали — материалы
          списались со склада сами, а мастеру начислилась его доля.
        </p>
        <p>
          Ровно этот путь разобран по шагам в разделе <Link href="/help/order">«Заказ»</Link>.
        </p>
      </div>

      <h2>Три роли</h2>
      <p>
        Роль выдаёт владелец, когда заводит сотрудника. От неё зависит не только то, что человек может
        делать, но и то, что он <strong>видит</strong>: мастеру, например, не показывают ни выручку, ни
        долю коллеги по той же работе.
      </p>

      <div className="helpgrid">
        <section className="card cardlink">
          <div className="card-h">
            <h2>
              <Link href="/help/master" className="stretch">
                Мастер
              </Link>
            </h2>
          </div>
          <div className="card-b">
            <p>
              Видит только свои заказы. Отмечает, что взял машину в работу и что закончил, составляет акт
              приёмки, фотографирует, выдаёт машину.
            </p>
            <p className="faint">Денег и чужих заказов не видит.</p>
          </div>
        </section>

        <section className="card cardlink">
          <div className="card-h">
            <h2>
              <Link href="/help/admin" className="stretch">
                Администратор
              </Link>
            </h2>
          </div>
          <div className="card-b">
            <p>
              Ведёт календарь и клиентов: подтверждает заявки, заводит заказы, назначает мастеров,
              принимает оплату, даёт скидки.
            </p>
            <p className="faint">Не видит отчётов и себестоимости.</p>
          </div>
        </section>

        <section className="card cardlink">
          <div className="card-h">
            <h2>
              <Link href="/help/owner" className="stretch">
                Владелец
              </Link>
            </h2>
          </div>
          <div className="card-b">
            <p>
              Всё то же, что администратор, плюс дашборд: выручка, маржа, средний чек, загрузка постов,
              должники, зарплата мастеров.
            </p>
            <p className="faint">Видит закупочные цены и настраивает студию.</p>
          </div>
        </section>
      </div>

      <h2>Как войти</h2>
      <ol className="steps">
        <li>
          <b>Откройте адрес студии в браузере</b>
          <p>Работает и на компьютере, и с телефона. Ставить ничего не нужно.</p>
        </li>
        <li>
          <b>Введите телефон и пароль</b>
          <p>
            Их выдаёт владелец. Телефон — тот, на который вас завели: <span className="uiref">+7…</span>.
            Если пароль не подходит, система пишет «Неверный телефон или пароль» — проверьте раскладку и
            попросите владельца сбросить пароль.
          </p>
        </li>
        <li>
          <b>Вы попадаете в «Заказы»</b>
          <p>
            Сверху — переходы между разделами: <span className="uiref">Заказы</span>,{' '}
            <span className="uiref">Календарь</span>, а у владельца ещё и{' '}
            <span className="uiref">Дашборд</span>. Справа — <span className="uiref">Выход</span>.
          </p>
        </li>
      </ol>
      <p>
        Уволенный сотрудник войти не может — владелец просто отключает его, и пароль перестаёт работать.
        История его работ при этом никуда не девается.
      </p>

      <h2>Что читать дальше</h2>
      <div className="helpgrid">
        <section className="card cardlink">
          <div className="card-h">
            <h2>
              <Link href="/help/order" className="stretch">
                Заказ
              </Link>
            </h2>
          </div>
          <div className="card-b">
            <p>Главный рабочий процесс: от приёмки машины до выдачи, по шагам, на живом примере.</p>
          </div>
        </section>
        <section className="card cardlink">
          <div className="card-h">
            <h2>
              <Link href="/help/calendar" className="stretch">
                Записи
              </Link>
            </h2>
          </div>
          <div className="card-b">
            <p>Календарь, заявки на запись, переносы, неявки.</p>
          </div>
        </section>
        <section className="card cardlink">
          <div className="card-h">
            <h2>
              <Link href="/help/act" className="stretch">
                Акт приёмки
              </Link>
            </h2>
          </div>
          <div className="card-b">
            <p>Документ, который защищает студию в споре «эту царапину сделали вы».</p>
          </div>
        </section>
        <section className="card cardlink">
          <div className="card-h">
            <h2>
              <Link href="/help/money" className="stretch">
                Деньги
              </Link>
            </h2>
          </div>
          <div className="card-b">
            <p>Цены, скидки, оплаты, долги, счета юрлицам, реквизиты студии и зарплата мастеров.</p>
          </div>
        </section>
        <section className="card cardlink">
          <div className="card-h">
            <h2>
              <Link href="/help/print" className="stretch">
                Печать
              </Link>
            </h2>
          </div>
          <div className="card-b">
            <p>Товарный чек и акт клиенту, акт приёмки на бумаге, счёт юрлицу. Что где нажать.</p>
          </div>
        </section>
        {modules.bundles && <section className="card cardlink">
          <div className="card-h">
            <h2>
              <Link href="/help/complexes" className="stretch">
                Комплексы
              </Link>
            </h2>
          </div>
          <div className="card-b">
            <p>Несколько услуг одной позицией — вместо мойки со скидкой 100% вручную.</p>
          </div>
        </section>}
        {modules.smartgate && <section className="card cardlink">
          <div className="card-h">
            <h2>
              <Link href="/help/passes" className="stretch">
                Пропуска
              </Link>
            </h2>
          </div>
          <div className="card-b">
            <p>Гостевой пропуск клиенту на территорию прямо из брони в календаре.</p>
          </div>
        </section>}
        {modules.telegram && <section className="card cardlink">
          <div className="card-h">
            <h2>
              <Link href="/help/telegram" className="stretch">
                Телеграм
              </Link>
            </h2>
          </div>
          <div className="card-b">
            <p>Как клиент записывается через бота и как владелец получает уведомления.</p>
          </div>
        </section>}
        <section className="card cardlink">
          <div className="card-h">
            <h2>
              <Link href="/help/problems" className="stretch">
                Если что-то пошло не так
              </Link>
            </h2>
          </div>
          <div className="card-b">
            <p>Что означают запреты системы, почему они есть и что делать. И чего система пока не умеет.</p>
          </div>
        </section>
      </div>
    </article>
  );
}
