import { BadRequestException, ConflictException, Inject, Injectable, Optional } from '@nestjs/common';
import { BookingStatus, Prisma, VehicleClass } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ACTIVE_MASTER } from '../users/active-master';
import { intakeAdmin } from '../payroll/admin-intake';
import { lockSettlement } from '../payroll/settlement-lock';
import { assertSingleRef } from '../common/single-ref';
import { findReplay, pruneExpired, recordOutcome, requestHash } from '../common/idempotency';
import { BranchesService } from '../branches/branches.service';
import { StudioNotifications } from '../common/studio-notifications';
import { clientsOnPhone, linkedClient, lockOnlinePhone } from './booking-contact';
import { OBJECT_STORAGE, ObjectStorage } from '../storage/storage.interface';
import { BookingOpenPriceDto, CreateBookingDto } from './dto/create-booking.dto';
import { UpdateBookingDto } from './dto/update-booking.dto';
import { PublicRequestDto } from './dto/public-request.dto';
import { OnlineBookingDto } from './dto/online-booking.dto';
import { catalogEntry, ONLINE_CLASSES, ONLINE_MAX_FUTURE_PER_PHONE, SHOWCASE_HORIZON_DAYS, partLabel, partWindow, splitCarName } from './online-booking';
import { ClientRefDto, VehicleRefDto } from '../orders/dto/create-walk-in.dto';
import { OrdersService } from '../orders/orders.service';
import { ACTIVE_PAYMENT } from '../orders/active-payment';
import { CLIENT_DETAILS_SELECT } from '../clients/client-details-select';
import { bookingTileValue, visitDay } from '../orders/visit';
import { normalizePlate } from '../vehicles/plate';
import {
  assertTransitionAllowed,
  kindPoolLockKey,
  masterLockKey,
  postLockKey,
  rangesOverlap,
  SLOT_HOLDING_STATUSES,
} from './booking-rules';
import { CLOSE_MIN, freeStarts, peakOverlapAt, type BusyInterval } from './availability';
import { DEFAULT_HOURS, isWorkDay, type StudioHours } from './studio-hours';
import { onlineFreeStarts, pickMaster, type OnlineMaster } from './online-masters';
import { DEFAULT_TZ, hhmm } from '../common/studio-time';
import { zonedDateString, zonedTimeToUtc } from '../reports/zoned-year';
import {
  estimateBooking,
  paidByMethod,
  paidStateOf,
  payMethodOf,
  type BookingEstimate,
  type EstimateService,
} from '../orders/order-math';
import { badRequestWithCode, conflictWithCode, notFoundWithCode } from '../common/coded-exception';
import { BOOKING_CODES } from './booking-error-codes';
import { calendarModuleFields } from '../installed-modules';

/** Reads run either on the pooled client or inside a booking's write transaction. */
type Db = PrismaService | Prisma.TransactionClient;

/** Minutes from midnight → «21:00». */
const hhmmOfMin = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

const DETAIL_INCLUDE = {
  client: { select: CLIENT_DETAILS_SELECT },
  vehicle: true,
  post: true,
  master: { select: { id: true, name: true } },
  // The order this booking was turned into, if any. Lets the calendar offer «Open order» instead of
  // «Create order» for an ARRIVED booking that already has one (createFromBooking would 400).
  order: { select: { id: true } },
  // Typed amounts for this booking's open-price services (see BookingServicePrice). A service in
  // serviceIds with NO row here is «цена по осмотру» — the web receipt (Task 8) tells the two apart
  // by absence, not by a sentinel value.
  openPrices: { select: { serviceId: true, price: true } },
} satisfies Prisma.BookingInclude;

/** Запись в том виде, в каком её отдают наружу все методы этого сервиса. */
type BookingDetail = Awaited<ReturnType<BookingsService['getOwned']>>;

/**
 * То же, что `DETAIL_INCLUDE`, но у заказа дочитано то, из чего считается состояние оплаты.
 *
 * ОТДЕЛЬНЫЙ, А НЕ РАСШИРЕНИЕ `DETAIL_INCLUDE`: тот читают ещё шесть мест — создание записи, правка,
 * смена статуса, подтверждение заявки. Позиции и платежи каждого заказа поехали бы в ответ на каждое
 * из них: данные, которых там не просил никто. Наружу и отсюда уходит не сумма, а одно слово.
 */
const CALENDAR_INCLUDE = {
  ...DETAIL_INCLUDE,
  order: {
    select: {
      id: true,
      discountAmount: true,
      bonusRedeemed: true,
      items: { select: { price: true, qty: true, bookingId: true } },
      bookings: { select: { id: true, startsAt: true, createdAt: true } },
      payments: { where: ACTIVE_PAYMENT, select: { amount: true, method: true } },
    },
  },
} satisfies Prisma.BookingInclude;

/**
 * Оценка → то, что уезжает на плитку. `value: null` значит «оценить было нечем», и это НЕ ноль: ноль
 * на экране читался бы как «работа бесплатная». Сколько строк осталось без цены и почему — рядом,
 * потому что решает, как об этом сказать, экран, а не сервер.
 */
/**
 * Календарь МАСТЕРА: всё то же, что видит админ, КРОМЕ названных от руки сумм.
 *
 * `openPrices` — деньги на самой броне (`BookingServicePrice`), и до этого они ехали мастеру вместе с
 * остальными полями записи: `amount: null` закрывает расчёт, но не поле рядом. Деньги в этом продукте
 * закрыты от мастера ВЕЗДЕ, и «везде» проверяется не намерением, а тем, что в выборке.
 */
const MASTER_CALENDAR_INCLUDE = {
  ...DETAIL_INCLUDE,
  openPrices: false,
} satisfies Prisma.BookingInclude;

/** Услуги брони словами, в порядке выбора. Пропавшая из справочника молча выпадает, а не рвёт день. */
function tileServices(
  serviceIds: string[],
  byService: Map<string, { id: string; name: string }>,
): Array<{ id: string; name: string }> {
  return serviceIds
    .map((id) => byService.get(id))
    .filter((s): s is { id: string; name: string } => Boolean(s))
    .map((s) => ({ id: s.id, name: s.name }));
}

/**
 * Сумма на плитке записи. ОДНО место на календарь и итог дня (`daySummary`), иначе сумма дня однажды
 * разойдётся с плитками, из которых складывается.
 */
function tileAmount(
  order: {
    items: Array<{ price: Prisma.Decimal; qty: number; bookingId: string | null }>;
    discountAmount: Prisma.Decimal;
    bookings: Array<{ id: string; startsAt: Date | null; createdAt: Date }>;
  } | null,
  booking: {
    id: string;
    serviceIds: string[];
    vehicle: { vehicleClass: VehicleClass } | null;
    openPrices: Array<{ serviceId: string; price: Prisma.Decimal }>;
  },
  byService: Map<string, EstimateService>,
) {
  if (order) {
    return {
      // Настоящие деньги: доля записи в итоге заказа СО СКИДКОЙ (`bookingTileValue`); у визита из
      // нескольких записей сумма плиток = итог заказа, тот же, по которому считается долг клиента.
      value: bookingTileValue(order, booking.id).toString() as string | null,
      basis: 'order' as 'order' | 'estimate',
      unpricedOpen: 0,
      unpricedFixed: 0,
    };
  }
  return tileEstimate(
    estimateBooking(booking.serviceIds, byService, booking.vehicle?.vehicleClass ?? null, booking.openPrices),
  );
}

function tileEstimate(estimate: BookingEstimate) {
  return {
    value: estimate.priced > 0 ? estimate.total.toString() : null,
    basis: 'estimate' as 'order' | 'estimate',
    unpricedOpen: estimate.unpricedOpen,
    unpricedFixed: estimate.unpricedFixed,
  };
}

/** Запись всё ещё в том визите (клиент + машина + московский день), ради которого её выбрали. */
function inVisit(
  b: { clientId: string | null; vehicleId: string | null; startsAt: Date | null },
  v: { clientId: string; vehicleId: string; start: Date; end: Date },
): boolean {
  return b.clientId === v.clientId && b.vehicleId === v.vehicleId && !!b.startsAt && b.startsAt >= v.start && b.startsAt < v.end;
}

/** At least one active master has the service's skill. */
const HAS_SKILLED_MASTER: Prisma.ServiceWhereInput = { masterSkills: { some: { user: ACTIVE_MASTER } } };

/**
 * Which services /zapis may show: on for online, and an INSTANT one only while some active master has its skill —
 * otherwise nobody could be assigned and the page would show an empty calendar (spec 2026-11-25-zapis-masters).
 * REQUEST needs no master: the admin finds one when confirming.
 */
const ONLINE_VISIBLE: Prisma.ServiceWhereInput = {
  OR: [
    { onlineBooking: 'REQUEST' },
    { onlineBooking: 'INSTANT', ...HAS_SKILLED_MASTER },
  ],
};

@Injectable()
export class BookingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly branches: BranchesService,
    @Optional() @Inject(StudioNotifications) private readonly notifications: StudioNotifications | undefined,
    private readonly orders: OrdersService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
  ) {}

  /**
   * A booking lives in whichever branch its post stands in — the post is the physical anchor.
   * A caller-supplied branchId is accepted only if it agrees with the post (invariant 2); it is a
   * cross-check, not an input, so a UI bug cannot file a booking into the wrong branch's calendar.
   */
  private async resolveBranchFromPost(
    orgId: string,
    postId: string,
    claimed?: string | null,
    db: Db = this.prisma,
  ): Promise<string> {
    const post = await db.post.findFirst({ where: { id: postId, orgId }, select: { branchId: true } });
    if (!post) throw notFoundWithCode('Post not found', BOOKING_CODES.POST_NOT_FOUND);
    // A post predating the branch dimension has no branch: fall back to the default.
    const branchId = post.branchId ?? (await this.branches.ensureDefault(orgId, db)).id;
    if (claimed && claimed !== branchId) {
      throw conflictWithCode('branchId does not match the post branch', BOOKING_CODES.BRANCH_MISMATCH);
    }
    // Deactivating a branch must stop new bookings on its posts, not merely new posts. Checking the
    // post alone would leave the branch's calendar open for business after it was closed.
    await this.branches.assertUsable(orgId, branchId, db);
    return branchId;
  }

  /**
   * The booking's branch when it may have no post. With a post, the post is the anchor
   * (`resolveBranchFromPost`). Without one, there is nothing physical to inherit from, so fall back to
   * the claimed branch or the org default — the same rule a site/bot request follows before a post is
   * assigned.
   */
  private async resolveBranch(
    orgId: string,
    postId: string | null,
    claimed?: string | null,
    db: Db = this.prisma,
  ): Promise<string> {
    if (postId) return this.resolveBranchFromPost(orgId, postId, claimed, db);
    const branchId = claimed ?? (await this.branches.ensureDefault(orgId, db)).id;
    await this.branches.assertUsable(orgId, branchId, db);
    return branchId;
  }

  async createByAdmin(orgId: string, dto: CreateBookingDto) {
    const startsAt = new Date(dto.startsAt);
    const endsAt = await this.resolveEnd(orgId, startsAt, dto.serviceIds, dto.endsAt);
    // Только НАЗВАННЫЙ человеком конец. Длительность, посчитанная из услуг, может выйти за 22:00 и
    // выходила всегда: сетка рисует такую бронь до линии закрытия, и запретить это значило бы менять
    // правила записи заодно с добавлением ручки. Отдельное решение — отдельная задача.
    if (dto.endsAt != null) await this.assertEndsWithinDay(orgId, startsAt, endsAt);
    // The branch is resolved up front and must be usable before we create anything: the post owns the
    // branch when present, otherwise the claimed/default branch does. Client/vehicle are resolved
    // inside the transaction below.
    const branchId = await this.resolveBranch(orgId, dto.postId ?? null, dto.branchId);

    const booking = await this.prisma.$transaction(async (tx) => {
      // Serialize everyone competing for this post/master before the conflict read. `assertNoConflict`
      // is only a SELECT, and at the default isolation level an empty time range is not locked — two
      // concurrent creates could both read "free" and both insert, double-booking the post. The
      // advisory xact lock (the same tool payout.service uses) makes the read authoritative; it is
      // released on commit/rollback. Post first, then master, so the order is consistent and can't
      // deadlock against another booking taking the same two keys.
      // The booking's type gates both the pool lock and the conflict check below, so derive it with the
      // lock (and re-check it under it) and reuse the single value for assertNoConflict and `kind`.
      const kind = await this.lockSlotForServices(tx, orgId, dto.postId ?? null, dto.masterId ?? null, dto.serviceIds);

      // Ownership + active checks run INSIDE the tx: a service or master archived between here and
      // the write would otherwise slip an inactive selection onto a committed booking.
      await this.assertServicesOwned(orgId, dto.serviceIds, tx);
      await this.assertServicesActive(orgId, dto.serviceIds, tx);
      await this.assertMasterActive(orgId, dto.masterId ?? null, tx);
      await this.assertPostActive(orgId, dto.postId ?? null, tx);

      const clientId = await this.resolveClient(tx, orgId, dto.client);
      const vehicleId = await this.resolveVehicle(tx, orgId, clientId, dto.vehicle);
      await this.assertNoConflict(orgId, dto.postId ?? null, dto.masterId ?? null, kind, startsAt, endsAt, null, tx);

      const created = await tx.booking.create({
        data: {
          orgId,
          branchId,
          clientId,
          vehicleId,
          postId: dto.postId ?? null,
          masterId: dto.masterId ?? null,
          startsAt,
          endsAt,
          // Явный конец — ручной, на КАЖДОЙ двери, а не только в `update()`. Иначе длительность,
          // названную при создании, стёрла бы первая же правка состава услуг.
          //
          // Сравнение с `null`, а не с `undefined`: клиент, сериализующий пропущенное поле как `null`,
          // проходит `@IsOptional()`, а `resolveEnd` считает такой конец отсутствующим и берёт сумму
          // услуг. Пометить это ручным значило бы заморозить длительность, которую никто не называл.
          endsAtManual: dto.endsAt != null,
          serviceIds: dto.serviceIds,
          kind,
          status: 'CONFIRMED',
          source: 'ADMIN',
        },
        include: DETAIL_INCLUDE,
      });
      // Typed open-price amounts, if any — a brand-new row, so this is create-only (nothing to replace).
      await this.persistOpenPrices(tx, orgId, created.id, dto.serviceIds, dto.openPrices);
      created.openPrices = await tx.bookingServicePrice.findMany({
        where: { bookingId: created.id },
        select: { serviceId: true, price: true },
      });
      return created;
    });
    void this.notifications?.notifyBookingConfirmed(booking.id); // the client hears it's confirmed, if linked
    return booking;
  }

  /**
   * Confirm an incoming site request: give it a real client, car, post (optional), master, time and
   * services in one transaction, flipping REQUEST → CONFIRMED. It is `createByAdmin` applied to an existing row —
   * same atomic client/vehicle resolution, same slot lock and conflict re-check — but it UPDATEs the
   * request booking (keeping its `requestNote` and `SITE` source for history) rather than making a new
   * one. The row is locked first so two admins can't both confirm the same request.
   */
  async confirmRequest(orgId: string, id: string, dto: CreateBookingDto) {
    const startsAt = new Date(dto.startsAt);
    const endsAt = await this.resolveEnd(orgId, startsAt, dto.serviceIds, dto.endsAt);
    // Только НАЗВАННЫЙ человеком конец. Длительность, посчитанная из услуг, может выйти за 22:00 и
    // выходила всегда: сетка рисует такую бронь до линии закрытия, и запретить это значило бы менять
    // правила записи заодно с добавлением ручки. Отдельное решение — отдельная задача.
    if (dto.endsAt != null) await this.assertEndsWithinDay(orgId, startsAt, endsAt);
    const branchId = await this.resolveBranch(orgId, dto.postId ?? null, dto.branchId);

    const confirmed = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT id FROM bookings WHERE id = ${id} AND org_id = ${orgId} FOR UPDATE`;
      const booking = await this.getOwned(orgId, id, tx);
      // Only a still-open request can be confirmed this way — not one already scheduled or cancelled.
      if (booking.status !== 'REQUEST') {
        throw badRequestWithCode('Only an incoming request can be confirmed', BOOKING_CODES.REQUEST_NOT_CONFIRMABLE);
      }
      if (booking.order) await tx.$executeRaw`SELECT id FROM orders WHERE id = ${booking.order.id} FOR SHARE`;

      // Derive the type with the lock (re-checked under it) and reuse it for assertNoConflict and `kind`.
      const kind = await this.lockSlotForServices(tx, orgId, dto.postId ?? null, dto.masterId ?? null, dto.serviceIds);
      await this.assertServicesOwned(orgId, dto.serviceIds, tx);
      await this.assertServicesActive(orgId, dto.serviceIds, tx);
      await this.assertMasterActive(orgId, dto.masterId ?? null, tx);
      await this.assertPostActive(orgId, dto.postId ?? null, tx);

      const clientId = await this.resolveClient(tx, orgId, dto.client);
      const vehicleId = await this.resolveVehicle(tx, orgId, clientId, dto.vehicle);
      await this.assertNoConflict(orgId, dto.postId ?? null, dto.masterId ?? null, kind, startsAt, endsAt, id, tx);

      const updated = await tx.booking.update({
        where: { id },
        data: {
          branchId,
          clientId,
          vehicleId,
          postId: dto.postId ?? null,
          masterId: dto.masterId ?? null,
          startsAt,
          endsAt,
          endsAtManual: dto.endsAt != null, // та же дверь, то же правило — см. `createByAdmin`
          serviceIds: dto.serviceIds,
          kind,
          status: 'CONFIRMED',
        },
        include: DETAIL_INCLUDE,
      });
      // Confirming a request is filling it in, same as a fresh create — replace whatever open-price
      // rows a REQUEST could not have had with what the admin typed while confirming.
      await this.persistOpenPrices(tx, orgId, updated.id, dto.serviceIds, dto.openPrices);
      updated.openPrices = await tx.bookingServicePrice.findMany({
        where: { bookingId: updated.id },
        select: { serviceId: true, price: true },
      });
      if (booking.order) await lockSettlement(tx, orgId, [], 'edit');
      return updated;
    });
    void this.notifications?.notifyBookingConfirmed(confirmed.id); // the client hears it's confirmed, if linked
    return confirmed;
  }

  /** An existing client (verified in-org) or a fresh one. A colliding phone is a clear conflict, not a silent adopt. */
  private async resolveClient(tx: Prisma.TransactionClient, orgId: string, ref: ClientRefDto): Promise<string> {
    assertSingleRef(ref, 'клиент');
    if (ref.id) {
      const existing = await tx.client.findFirst({ where: { id: ref.id, orgId }, select: { id: true } });
      if (!existing) throw notFoundWithCode('Client not found', BOOKING_CODES.CLIENT_NOT_FOUND);
      return existing.id;
    }
    if (!ref.create) throw badRequestWithCode('Client must be an existing id or new client fields', BOOKING_CODES.CLIENT_REF_INVALID);
    // Normalise like ClientsService: a blank/whitespace phone is NULL, not a value that would collide
    // on the (orgId, phone) unique with the next phone-less booking.
    const phone = ref.create.phone?.trim() || null;
    try {
      const created = await tx.client.create({
        data: { orgId, name: ref.create.name, phone, type: ref.create.type ?? 'INDIVIDUAL' },
        select: { id: true },
      });
      return created.id;
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw conflictWithCode(
          'A client with this phone already exists; pick them instead of creating a new one',
          BOOKING_CODES.CLIENT_PHONE_DUPLICATE,
        );
      }
      throw e;
    }
  }

  /**
   * An existing car (verified in-org and belonging to the booked client) or a fresh one attached to
   * that client. The belongs-to check stops scheduling client A's car under client B — the same
   * invariant assertRefsOwned enforces for the reschedule path.
   *
   * NO ref at all is a legitimate answer, not a missing field: the client rang up and did not name a
   * car. It comes back as `null` and the booking is stored without one.
   */
  private async resolveVehicle(
    tx: Prisma.TransactionClient,
    orgId: string,
    clientId: string,
    ref: VehicleRefDto | undefined,
  ): Promise<string | null> {
    if (!ref) return null;
    assertSingleRef(ref, 'машина');
    if (ref.id) {
      const existing = await tx.vehicle.findFirst({ where: { id: ref.id, orgId }, select: { id: true, clientId: true } });
      if (!existing) throw notFoundWithCode('Vehicle not found', BOOKING_CODES.VEHICLE_NOT_FOUND);
      if (existing.clientId !== clientId) throw badRequestWithCode('Vehicle does not belong to this client', BOOKING_CODES.VEHICLE_WRONG_CLIENT);
      return existing.id;
    }
    if (!ref.create) throw badRequestWithCode('Vehicle must be an existing id or new vehicle fields', BOOKING_CODES.VEHICLE_REF_INVALID);
    const plate = ref.create.plate?.trim() || null;
    const created = await tx.vehicle.create({
      data: {
        orgId,
        clientId,
        make: ref.create.make,
        // Пустая строка — это «не назвали», а не модель с пустым именем: в базу идёт null.
        model: ref.create.model?.trim() || null,
        plate,
        // Derive like VehiclesService, or plate search (homoglyph-normalised) can't find this car.
        plateNormalized: normalizePlate(plate),
        vehicleClass: ref.create.vehicleClass ?? 'PASSENGER',
      },
      select: { id: true },
    });
    return created.id;
  }

  /** Sum service durations (validating org ownership) unless an explicit end is given. */
  async resolveEnd(orgId: string, startsAt: Date, serviceIds: string[], explicitEnd?: string, db: Db = this.prisma): Promise<Date> {
    if (explicitEnd) {
      const end = new Date(explicitEnd);
      if (end <= startsAt) throw badRequestWithCode('endsAt must be after startsAt', BOOKING_CODES.END_BEFORE_START);
      return end;
    }
    if (serviceIds.length === 0) {
      throw badRequestWithCode('Provide serviceIds or an explicit endsAt', BOOKING_CODES.NEEDS_SERVICES_OR_END);
    }
    const services = await db.service.findMany({
      where: { orgId, id: { in: serviceIds } },
      select: { durationMin: true },
    });
    if (services.length !== serviceIds.length) throw notFoundWithCode('Service not found', BOOKING_CODES.SERVICE_NOT_FOUND);
    const totalMin = services.reduce((sum, s) => sum + s.durationMin, 0);
    return new Date(startsAt.getTime() + totalMin * 60_000);
  }

  /** Тип брони: WASH, только если ВСЕ услуги WASH; иначе DETAILING. Пустой набор ⇒ DETAILING. */
  private async bookingKindOf(
    orgId: string,
    serviceIds: string[],
    db: Db = this.prisma,
  ): Promise<'WASH' | 'DETAILING'> {
    const distinctIds = [...new Set(serviceIds)];
    if (distinctIds.length === 0) return 'DETAILING';
    const services = await db.service.findMany({
      where: { orgId, id: { in: distinctIds } },
      select: { postKind: true },
    });
    // Strict: WASH only if EVERY distinct id resolves to a service AND all are WASH. An unresolvable id
    // means "all services are WASH" is unknowable, so it falls to the safe DETAILING (won't eat a wash
    // post). Write paths validate ownership first, so this only bites malformed/stale input — but the
    // backfill migration applies the same rule to historical rows, so helper and migration stay in step.
    return services.length === distinctIds.length && services.every((s) => s.postKind === 'WASH')
      ? 'WASH'
      : 'DETAILING';
  }

  /**
   * Client, (optional) vehicle, (optional) post and (optional) master must all belong to the org.
   *
   * The vehicle is optional because a booking may not have one yet — but when it IS there, it is
   * checked exactly as before, including whose car it is.
   */
  async assertRefsOwned(
    orgId: string,
    dto: { clientId: string; vehicleId?: string | null; postId?: string | null; masterId?: string | null },
    db: Db = this.prisma,
  ) {
    const [client, vehicle, post] = await Promise.all([
      db.client.findFirst({ where: { id: dto.clientId, orgId } }),
      dto.vehicleId ? db.vehicle.findFirst({ where: { id: dto.vehicleId, orgId } }) : Promise.resolve(null),
      dto.postId ? db.post.findFirst({ where: { id: dto.postId, orgId } }) : Promise.resolve(null),
    ]);
    if (!client || (dto.vehicleId && !vehicle) || (dto.postId && !post)) {
      throw notFoundWithCode('Client, vehicle or post not found', BOOKING_CODES.REFS_NOT_FOUND);
    }
    // The vehicle must belong to the booked client (no scheduling client A's car under client B).
    if (vehicle && vehicle.clientId !== dto.clientId) {
      throw badRequestWithCode('Vehicle does not belong to this client', BOOKING_CODES.VEHICLE_WRONG_CLIENT);
    }
    // Existence/role only — active enforcement for a newly chosen master lives in the fresh-selection
    // callers, so rescheduling an existing booking whose master was later deactivated still works.
    if (dto.masterId) {
      const master = await db.user.findFirst({ where: { id: dto.masterId, orgId, role: 'MASTER' } });
      if (!master) throw notFoundWithCode('Master not found', BOOKING_CODES.MASTER_NOT_FOUND);
    }
  }

  /** Enforce a freshly selected service set is active (new selections only, never re-validation). */
  private async assertServicesActive(orgId: string, serviceIds: string[], db: Db = this.prisma): Promise<void> {
    const ids = [...new Set(serviceIds)];
    if (ids.length === 0) return;
    const n = await db.service.count({ where: { orgId, id: { in: ids }, active: true } });
    if (n !== ids.length) throw notFoundWithCode('Service not found or archived', BOOKING_CODES.SERVICE_NOT_ACTIVE);
  }

  /**
   * A booking may only be pinned to a LIVE post. Called under the slot lock (post lock first), the same
   * lock `PostsService.update` takes to deactivate: either the deactivation committed and this read sees
   * it, or it has not started and will count this booking and refuse. Checked outside the lock, a
   * booking waiting for it would land on a post that was switched off while it waited (Codex P2, #148).
   */
  private async assertPostActive(orgId: string, postId: string | null, db: Db = this.prisma): Promise<void> {
    if (!postId) return;
    const post = await db.post.findFirst({ where: { id: postId, orgId }, select: { active: true } });
    if (post && !post.active) throw badRequestWithCode('Post is inactive', BOOKING_CODES.POST_INACTIVE);
  }

  /** Enforce a freshly selected master is an active MASTER (new selections only). */
  private async assertMasterActive(orgId: string, masterId: string | null | undefined, db: Db = this.prisma): Promise<void> {
    if (!masterId) return;
    const master = await db.user.findFirst({ where: { id: masterId, orgId, role: 'MASTER', active: true } });
    if (!master) throw notFoundWithCode('Master not found', BOOKING_CODES.MASTER_NOT_FOUND);
  }

  /** Every serviceId must belong to the org. Guards the explicit-endsAt path where resolveEnd skips the lookup. */
  private async assertServicesOwned(orgId: string, serviceIds: string[], db: Db = this.prisma) {
    if (serviceIds.length === 0) return;
    const distinct = new Set(serviceIds);
    const count = await db.service.count({ where: { orgId, id: { in: [...distinct] } } });
    if (count !== distinct.size) throw notFoundWithCode('Service not found', BOOKING_CODES.SERVICE_NOT_FOUND);
  }

  /**
   * Replace this booking's BookingServicePrice rows with `openPrices` (validated against the resolved
   * `serviceIds`). Mirrors OrdersService.priceItems' fixed/open split: an entry for a service that is
   * NOT open-price is rejected (the price list can't be bypassed by typing an amount here instead), and
   * an entry for a service not actually on this booking is rejected too (a stale/mistargeted entry can't
   * attach to a service the booking doesn't have). Delete-then-recreate so create (nothing to delete)
   * and edit (replace) share one code path; a duplicate serviceId in the input keeps its last entry.
   */
  private async persistOpenPrices(
    tx: Prisma.TransactionClient,
    orgId: string,
    bookingId: string,
    serviceIds: string[],
    openPrices: BookingOpenPriceDto[] | undefined,
  ): Promise<void> {
    await tx.bookingServicePrice.deleteMany({ where: { bookingId } });
    if (!openPrices || openPrices.length === 0) return;

    const distinctServiceIds = new Set(serviceIds);
    // Last entry wins for a repeated serviceId, same tolerance bookingKindOf gives a repeated id.
    const byServiceId = new Map(openPrices.map((p) => [p.serviceId, p]));
    const services = await tx.service.findMany({
      where: { orgId, id: { in: [...byServiceId.keys()] } },
      select: { id: true, name: true, openPrice: true },
    });
    const serviceById = new Map(services.map((s) => [s.id, s]));

    for (const serviceId of byServiceId.keys()) {
      const service = serviceById.get(serviceId);
      if (!service) throw notFoundWithCode('Service not found', BOOKING_CODES.SERVICE_NOT_FOUND);
      if (!distinctServiceIds.has(serviceId)) {
        throw badRequestWithCode(`Услуга «${service.name}» не выбрана в этой брони`, BOOKING_CODES.OPEN_PRICE_SERVICE_NOT_SELECTED);
      }
      if (!service.openPrice) {
        throw badRequestWithCode(`Услуга «${service.name}»: цена берётся из прайса, вручную не задаётся`, BOOKING_CODES.PRICE_NOT_MANUAL);
      }
      const entry = byServiceId.get(serviceId)!;
      if (entry.price == null || entry.price <= 0) {
        throw badRequestWithCode(`Услуга «${service.name}»: укажите цену больше нуля (открытая цена)`, BOOKING_CODES.OPEN_PRICE_MUST_BE_POSITIVE);
      }
    }

    await tx.bookingServicePrice.createMany({
      data: [...byServiceId.values()].map((p) => ({
        bookingId,
        serviceId: p.serviceId,
        price: new Prisma.Decimal(p.price),
      })),
    });
  }

  /**
   * Take a per-post (and per-master) advisory lock for the rest of the transaction, so the conflict
   * read that follows is authoritative under concurrency. Keys are namespaced and scoped by org.
   * Post is always locked before master to keep a stable order (no deadlock between two bookings
   * contending for the same pair). A per-kind pool lock is taken last (again a stable order) so the
   * post-type capacity check that follows is authoritative even for a post-less (floating) booking.
   */
  private async lockSlot(
    tx: Prisma.TransactionClient,
    orgId: string,
    postId: string | null,
    masterId: string | null,
    kind: 'WASH' | 'DETAILING',
  ) {
    if (postId) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${postLockKey(orgId, postId)}))`;
    }
    if (masterId) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${masterLockKey(orgId, masterId)}))`;
    }
    // Pool lock for the post-type capacity check that follows: without a specific post, two concurrent
    // bookings could each read the pool as having room and both commit, exceeding it. Org-wide (not
    // per-branch) to stay symmetric with the org-wide availability check; per-branch capacity is a
    // future multi-branch concern.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${kindPoolLockKey(orgId, kind)}))`;
  }

  /**
   * Derive the booking's type from its services, lock the slot for it, and derive it AGAIN under the
   * lock. The first read has to happen before the lock (the type names which pool to lock), and that
   * read can be stale: `ServicesService.update` changes a service's `postKind` while holding BOTH pool
   * locks. Once we hold ours, such an edit has either committed — and the second read (a fresh
   * READ COMMITTED snapshot) sees it — or it has not started, and it will then wait for us and see
   * this booking in its own check. A mismatch means the service changed under us: refuse rather than
   * persist a booking counted in the wrong pool.
   */
  private async lockSlotForServices(
    tx: Prisma.TransactionClient,
    orgId: string,
    postId: string | null,
    masterId: string | null,
    serviceIds: string[],
  ): Promise<'WASH' | 'DETAILING'> {
    const kind = await this.bookingKindOf(orgId, serviceIds, tx);
    await this.lockSlot(tx, orgId, postId, masterId, kind);
    if ((await this.bookingKindOf(orgId, serviceIds, tx)) !== kind) {
      throw conflictWithCode('Тип поста у услуги только что изменили — сохраните запись ещё раз', BOOKING_CODES.KIND_CHANGED_CONCURRENTLY);
    }
    return kind;
  }

  /** Throws ConflictException if the candidate slot overlaps an existing slot-holding booking. */
  async assertNoConflict(
    orgId: string,
    postId: string | null,
    masterId: string | null,
    kind: 'WASH' | 'DETAILING',
    startsAt: Date,
    endsAt: Date,
    excludeBookingId: string | null,
    db: Db = this.prisma,
  ) {
    // The post a booking is pinned to must match the booking's type — a wash cannot sit on a detailing
    // post, nor the reverse. (400, not 409: it is a wrong-target request, not a busy slot.)
    if (postId) {
      const post = await db.post.findFirst({ where: { id: postId, orgId }, select: { kind: true } });
      if (!post) throw notFoundWithCode('Post not found', BOOKING_CODES.POST_NOT_FOUND);
      if (post.kind !== kind) {
        throw badRequestWithCode(
          kind === 'WASH'
            ? 'Мойку нельзя поставить на пост детейлинга'
            : 'Эту услугу нельзя поставить на пост мойки',
          BOOKING_CODES.POST_KIND_MISMATCH,
        );
      }
    }

    // Pool capacity: no more simultaneous slot-holding bookings of this type than active posts of this
    // type. Counts floating (post-less) bookings too — they consume the pool. Org-wide, matching
    // availability. The DB window is a coarse overlap filter; the authoritative check is the PEAK number
    // of same-type bookings simultaneously active inside [start,end) — the same peakOverlap rule
    // freeStarts uses, so the bot never offers a slot this then refuses. Peak, not a plain overlap
    // count: staggered back-to-back bookings each overlap the window but never each other, so counting
    // them would over-count and false-reject a genuinely free slot.
    const capacity = await db.post.count({ where: { orgId, active: true, kind } });
    const sameKind = await db.booking.findMany({
      where: {
        orgId,
        kind,
        status: { in: SLOT_HOLDING_STATUSES },
        id: excludeBookingId ? { not: excludeBookingId } : undefined,
        startsAt: { lt: endsAt },
        endsAt: { gt: startsAt },
      },
      select: {
        startsAt: true,
        endsAt: true,
        client: { select: { name: true } },
        master: { select: { name: true } },
      },
    });
    const timed = sameKind.filter(
      (b): b is (typeof sameKind)[number] & { startsAt: Date; endsAt: Date } => !!b.startsAt && !!b.endsAt,
    );
    const { peak, at } = peakOverlapAt(timed, startsAt, endsAt);
    if (peak >= capacity) {
      const base = kind === 'WASH' ? 'Нет свободного поста мойки на это время' : 'Нет свободного поста на это время';
      // NAME WHO HOLDS THE POSTS (Slava, 19.10). The calendar by masters shows no posts, so a free-looking
      // hour in one master's column was refused with no visible reason: both wash posts were taken in
      // OTHER columns. Only OWNER/ADMIN reach this check (every caller is behind their roles), and they
      // see the whole calendar anyway — the public request paths never call it, so no client names leak.
      if (!at || capacity === 0) throw conflictWithCode(base, BOOKING_CODES.NO_FREE_POST);
      const timeZone = await this.timezoneOf(orgId, db);
      const holders = timed
        .filter((b) => b.startsAt <= at && b.endsAt > at)
        .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
        .map((b) => {
          const who = [b.client?.name ?? 'заявка', b.master ? `мастер ${b.master.name}` : null].filter(Boolean).join(', ');
          return `${hhmm(b.startsAt, timeZone)}–${hhmm(b.endsAt, timeZone)} ${who}`;
        });
      throw conflictWithCode(
        `${base}: в ${hhmm(at, timeZone)} заняты все ${capacity} (${holders.join('; ')})`,
        BOOKING_CODES.NO_FREE_POST,
      );
    }

    // A booking holds a specific post/master slot only through its post and/or its master. With
    // neither, it is a floating hold that conflicts with no specific slot — the pool check above
    // already accounted for it, so there is nothing more to check here.
    const keys = [...(postId ? [{ postId }] : []), ...(masterId ? [{ masterId }] : [])];
    if (keys.length === 0) return;
    // Coarse DB filter (same post or same master, overlapping window, active), refined in JS by rangesOverlap.
    const candidates = await db.booking.findMany({
      where: {
        orgId,
        status: { in: SLOT_HOLDING_STATUSES },
        id: excludeBookingId ? { not: excludeBookingId } : undefined,
        startsAt: { lt: endsAt },
        endsAt: { gt: startsAt },
        OR: keys,
      },
      select: { id: true, startsAt: true, endsAt: true, postId: true, masterId: true },
    });
    const clash = candidates.find(
      (b) =>
        b.startsAt &&
        b.endsAt &&
        rangesOverlap(startsAt, endsAt, b.startsAt, b.endsAt) &&
        ((postId !== null && b.postId === postId) || (masterId !== null && b.masterId === masterId)),
    );
    if (clash) throw conflictWithCode('Slot conflicts with an existing booking', BOOKING_CODES.SLOT_CONFLICT);
  }

  async getOwned(orgId: string, id: string, db: Db = this.prisma) {
    const booking = await db.booking.findFirst({ where: { id, orgId }, include: DETAIL_INCLUDE });
    if (!booking) throw notFoundWithCode('Not Found', BOOKING_CODES.NOT_FOUND);
    return booking;
  }

  async changeStatus(
    orgId: string,
    id: string,
    next: BookingStatus,
    opts: {
      cascade?: boolean;
      expectVisit?: { clientId: string; vehicleId: string; start: Date; end: Date; intakeAdminId?: string | null };
      actorId?: string;
      responsibleAdminId?: string | null;
    } = {},
  ) {
    // Wrapped in a transaction so the CONFIRMED path can take the slot lock BEFORE its conflict read,
    // the same guard createByAdmin uses. Without it, two admins confirming bookings for the same slot
    // could both read "free" and double-book. Non-confirming transitions just load and update.
    let intakeAdminId: string | null = null;
    const updated = await this.prisma.$transaction(async (tx) => {
      // Lock the booking row before the read-validate-write, or two concurrent transitions can each
      // validate against a stale status and one overwrites the other — e.g. CANCELLED committed by
      // one, then ARRIVED written by the other over it. FOR UPDATE serializes them so the second sees
      // the first's status. (The slot advisory lock only guards the post/master, not this row.)
      await tx.$executeRaw`SELECT id FROM bookings WHERE id = ${id} AND org_id = ${orgId} FOR UPDATE`;
      const booking = await this.getOwned(orgId, id, tx);
      // Сосед визита (`arriveVisitSiblings`) выбран ДО этого лока: его могли перенести на другой день или
      // пересадить на другую машину. Сверяем визит по состоянию ПОСЛЕ захвата строки, а не по выборке —
      // иначе «Прибыл» достался бы чужому визиту (Codex P2). Не сошлось — молча не трогаем.
      if (opts.expectVisit && !inVisit(booking, opts.expectVisit)) return null;
      assertTransitionAllowed(booking.status, next);
      const statusChange = { status: next, cancelledFrom: next === 'CANCELLED' ? booking.status : null };
      let kind = booking.kind;
      if (next === 'CONFIRMED') {
        // Машины здесь НЕТ в списке требований, и это не послабление, а симметрия: админская запись
        // без машины рождается сразу CONFIRMED (`createByAdmin` пишет статус напрямую). Требуй машину
        // тут — и один и тот же факт был бы разрешён одной дверью и запрещён другой.
        if (!booking.startsAt || !booking.endsAt || !booking.clientId || !booking.postId) {
          throw badRequestWithCode('Assign client, post and time before confirming', BOOKING_CODES.CONFIRM_REQUIRES_ASSIGNMENT);
        }
        // The slot may have been taken between assignment and confirmation — re-check under the lock,
        // otherwise confirming would silently double-book the post/master.
        //
        // The type is re-derived from the services rather than trusted from the row: a REQUEST is not
        // slot-holding, so a service's `postKind` may legitimately have changed since it came in, and
        // the moment it starts holding a slot is the moment its pool has to be the right one.
        kind = await this.lockSlotForServices(tx, orgId, booking.postId, booking.masterId, booking.serviceIds);
        // From here the booking holds a slot, so its post has to be live — see `assertPostActive`.
        await this.assertPostActive(orgId, booking.postId, tx);
        await this.assertNoConflict(orgId, booking.postId, booking.masterId, kind, booking.startsAt, booking.endsAt, id, tx);
      }
      if ((next === 'CANCELLED' || next === 'NO_SHOW') && booking.order) {
        await tx.booking.update({ where: { id }, data: statusChange });
        await this.orders.releaseEndedBooking(tx, orgId, { id, orderId: booking.order.id, vehicleId: booking.vehicleId, startsAt: booking.startsAt }, opts.actorId ?? null);
        return tx.booking.findFirstOrThrow({ where: { id }, include: DETAIL_INCLUDE });
      }
      if (next === 'ARRIVED') {
        // All automatic siblings record one physical arrival, even if the roster changes after
        // the first booking commits. A captured null is as conclusive as a captured admin.
        const inherited = opts.expectVisit?.intakeAdminId;
        intakeAdminId = inherited === undefined ? await intakeAdmin(tx, orgId, opts.responsibleAdminId) : inherited;
        await tx.adminIntake.create({ data: { orgId, bookingId: id, adminId: intakeAdminId } });
      }
      // Linked booking statuses are part of the review version. Cancellation/no-show above
      // handles this inside releaseEndedBooking, after taking the visit and order locks.
      if (booking.order) await lockSettlement(tx, orgId, [], 'edit');
      return tx.booking.update({ where: { id }, data: { ...statusChange, ...(next === 'CONFIRMED' && { kind }) }, include: DETAIL_INCLUDE });
    });
    if (updated === null) return null;
    // A REQUEST confirmed via the status endpoint should tell the client too, like the atomic paths.
    if (next === 'CONFIRMED') void this.notifications?.notifyBookingConfirmed(id);
    if (next === 'ARRIVED') {
      const own = await this.openOrderOnArrival(orgId, id, updated, opts.actorId);
      if (opts.cascade === false) return own;
      await this.arriveVisitSiblings(orgId, updated, intakeAdminId, opts.actorId);
      // Re-read: the order may have reached this booking through a sibling (its own open was refused).
      return this.getOwned(orgId, id);
    }
    return updated;
  }

  async restoreCancelled(orgId: string, id: string) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT id FROM bookings WHERE id = ${id} AND org_id = ${orgId} FOR UPDATE`;
      const booking = await this.getOwned(orgId, id, tx);
      const previous = booking.cancelledFrom;
      if (booking.status !== 'CANCELLED' || (previous !== 'REQUEST' && previous !== 'CONFIRMED' && previous !== 'ARRIVED')) {
        throw conflictWithCode('Восстановить запись нельзя: она уже активна или прежний статус неизвестен.', BOOKING_CODES.RESTORE_UNAVAILABLE);
      }
      let kind = booking.kind;
      if (previous !== 'REQUEST') {
        const { startsAt, endsAt, serviceIds, masterId, postId, branchId } = booking;
        if (!startsAt || !endsAt) throw conflictWithCode('У записи не указано время.', BOOKING_CODES.RESTORE_UNAVAILABLE);
        kind = await this.lockSlotForServices(tx, orgId, postId, masterId, serviceIds);
        if (branchId) await this.branches.assertUsable(orgId, branchId, tx);
        await this.assertServicesOwned(orgId, serviceIds, tx);
        await this.assertServicesActive(orgId, serviceIds, tx);
        await this.assertMasterActive(orgId, masterId, tx);
        await this.assertPostActive(orgId, postId, tx);
        await this.assertNoConflict(orgId, postId, masterId, kind, startsAt, endsAt, id, tx);
      }
      // This reverses the calendar status only. Arrival, order intake and notifications already ran.
      if (booking.order) await lockSettlement(tx, orgId, [], 'edit');
      return tx.booking.update({ where: { id }, data: { status: previous, kind, cancelledFrom: null }, include: DETAIL_INCLUDE });
    });
  }


  private async arriveVisitSiblings(
    orgId: string,
    b: { id: string; clientId: string | null; vehicleId: string | null; startsAt: Date | null },
    intakeAdminId: string | null,
    actorId?: string,
  ) {
    if (!b.clientId || !b.vehicleId || !b.startsAt) return;
    const { start, end } = visitDay(b.startsAt);
    const siblings = await this.prisma.booking.findMany({
      where: {
        orgId, id: { not: b.id }, clientId: b.clientId, vehicleId: b.vehicleId, status: 'CONFIRMED',
        startsAt: { gte: start, lt: end },
      },
      orderBy: [{ startsAt: 'asc' }, { createdAt: 'asc' }],
      select: { id: true },
    });
    for (const s of siblings) {
      try {
        await this.changeStatus(orgId, s.id, 'ARRIVED', {
          cascade: false, actorId, expectVisit: { clientId: b.clientId, vehicleId: b.vehicleId, start, end, intakeAdminId },
        });
      } catch (e) {
        if (!(e instanceof BadRequestException)) throw e;
      }
    }
  }

  /**
   * ПРИЕХАЛ — ЗНАЧИТ ЗАКАЗ, ЕСЛИ ЕГО ЕСТЬ ИЗ ЧЕГО СОБРАТЬ.
   *
   * Просьба студии: «когда стоит отметка "прибыл", сразу создается заказ, чтобы система это видела».
   * Раньше заказ открывали отдельной кнопкой, и половина визитов оставалась без него — а значит без
   * позиций, без суммы и без долга, которому не из чего было взяться.
   *
   * ОТДЕЛЬНОЙ ТРАНЗАКЦИЕЙ, ПОСЛЕ коммита статуса, и это не мелочь: внутри одной отказ открытия
   * откатил бы и саму отметку. Машина уже в цеху — отказать в записи ФАКТА значит заставить экран
   * врать о том, что видят глазами.
   *
   * Глушим РОВНО `BadRequestException` — это язык, которым `createFromBooking` говорит «ещё рано»:
   * нет машины, у услуги не названа цена, заказ уже есть. Всё остальное (пропавшая база, битые
   * данные) — настоящая поломка, и прятать её за «ну, заказ не открылся» нельзя. Что именно не
   * сошлось, человеку скажет карточка записи: её кнопка «Открыть заказ» умеет называть причину.
   */
  private async openOrderOnArrival(orgId: string, id: string, arrived: BookingDetail, actorId?: string) {
    try {
      await this.orders.createFromBooking(orgId, id, undefined, actorId);
    } catch (e) {
      if (!(e instanceof BadRequestException)) throw e;
      return arrived;
    }
    // Перечитываем, чтобы ответ нёс уже открытый заказ: карточка рисуется из него и иначе показала бы
    // запись без заказа ровно до следующего обновления страницы.
    return this.getOwned(orgId, id);
  }

  /**
   * Заметка к визиту («диски не мыть — привезёт снятыми»). Отдельный метод, а не поле в `update()`,
   * потому что у него ДРУГИЕ права: `PATCH /bookings/:id` остаётся OWNER/ADMIN (он двигает слот и
   * переназначает пост), а заметку пишет и мастер — тот, кто стоит у машины и узнаёт про снятые
   * диски первым.
   *
   * Мастер, дотянувшийся до чужой записи, получает 404, а не 403: отказ, подтверждающий существование
   * чужой строки, — тоже утечка (та же логика, что в `OrdersService.getOne`).
   *
   * Ни лока, ни транзакции здесь нет намеренно: заметка — свободный текст, который никто не
   * пересчитывает, последняя запись побеждает. Слот, статус и ёмкость поста она не трогает.
   *
   * Но право мастера проверяется НЕ отдельным чтением, а условием самой записи (`updateMany` с
   * `masterId`): между «прочитал, что запись его» и «записал» админ успевает переназначить мастера,
   * и раздельная проверка пропустила бы правку в чужую уже запись. Условие в WHERE закрывает это
   * окно целиком — 0 обновлённых строк означает «не его», и ответ тот же 404.
   */
  async setComment(orgId: string, id: string, comment: string | null, viewer: { role: string; userId: string }) {
    if (viewer.role === 'MASTER') {
      const res = await this.prisma.booking.updateMany({ where: { id, orgId, masterId: viewer.userId }, data: { comment } });
      if (res.count === 0) throw notFoundWithCode('Not Found', BOOKING_CODES.NOT_FOUND);
      return { id, comment };
    }
    const booking = await this.prisma.booking.findFirst({ where: { id, orgId }, select: { id: true } });
    if (!booking) throw notFoundWithCode('Not Found', BOOKING_CODES.NOT_FOUND);
    return this.prisma.booking.update({ where: { id }, data: { comment }, select: { id: true, comment: true } });
  }

  /** Reschedule/reassign. Recomputes end from services when time or services change, and re-checks conflicts. */
  async update(orgId: string, id: string, dto: UpdateBookingDto) {
    // Same guard as create/confirm: lock the row (so a concurrent status change or reschedule can't
    // race the read-validate-write) and lock the target slot before the conflict re-check, so a
    // drag-and-drop reschedule can't double-book the destination under load.
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT id FROM bookings WHERE id = ${id} AND org_id = ${orgId} FOR UPDATE`;
      const booking = await this.getOwned(orgId, id, tx);
      // ПОРЯДОК ЗАХВАТА «запись → заказ → машина». Правка пишет `vehicleId` всегда, поэтому триггеры
      // берут машину (`bookings_vehicle_of_client`) и заказ (`bookings_vehicle_of_order`) FOR SHARE. Заказ —
      // здесь, ДО любой машины: акт приёмки и смена класса кузова держат заказ и ждут машину, и взятая
      // раньше заказа машина сцепила бы нас с ними во взаимную блокировку (Codex P2).
      // Смена мастера у записи с заказом пишет и в заказ (`followMasterIntoOrder`) — тогда заказ берётся
      // FOR NO KEY UPDATE, но на том же месте порядка: запись → заказ → машина.
      const reassigning = dto.masterId !== undefined && dto.masterId !== booking.masterId;
      if (booking.order) {
        if (reassigning) await tx.$executeRaw`SELECT id FROM orders WHERE id = ${booking.order.id} FOR NO KEY UPDATE`;
        else await tx.$executeRaw`SELECT id FROM orders WHERE id = ${booking.order.id} FOR SHARE`;
      }

      const clientId = dto.clientId ?? booking.clientId;
      // An omitted field KEEPS the booking's current value; only an explicit value changes it. Both
      // post and master can be cleared to null (a masters-view drag onto «Не назначено», or dropping a
      // post), so `??` is wrong for both: it cannot tell "omitted" from an explicit `null` (both are
      // nullish) and would silently keep the old value. Branch on `undefined` instead: omitted keeps,
      // explicit null clears. `resolveBranch`/`lockSlot`/`assertNoConflict` all tolerate a null post.
      const postId = dto.postId === undefined ? booking.postId : dto.postId;
      const masterId = dto.masterId === undefined ? booking.masterId : dto.masterId;
      const serviceIds = dto.serviceIds ?? booking.serviceIds;

      // A client must exist on the booking; a post no longer must (a masters-view booking can live
      // with none, and a master-only drag must not invent one), and neither must a CAR: a booking made
      // over the phone names the time, not the automobile. The car is demanded once, at the door of the
      // order (`OrdersService.createFromBooking`) — refusing to even MOVE such a booking would mean the
      // admin cannot reschedule the client who has not yet arrived.
      if (!clientId) {
        throw badRequestWithCode('clientId is required to schedule a booking', BOOKING_CODES.CLIENT_REQUIRED);
      }

      /**
       * Машина, названная позже. `vehicle` создаёт/находит её здесь же, под тем же локом и в той же
       * транзакции, что и создание записи, — а `vehicleId` остаётся для вызывающих, у которых id уже
       * на руках.
       *
       * Два поля сразу — отказ, а не молчаливый приоритет одного: экран, приславший оба, считает, что
       * назначил обе машины, и любой выбранный нами порядок был бы для него неожиданностью.
       */
      if (dto.vehicle && dto.vehicleId !== undefined) {
        throw badRequestWithCode('Передайте либо vehicleId, либо vehicle — не оба сразу', BOOKING_CODES.VEHICLE_REF_CONFLICT);
      }
      const vehicleId = dto.vehicle
        ? await this.resolveVehicle(tx, orgId, clientId, dto.vehicle)
        : dto.vehicleId ?? booking.vehicleId;

      /**
       * ЗАМЕНИТЬ машину можно только пока нет заказа.
       *
       * У заказа своя `vehicleId` и свой снимок класса (`Order.vehicleClass`), по которому посчитаны
       * все строки. Подменив машину здесь, мы получили бы календарь, показывающий один автомобиль, и
       * заказ с актами и печатью — на другой, без единого предупреждения. Это та же причина, по
       * которой класс кузова у записи с заказом меняется только в заказе, вместе с пересчётом.
       *
       * НАЗВАТЬ машину, которой не было, — не замена, и остаётся разрешённым: заказ без машины
       * открыть нельзя, поэтому у записи с заказом машина заведомо есть.
       */
      if (booking.order && vehicleId !== booking.vehicleId) {
        throw conflictWithCode('У записи уже открыт заказ — машина меняется в заказе, а не здесь', BOOKING_CODES.VEHICLE_LOCKED_BY_ORDER);
      }

      await this.assertRefsOwned(orgId, { clientId, vehicleId, postId, masterId }, tx);
      await this.assertServicesOwned(orgId, serviceIds, tx);
      // Only enforce active-status on what is being freshly (re)selected in this edit, not on
      // already-committed services/master that merely carry over.
      if (dto.serviceIds !== undefined) await this.assertServicesActive(orgId, dto.serviceIds, tx);
      if (dto.masterId !== undefined) await this.assertMasterActive(orgId, dto.masterId, tx);

      const startsAt = dto.startsAt ? new Date(dto.startsAt) : booking.startsAt;
      if (!startsAt) throw badRequestWithCode('startsAt is required', BOOKING_CODES.STARTS_AT_REQUIRED);
      /**
       * У конца записи ТРИ источника, и порядок между ними — это и есть правило:
       *
       * 1. Присланный `endsAt` — админ растянул карточку. Конец теперь его, флаг встаёт: человек,
       *    видевший машину, знает больше прайса.
       * 2. Ручная длительность при переносе — сдвигаем на ту же дельту. Пересчёт здесь означал бы,
       *    что «перетащил на час позже» молча вернуло растянутой записи прайсовую длину: тот же
       *    молчаливый откат, что и правка услуг, только другой дверью.
       * 3. Всё остальное — как было: пересчёт из услуг, когда поехали время или состав.
       *
       * `endsAtManual: false` (кнопка «посчитать по услугам») снимает флаг и попадает в третью ветку,
       * то есть возвращает расчёт тем же запросом.
       */
      if (dto.expectedStartsAt && booking.startsAt?.getTime() !== new Date(dto.expectedStartsAt).getTime()) {
        // Запись успели передвинуть, пока эту вкладку держали открытой. Применить присланный конец к
        // новому началу значило бы записать интервал, которого не выбирал никто: ни тот, кто тянул
        // (он видел другое начало), ни тот, кто переносил (он не трогал длительность).
        throw conflictWithCode('Запись успели перенести — обновите календарь и повторите', BOOKING_CODES.STALE_START);
      }
      // ПЕРЕПИСЫВАЕШЬ НАЗВАННОЕ ЧЕЛОВЕКОМ — НАЗОВИ, ЧТО ВИДЕЛ. Требование стоит именно на ручной
      // длительности, и это не полумера: прайсовый конец и так пересчитывается из услуг, затирать в нём
      // нечего. А растянутый кем-то конец без сверки исчез бы молча — от запроса, который просто не
      // прислал `expectedEndsAt`. Перенос и сброс флага конца не присылают, их это не касается.
      if (dto.endsAt != null && dto.expectedEndsAt == null && booking.endsAtManual) {
        throw badRequestWithCode(
          'Длительность этой записи задана вручную — обновите календарь и повторите',
          BOOKING_CODES.MANUAL_DURATION_NOT_ACKNOWLEDGED,
        );
      }
      if (dto.expectedEndsAt && booking.endsAt?.getTime() !== new Date(dto.expectedEndsAt).getTime()) {
        // Ту же запись успели растянуть из другой вкладки. Начало при этом не менялось, поэтому
        // проверка выше молчит — а применить свой конец значило бы стереть чужую длительность, ничего
        // об этом не сказав. Растягивание меняет КОНЕЦ, значит и сверять надо его.
        throw conflictWithCode('Длительность записи успели изменить — обновите календарь и повторите', BOOKING_CODES.STALE_END);
      }
      if (dto.endsAtManual === true && dto.endsAt == null) {
        // Флаг ставит сам факт присланного конца — руками его не «включают». Пропусти мы это, и
        // запись, посчитанную из услуг, можно было бы объявить ручной, минуя проверку окна: конец не
        // менялся, начало тоже, значит `assertEndsWithinDay` не позвали бы. Так замораживают время,
        // которого никто не называл.
        throw badRequestWithCode('Ручная длительность ставится присланным концом записи', BOOKING_CODES.MANUAL_FLAG_NEEDS_END);
      }
      if (dto.endsAt && dto.endsAtManual === false) {
        // Противоречие, а не мелочь: одно поле говорит «вот конец, я его поставил», второе — «считай
        // по услугам». Молчаливый приоритет одного из них был бы ещё одним правилом, которое надо
        // помнить; отказ называет расхождение вслух. Симметрично `vehicleId` + `vehicle`.
        throw badRequestWithCode('Передан и конец записи, и сброс ручной длительности — выберите одно', BOOKING_CODES.END_MANUAL_CONFLICT);
      }
      const manual = dto.endsAt ? true : dto.endsAtManual ?? booking.endsAtManual;
      const keepsDuration = manual && !dto.endsAt && booking.startsAt && booking.endsAt;
      const endsAt = dto.endsAt
        ? new Date(dto.endsAt)
        : keepsDuration
          ? new Date(startsAt.getTime() + (booking.endsAt!.getTime() - booking.startsAt!.getTime()))
          : dto.startsAt || dto.serviceIds || dto.endsAtManual === false
            ? await this.resolveEnd(orgId, startsAt, serviceIds, undefined, tx)
            : booking.endsAt!;

      /**
       * Границы РАСТЯГИВАНИЯ. Проверяются только когда конец пришёл явно: перенос и правка услуг
       * считают его сами и в эти рамки попадают по построению.
       *
       * Статус — не формальность: отменённая запись и неявка слот не занимают (`SLOT_HOLDING_STATUSES`),
       * растягивать там нечего, и разрешить это значило бы держать место мёртвой бронью.
       */
      if (dto.endsAt && !SLOT_HOLDING_STATUSES.includes(booking.status)) {
        throw badRequestWithCode(
          'Эту запись нельзя растянуть: она не занимает время в календаре',
          BOOKING_CODES.CANNOT_STRETCH_NON_SLOT,
        );
      }
      /**
       * Закрытие студии проверяется для ЛЮБОГО конца, который двигает этот запрос, а не только для
       * присланного явно. Ручная длительность переезжает вместе с записью, поэтому перенос трёхчасовой
       * брони на 20:00 упёрся бы в 23:00 — за пределы нарисованного дня, держа ёмкость там, где её
       * никто не видит.
       */
      // Сравнивается и НАЧАЛО: окно закрытия принадлежит дню начала, поэтому запись, переехавшая на
      // другой день с прежним концом, попадает под другое окно — а интервал при этом не изменился.
      /**
       * Окно проверяется для конца, НАЗВАННОГО человеком: присланного явно или переехавшего вместе с
       * ручной длительностью. Пересчёт из услуг под это правило не попадает — он мог выходить за 22:00
       * и до появления ручки (сетка рисует такую бронь до линии закрытия), и менять это здесь значило
       * бы протащить чужое решение под видом починки.
       */
      if (dto.endsAt != null || (manual && startsAt.getTime() !== booking.startsAt?.getTime())) {
        await this.assertEndsWithinDay(orgId, startsAt, endsAt, tx);
      }
      if (endsAt <= startsAt) {
        throw badRequestWithCode('Конец записи должен быть позже начала', BOOKING_CODES.END_BEFORE_START);
      }

      // Recompute the denormalized kind from the resolved serviceIds — covers both a changed service
      // set and one carried over. Derived with the lock (re-checked under it) so it gates the pool lock
      // and conflict check, and reused as the persisted `kind` below (keeping Booking.kind consistent
      // with its services on every edit).
      const kind = await this.lockSlotForServices(tx, orgId, postId, masterId ?? null, serviceIds);
      // The post must be live whenever this edit makes the booking hold a FUTURE slot it was not already
      // counted for: a newly chosen post, or a past booking dragged into the future. Only a booking that
      // already held a future slot on this same post may keep it without the check — any deactivation
      // since would have counted it and refused (`PostsService.update`). Codex P2 on #148, twice.
      const now = new Date();
      const holdsSlot = SLOT_HOLDING_STATUSES.includes(booking.status);
      const heldFutureSlot = holdsSlot && !!booking.endsAt && booking.endsAt > now;
      if (holdsSlot && endsAt > now && (postId !== booking.postId || !heldFutureSlot)) {
        await this.assertPostActive(orgId, postId, tx);
      }
      await this.assertNoConflict(orgId, postId, masterId ?? null, kind, startsAt, endsAt, id, tx);

      // Moving a booking to another post can move it to another branch. Recompute rather than carry
      // the stale value. Use the nullable `resolveBranch`: with a post it anchors on the post's branch,
      // with no post it falls back to the claimed/default branch — so a no-post (master-only) reschedule
      // still resolves a branch instead of demanding a post. Runs on `tx` so it never waits on a second
      // pooled connection while holding this tx's locks.
      const branchId = await this.resolveBranch(orgId, postId, dto.branchId, tx);

      // No need to clear reminder rows on reschedule/reassignment: the TelegramNotification key carries
      // the (startsAt, clientId) the reminder was sent for, so a new time or client is a new key and
      // re-fires on its own — see the model comment.

      const updated = await tx.booking.update({
        where: { id },
        data: {
          clientId,
          vehicleId,
          postId,
          branchId,
          masterId: masterId ?? null,
          startsAt,
          endsAt,
          endsAtManual: manual,
          serviceIds,
          kind,
        },
        include: DETAIL_INCLUDE,
      });
      // Only reconcile open-price rows when this edit actually touches services and/or prices — a
      // plain reschedule/master-reassign (neither field sent) must leave a previously-typed amount
      // alone, not silently wipe it because `openPrices` defaults to "replace with nothing".
      if (dto.serviceIds !== undefined || dto.openPrices !== undefined) {
        await this.persistOpenPrices(tx, orgId, updated.id, serviceIds, dto.openPrices);
        updated.openPrices = await tx.bookingServicePrice.findMany({
          where: { bookingId: updated.id },
          select: { serviceId: true, price: true },
        });
      }
      if (reassigning && booking.order && booking.masterId && masterId) {
        await this.followMasterIntoOrder(tx, booking.order.id, id, booking.masterId, masterId);
      }
      if (booking.order && (booking.startsAt?.getTime() !== startsAt.getTime() || (reassigning && booking.masterId && masterId))) {
        await lockSettlement(tx, orgId, [], 'edit');
      }
      return updated;
    });
  }


  private async followMasterIntoOrder(
    tx: Prisma.TransactionClient,
    orderId: string,
    bookingId: string,
    from: string,
    to: string,
  ): Promise<void> {
    const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { status: true, masterId: true } });
    if (order.status === 'DELIVERED') return;

    const items = await tx.orderItem.findMany({
      where: { orderId, bookingId },
      select: { id: true, masterId: true, masters: { select: { id: true, userId: true, sharePct: true } } },
    });
    for (const item of items) {
      const untouched =
        item.masters.length === 1
          ? item.masters[0].userId === from && item.masters[0].sharePct.equals(100)
          : item.masters.length === 0 && item.masterId === from;
      if (!untouched) continue;
      await tx.orderItem.update({ where: { id: item.id }, data: { masterId: to } });
      if (item.masters.length === 1) {
        await tx.orderItemMaster.update({ where: { id: item.masters[0].id }, data: { userId: to } });
      }
    }

    if (order.masterId === from) {
      const stillHis = await tx.booking.count({
        where: { orderId, id: { not: bookingId }, masterId: from, status: { in: ['CONFIRMED', 'ARRIVED'] } },
      });
      if (stillHis === 0) await tx.order.update({ where: { id: orderId }, data: { masterId: to } });
    }
  }

  /**
   * Bookings whose start falls inside [date, date+days). Masters are scoped to their own.
   * Cancelled/no-show bookings are included so the grid can show their state; the UI dims them.
   *
   * Заказ отдаётся ОДНИМ СЛОВОМ про оплату (`paid`) — им красится левая полоса плитки. Суммы остаются
   * здесь: плитка их не показывает, а выручка студии в ответе на календарь — это данные, которых экран
   * не просил.
   */
  async calendar(orgId: string, dateStr: string, days: number, viewer: { role: string; userId: string }) {
    const start = new Date(`${dateStr.slice(0, 10)}T00:00:00.000Z`);
    if (Number.isNaN(start.getTime())) throw badRequestWithCode('Invalid date', BOOKING_CODES.INVALID_DATE);
    const end = new Date(start.getTime() + days * 24 * 60 * 60_000);

    const where = {
      orgId,
      startsAt: { gte: start, lt: end },
      ...(viewer.role === 'MASTER' ? { masterId: viewer.userId } : {}),
    };
    const orderBy = { startsAt: 'asc' } as const;

    /**
     * МАСТЕРУ СОСТОЯНИЕ ОПЛАТЫ И СУММА НЕ СЧИТАЮТСЯ И НЕ ЧИТАЮТСЯ ИЗ БАЗЫ.
     *
     * Календарь режется по мастеру БРОНИ, а доступ к заказу — по мастеру заказа и его позиций
     * (`masterCanAccess`): это разные предикаты, и они расходятся, стоит админу переназначить заказ.
     * Мастер, у которого бронь осталась, читал бы про деньги по машине, которую у него забрали.
     * Деньги в этом продукте от мастера закрыты везде — долг клиента на «Сегодня» и тот показывается
     * только админу. А вот УСЛУГИ он получает: это его работа, а не чужие деньги.
     */
    if (viewer.role === 'MASTER') {
      const rows = await this.prisma.booking.findMany({ where, include: MASTER_CALENDAR_INCLUDE, orderBy });
      // ИМЕНА, И БОЛЬШЕ НИЧЕГО. Отдельный запрос, а не общий с ценами: «мастеру деньги не читаются из
      // базы» — правило про ЧТЕНИЕ, а не только про ответ. Прайс, прочитанный и выброшенный, живёт
      // в памяти процесса и в логах запросов, и первый же, кто добавит поле в ответ, отдаст его.
      const byService = await this.serviceNamesForTiles(orgId, rows);
      return rows.map((booking) => ({
        ...booking,
        services: tileServices(booking.serviceIds, byService),
        amount: null,
        order: booking.order ? { id: booking.order.id, paid: null, payMethod: null } : null,
      }));
    }

    const rows = await this.prisma.booking.findMany({ where, include: { ...CALENDAR_INCLUDE, ...calendarModuleFields() }, orderBy });
    const byService = await this.servicesForTiles(orgId, rows);
    return rows.map(({ order, ...booking }) => ({
      ...booking,
      services: tileServices(booking.serviceIds, byService),
      amount: tileAmount(order, booking, byService),
      order: order
        ? {
            id: order.id,
            paid: paidStateOf(order.items, order.discountAmount, order.payments, order.bonusRedeemed),
            payMethod: payMethodOf(order.payments),
          }
        : null,
    }));
  }


  async daySummary(orgId: string, dateStr: string) {
    const [y, m, d] = dateStr.slice(0, 10).split('-').map(Number);
    if (!y || !m || !d) throw badRequestWithCode('Invalid date', BOOKING_CODES.INVALID_DATE);
    const start = zonedTimeToUtc(y, m, d, 0, 0, 0, DEFAULT_TZ);
    const end = zonedTimeToUtc(y, m, d + 1, 0, 0, 0, DEFAULT_TZ);

    const rows = await this.prisma.booking.findMany({
      where: { orgId, startsAt: { gte: start, lt: end }, status: { notIn: ['CANCELLED', 'NO_SHOW'] } },
      include: CALENDAR_INCLUDE,
    });
    const byService = await this.servicesForTiles(orgId, rows);

    let total = new Prisma.Decimal(0);
    let approx = false;
    let cash = new Prisma.Decimal(0);
    let cashless = new Prisma.Decimal(0);
    const seenOrders = new Set<string>();
    for (const { order, ...booking } of rows) {
      const amount = tileAmount(order, booking, byService);
      if (amount.value !== null) total = total.add(amount.value);
      if (amount.basis === 'estimate' || amount.value === null || amount.unpricedOpen + amount.unpricedFixed > 0) {
        approx = true;
      }
      // Оплата — ЗАКАЗА, а на заказ визита смотрят несколько записей дня: считать его один раз.
      if (order && !seenOrders.has(order.id)) {
        seenOrders.add(order.id);
        const paid = paidByMethod(order.payments);
        cash = cash.add(paid.cash);
        cashless = cashless.add(paid.cashless);
      }
    }
    return {
      date: dateStr.slice(0, 10),
      bookings: rows.length,
      total: total.toString(),
      approx,
      paidCash: cash.toString(),
      paidCashless: cashless.toString(),
      paidTotal: cash.add(cashless).toString(),
    };
  }

  /** Все услуги, упомянутые в окне календаря, без повторов. Один запрос на окно, а не на бронь. */
  private tileServiceIds(rows: Array<{ serviceIds: string[] }>): string[] {
    return [...new Set(rows.flatMap((r) => r.serviceIds))];
  }

  /**
   * Справочник услуг С ЦЕНАМИ на ВСЁ окно календаря, одним запросом. По броне это был бы N+1 на
   * каждую смену дня. `active` не фильтруется намеренно: бронь, сделанная вчера, оценивается по тому,
   * что в ней записано, — тем же правилом живёт `priceItems`.
   *
   * ЗОВЁТ ЕГО ТОЛЬКО АДМИНСКАЯ ВЕТКА. Мастеру — `serviceNamesForTiles`, и разделены они не ради
   * экономии запроса: правило «мастеру деньги не читаются» охраняется тем, что читать нечем.
   */
  private async servicesForTiles(
    orgId: string,
    rows: Array<{ serviceIds: string[] }>,
  ): Promise<Map<string, EstimateService & { id: string; name: string }>> {
    const ids = this.tileServiceIds(rows);
    if (ids.length === 0) return new Map();
    const services = await this.prisma.service.findMany({
      where: { orgId, id: { in: ids } },
      select: { id: true, name: true, openPrice: true, prices: { select: { vehicleClass: true, price: true } } },
    });
    return new Map(services.map((s) => [s.id, s]));
  }

  /** То же окно, но НАЗВАНИЯ БЕЗ ЦЕН — то, что видит мастер. Прайс сюда не попадает вовсе. */
  private async serviceNamesForTiles(
    orgId: string,
    rows: Array<{ serviceIds: string[] }>,
  ): Promise<Map<string, { id: string; name: string }>> {
    const ids = this.tileServiceIds(rows);
    if (ids.length === 0) return new Map();
    const services = await this.prisma.service.findMany({
      where: { orgId, id: { in: ids } },
      select: { id: true, name: true },
    });
    return new Map(services.map((s) => [s.id, s]));
  }

  /**
   * The one format an incoming request is written in — site and bot both use it, and the admin panel
   * parses it back (`parseRequestNote`). Every value is flattened first: the note is one labelled line
   * per field, so a submitted «Иван\nТелефон: +7000» would otherwise forge a phone line and the parser
   * would believe it.
   */
  composeRequestNote(fields: {
    name: string;
    phone: string;
    car?: string;
    services?: string;
    desiredAt?: string;
    comment?: string;
  }): string {
    const flat = (s: string) => s.replace(/[\r\n]+/g, ' ').trim();
    return [
      `Имя: ${flat(fields.name)}`,
      `Телефон: ${flat(fields.phone)}`,
      fields.car ? `Авто: ${flat(fields.car)}` : null,
      fields.services ? `Услуги: ${flat(fields.services)}` : null,
      fields.desiredAt ? `Желаемое время: ${flat(fields.desiredAt)}` : null,
      fields.comment ? `Комментарий: ${flat(fields.comment)}` : null,
    ]
      .filter(Boolean)
      .join('\n');
  }

  /** Anonymous site request → a REQUEST booking with a composed note; no slot, no client yet. */
  async createRequestBySlug(orgSlug: string, dto: PublicRequestDto) {
    const org = await this.prisma.org.findUnique({ where: { slug: orgSlug } });
    if (!org) throw notFoundWithCode('Organization not found', BOOKING_CODES.ORG_NOT_FOUND);
    const note = this.composeRequestNote({
      name: dto.name,
      phone: dto.phone,
      car: dto.car,
      services: dto.desiredServices,
      desiredAt: dto.desiredAt,
      comment: dto.comment,
    });
    // A site request has no post yet, so it has no branch to inherit. With multi-branch off there is
    // only one place it can mean, so stamp the default now rather than leaving a NULL to explain
    // later; with it on, the branch stays unknown until an admin assigns a post.
    const branchId = (await this.branches.isEnabled(org.id))
      ? null
      : (await this.branches.ensureDefault(org.id)).id;
    await this.prisma.booking.create({
      data: { orgId: org.id, branchId, status: 'REQUEST', source: 'SITE', requestNote: note, serviceIds: [] },
    });
    // Ping the admins who linked Telegram. Fire-and-forget: a notification hiccup must not fail the
    // public request itself (the customer already got their «ok»).
    void this.notifications?.notifyNewRequest(org.id, note);
    return { ok: true };
  }

  /**
   * A bot dialog → a REQUEST booking carrying the slot the client actually picked.
   *
   * Unlike `createByAdmin` this takes NO lock and claims no post: a request holds nothing, and two
   * clients asking for the same time is a case the admin arbitrates. The re-check below is therefore
   * courtesy, not a guarantee — it exists so we do not accept a time that visibly went away while the
   * client was tapping through the dialog.
   */
  async createRequestFromTelegram(input: {
    orgId: string;
    startsAt: Date;
    serviceId: string;
    /** The chat that filed it. Stamped on the row so the spam guard can count a GUEST's requests too. */
    chatId: string;
    clientId?: string;
    vehicleId?: string;
    name: string;
    phone: string;
    car?: string;
    comment?: string;
  }): Promise<{ id: string }> {
    const service = await this.prisma.service.findFirst({
      where: { id: input.serviceId, orgId: input.orgId, active: true },
      select: { name: true, durationMin: true, postKind: true },
    });
    if (!service) throw notFoundWithCode('Service not found', BOOKING_CODES.SERVICE_NOT_FOUND);

    // The client and the car arrive as ids in Telegram `callback_data`, which Telegram does NOT bind
    // to the button we issued — a scripted client can send any id it likes. So ownership is proven
    // here, in the method, exactly as resolveClient/resolveVehicle do for the admin paths; nothing at
    // the DB level would stop a foreign row (Booking's client/vehicle FKs carry no org in their key).
    // A row from another org must be indistinguishable from a row that does not exist, or the error
    // itself would confirm the id is real — hence NotFoundException, never a 409.
    const client = input.clientId
      ? await this.prisma.client.findFirst({
          where: { id: input.clientId, orgId: input.orgId },
          select: { id: true },
        })
      : null;
    if (input.clientId && !client) throw notFoundWithCode('Client not found', BOOKING_CODES.CLIENT_NOT_FOUND);

    const vehicle = input.vehicleId
      ? await this.prisma.vehicle.findFirst({
          where: { id: input.vehicleId, orgId: input.orgId },
          select: { id: true, clientId: true },
        })
      : null;
    if (input.vehicleId && !vehicle) throw notFoundWithCode('Vehicle not found', BOOKING_CODES.VEHICLE_NOT_FOUND);
    // Same invariant resolveVehicle enforces: never file client A's car under client B.
    if (client && vehicle && vehicle.clientId !== client.id) {
      throw notFoundWithCode('Vehicle not found', BOOKING_CODES.VEHICLE_NOT_FOUND);
    }

    const timeZone = await this.timezoneOf(input.orgId);
    const day = zonedDateString(input.startsAt, timeZone);
    const stillFree = (await this.freeSlots(input.orgId, day, service.durationMin, service.postKind)).some(
      (s) => s.getTime() === input.startsAt.getTime(),
    );
    // English, like every other message this API throws. It never reaches a human as-is — the bot logs
    // it and speaks its own Russian to the client — but a codebase where the language of an exception
    // depends on who happened to write it is a codebase where the next person has to guess.
    if (!stillFree) throw conflictWithCode('Slot was taken while you were choosing', BOOKING_CODES.SLOT_TAKEN);

    const endsAt = new Date(input.startsAt.getTime() + service.durationMin * 60_000);
    const note = this.composeRequestNote({
      name: input.name,
      phone: input.phone,
      car: input.car,
      services: service.name,
      // The tenant's own clock, not Moscow's: the note is what the admin reads back, and it must say
      // the time the client was actually shown.
      desiredAt: new Intl.DateTimeFormat('ru-RU', {
        timeZone,
        day: 'numeric',
        month: 'long',
        hour: '2-digit',
        minute: '2-digit',
      }).format(input.startsAt),
      comment: input.comment,
    });

    // Same rule as a site request: with multi-branch off there is only one place this can mean, so
    // stamp the default; with it on, the branch stays unknown until the admin assigns a post.
    const branchId = (await this.branches.isEnabled(input.orgId))
      ? null
      : (await this.branches.ensureDefault(input.orgId)).id;

    const kind = await this.bookingKindOf(input.orgId, [input.serviceId]);
    const booking = await this.prisma.booking.create({
      data: {
        orgId: input.orgId,
        branchId,
        status: 'REQUEST',
        source: 'TELEGRAM',
        startsAt: input.startsAt,
        endsAt,
        serviceIds: [input.serviceId],
        kind,
        clientId: input.clientId ?? null,
        vehicleId: input.vehicleId ?? null,
        requestChatId: input.chatId,
        requestNote: note,
      },
      select: { id: true },
    });

    // Same as the site-request path: fire-and-forget, so a Telegram hiccup doesn't fail a request
    // the bot already told the client it took.
    void this.notifications?.notifyNewRequest(input.orgId, note);
    return booking;
  }

  /**
   * How many unhandled requests this chat already has — the dialog's spam guard.
   *
   * Counted on the booking's own `requestChatId`, NOT by joining through `client.tgChatId`: a guest
   * files without a Client row at all, so the join could not see guest requests and one chat could
   * flood the inbox unchecked. The column is stamped by the bot, so the count is the same for a
   * linked client and a guest.
   */
  async countOpenRequestsForChat(orgId: string, chatId: string): Promise<number> {
    return this.prisma.booking.count({
      where: { orgId, status: 'REQUEST', source: 'TELEGRAM', requestChatId: chatId },
    });
  }

  /** Incoming panel: unconfirmed requests (REQUEST status), newest first. */
  listRequests(orgId: string) {
    return this.prisma.booking.findMany({
      where: { orgId, status: 'REQUEST' },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  /** Just how many requests are waiting — for the badge, without pulling the notes (PII). */
  async countRequests(orgId: string): Promise<{ count: number }> {
    const count = await this.prisma.booking.count({ where: { orgId, status: 'REQUEST' } });
    return { count };
  }

  /** The tenant's wall clock. Slots are drawn on it, not on UTC. */
  private async timezoneOf(orgId: string, db: Db = this.prisma): Promise<string> {
    const org = await db.org.findUnique({ where: { id: orgId }, select: { timezone: true } });
    if (!org) throw notFoundWithCode('Organization not found', BOOKING_CODES.ORG_NOT_FOUND);
    return org.timezone;
  }

  /**
   * Slot-holding bookings of one post type overlapping [from, to) — the same statuses assertNoConflict
   * honours. Floating bookings (no post yet) of this type count toward the pool too: they still hold a
   * slot of that type, so the capacity model must see them.
   */
  private async busyBetween(orgId: string, from: Date, to: Date, kind: 'WASH' | 'DETAILING', db: Db = this.prisma): Promise<BusyInterval[]> {
    const rows = await db.booking.findMany({
      where: {
        orgId,
        kind,
        status: { in: SLOT_HOLDING_STATUSES },
        startsAt: { lt: to },
        endsAt: { gt: from },
      },
      select: { startsAt: true, endsAt: true },
    });
    return rows
      .filter((r): r is { startsAt: Date; endsAt: Date } => !!r.startsAt && !!r.endsAt)
      .map((r) => ({ startsAt: r.startsAt, endsAt: r.endsAt }));
  }

  /**
   * Запись не может кончаться после закрытия студии — правило ОДНО на все двери: создание,
   * подтверждение заявки и правку. Держать его в одном месте обязательно: длительность, названная
   * руками, переживает правку услуг, поэтому запись, созданная за окном, осталась бы там навсегда.
   */
  private async assertEndsWithinDay(orgId: string, startsAt: Date, endsAt: Date, db: Db = this.prisma) {
    const timeZone = await this.timezoneOf(orgId, db);
    // The ADMIN limit: the constant, not the studio's client hours — the admin may keep a car past closing by
    // agreement (plan 2026-11-26-studio-hours). The message names the same constant it checks.
    const { close } = this.dayWindow(zonedDateString(startsAt, timeZone), timeZone, DEFAULT_HOURS);
    if (endsAt > close) {
      throw badRequestWithCode(`Студия закрывается в ${hhmmOfMin(CLOSE_MIN)} — запись не может длиться дольше`, BOOKING_CODES.STUDIO_CLOSED);
    }
  }

  /**
   * The hours a CLIENT door offers (/zapis, Mini App, bot): `OrgSettings.workDays/openMin/closeMin`, or the defaults
   * when the row does not exist yet. Inside a transaction pass its client — the hours are then read under its locks.
   */
  private async studioHours(orgId: string, db: Db = this.prisma): Promise<StudioHours> {
    const row = await db.orgSettings.findUnique({ where: { orgId }, select: { workDays: true, openMin: true, closeMin: true } });
    return row ?? DEFAULT_HOURS;
  }

  /** Local `YYYY-MM-DD` → the instants the studio opens and closes that day, by the given hours. */
  private dayWindow(day: string, timeZone: string, hours: StudioHours): { open: Date; close: Date } {
    const [y, m, d] = day.split('-').map(Number);
    return {
      open: zonedTimeToUtc(y, m, d, Math.floor(hours.openMin / 60), hours.openMin % 60, 0, timeZone),
      close: zonedTimeToUtc(y, m, d, Math.floor(hours.closeMin / 60), hours.closeMin % 60, 0, timeZone),
    };
  }

  /**
   * Start times a client may ask for on a given local day. A slot is offered while the pool of active
   * posts of the service's type still has room — the admin assigns the actual post when confirming, so
   * pinning one here would only hide available time.
   */
  async freeSlots(
    orgId: string,
    day: string,
    durationMin: number,
    kind: 'WASH' | 'DETAILING',
    now: Date = new Date(),
    // Inside a transaction, pass its client: a lock holder that reached for a fresh pool connection could wait on
    // connections held by the very transactions queued behind its lock (Codex P2, /zapis).
    db: Db = this.prisma,
  ): Promise<Date[]> {
    const timeZone = await this.timezoneOf(orgId, db);
    const hours = await this.studioHours(orgId, db);
    if (!isWorkDay(hours, day)) return [];
    const { open, close } = this.dayWindow(day, timeZone, hours);
    const capacity = await db.post.count({ where: { orgId, active: true, kind } });
    if (capacity === 0) return [];
    const busy = await this.busyBetween(orgId, open, close, kind, db);
    return freeStarts({ capacity, busy, durationMin, dayOpenUtc: open, dayCloseUtc: close, notBefore: now });
  }

  /** The next `horizonDays` local days that still have at least one free start. One query, not N. */
  async freeDays(
    orgId: string,
    durationMin: number,
    kind: 'WASH' | 'DETAILING',
    horizonDays = 14,
    now: Date = new Date(),
  ): Promise<string[]> {
    const timeZone = await this.timezoneOf(orgId);
    const hours = await this.studioHours(orgId);
    const capacity = await this.prisma.post.count({ where: { orgId, active: true, kind } });
    if (capacity === 0) return [];

    const today = zonedDateString(now, timeZone);
    const days: string[] = [];
    for (let i = 0; i < horizonDays; i++) {
      const d = new Date(Date.parse(`${today}T00:00:00Z`) + i * 24 * 60 * 60 * 1000);
      days.push(d.toISOString().slice(0, 10));
    }
    const first = this.dayWindow(days[0], timeZone, hours);
    const last = this.dayWindow(days[days.length - 1], timeZone, hours);
    const busy = await this.busyBetween(orgId, first.open, last.close, kind);

    return days.filter((day) => {
      if (!isWorkDay(hours, day)) return false;
      const { open, close } = this.dayWindow(day, timeZone, hours);
      return (
        freeStarts({ capacity, busy, durationMin, dayOpenUtc: open, dayCloseUtc: close, notBefore: now }).length > 0
      );
    });
  }

  /**
   * /zapis «Сразу»: the masters who can do this service — active MASTERs with the skill — with their own slot-holding
   * bookings (ANY post kind: a man polishing cannot wash) and absence days over [from, to). Batched: one query each,
   * not one per day. Skills here are a RULE (only for INSTANT online booking); everywhere else they stay a hint.
   */
  private async onlineMastersContext(orgId: string, serviceId: string, from: Date, to: Date, timeZone: string, db: Db = this.prisma): Promise<OnlineMaster[]> {
    const users = await db.user.findMany({
      where: { orgId, active: true, role: 'MASTER', skills: { some: { serviceId } } },
      select: { id: true, name: true },
      orderBy: { id: 'asc' },
    });
    if (users.length === 0) return [];
    const ids = users.map((u) => u.id);
    const [rows, absences] = await Promise.all([
      db.booking.findMany({
        where: { orgId, masterId: { in: ids }, status: { in: SLOT_HOLDING_STATUSES }, startsAt: { lt: to }, endsAt: { gt: from } },
        select: { masterId: true, startsAt: true, endsAt: true },
      }),
      db.absence.findMany({
        where: {
          orgId,
          userId: { in: ids },
          startsOn: { lte: new Date(`${zonedDateString(to, timeZone)}T00:00:00.000Z`) },
          endsOn: { gte: new Date(`${zonedDateString(from, timeZone)}T00:00:00.000Z`) },
        },
        select: { userId: true, startsOn: true, endsOn: true },
      }),
    ]);
    return users.map((u) => {
      const absentDays = new Set<string>();
      for (const a of absences.filter((x) => x.userId === u.id)) {
        // @db.Date comes back as UTC midnight; walk the inclusive range day by day.
        for (let t = a.startsOn.getTime(); t <= a.endsOn.getTime(); t += 24 * 60 * 60 * 1000) absentDays.add(new Date(t).toISOString().slice(0, 10));
      }
      return {
        id: u.id,
        name: u.name,
        absentDays,
        busy: rows
          .filter((r): r is typeof r & { startsAt: Date; endsAt: Date } => r.masterId === u.id && !!r.startsAt && !!r.endsAt)
          .map((r) => ({ startsAt: r.startsAt, endsAt: r.endsAt })),
      };
    });
  }

  /** `freeSlots` + a free skilled master. Every /zapis door goes through here (spec 2026-11-25-zapis-masters). */
  async onlineFreeSlots(
    orgId: string,
    day: string,
    service: { id: string; durationMin: number; postKind: 'WASH' | 'DETAILING' },
    now: Date = new Date(),
    db: Db = this.prisma,
    masters?: OnlineMaster[],
  ): Promise<Date[]> {
    const timeZone = await this.timezoneOf(orgId, db);
    const hours = await this.studioHours(orgId, db);
    if (!isWorkDay(hours, day)) return [];
    const { open, close } = this.dayWindow(day, timeZone, hours);
    const capacity = await db.post.count({ where: { orgId, active: true, kind: service.postKind } });
    if (capacity === 0) return [];
    const busy = await this.busyBetween(orgId, open, close, service.postKind, db);
    const ms = masters ?? (await this.onlineMastersContext(orgId, service.id, open, close, timeZone, db));
    return onlineFreeStarts({ capacity, busy, durationMin: service.durationMin, dayOpenUtc: open, dayCloseUtc: close, notBefore: now, masters: ms, day });
  }

  /** The /zapis grid for the horizon: days that still have a start, each with its starts. Batched like `freeDays`. */
  private async onlineGrid(orgId: string, service: { id: string; durationMin: number; postKind: 'WASH' | 'DETAILING' }, horizonDays = SHOWCASE_HORIZON_DAYS, now: Date = new Date()) {
    const timeZone = await this.timezoneOf(orgId);
    const hours = await this.studioHours(orgId);
    const capacity = await this.prisma.post.count({ where: { orgId, active: true, kind: service.postKind } });
    if (capacity === 0) return [];
    const today = zonedDateString(now, timeZone);
    const days: string[] = [];
    for (let i = 0; i < horizonDays; i++) days.push(new Date(Date.parse(`${today}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10));
    const first = this.dayWindow(days[0], timeZone, hours);
    const last = this.dayWindow(days[days.length - 1], timeZone, hours);
    const busy = await this.busyBetween(orgId, first.open, last.close, service.postKind);
    const masters = await this.onlineMastersContext(orgId, service.id, first.open, last.close, timeZone);
    return days
      .filter((day) => isWorkDay(hours, day))
      .map((day) => {
        const { open, close } = this.dayWindow(day, timeZone, hours);
        const slots = onlineFreeStarts({ capacity, busy, durationMin: service.durationMin, dayOpenUtc: open, dayCloseUtc: close, notBefore: now, masters, day });
        return { day, slots: slots.map((d) => d.toISOString()) };
      })
      .filter((d) => d.slots.length > 0);
  }

  /**
   * The Mini App storefront: active services only, popular ones first. No auth — the org is
   * addressed by its public slug, same as the site request endpoint above.
   */
  // ── /zapis: public online booking (spec 2026-11-24-zapis-online-booking) ───────────────────────────────

  private async orgBySlug(slug: string) {
    const org = await this.prisma.org.findUnique({ where: { slug }, select: { id: true, timezone: true } });
    if (!org) throw notFoundWithCode('Organization not found', BOOKING_CODES.ORG_NOT_FOUND);
    return org;
  }

  /** Services the studio switched on for /zapis, priced for every car class. Hidden (OFF) and archived ones never leave. */
  async onlineCatalog(orgSlug: string) {
    const org = await this.orgBySlug(orgSlug);
    const rows = await this.prisma.service.findMany({
      where: { orgId: org.id, active: true, ...ONLINE_VISIBLE },
      include: { prices: { select: { vehicleClass: true, price: true } } },
    });
    const washRank = (c: string | null) => (c === 'Мойка авто' ? 0 : 1);
    rows.sort(
      (a, b) =>
        washRank(a.category) - washRank(b.category) ||
        Number(b.showcasePopular) - Number(a.showcasePopular) ||
        (a.sortOrder ?? Number.MAX_SAFE_INTEGER) - (b.sortOrder ?? Number.MAX_SAFE_INTEGER) ||
        a.name.localeCompare(b.name, 'ru'),
    );
    // The screen builds «Заявка» days and parts of day from these; the free starts of «Сразу» come from the API.
    const { openMin, closeMin, workDays } = await this.studioHours(org.id);
    return { classes: ONLINE_CLASSES, services: rows.map(catalogEntry), hours: { openMin, closeMin, workDays } };
  }

  /** Free slots for an INSTANT service only — a REQUEST service has no slot to offer, an OFF one does not exist here. */
  async onlineAvailability(orgSlug: string, serviceId: string) {
    const org = await this.orgBySlug(orgSlug);
    const svc = await this.prisma.service.findFirst({
      where: { id: serviceId, orgId: org.id, active: true, onlineBooking: 'INSTANT', ...HAS_SKILLED_MASTER },
      select: { id: true, durationMin: true, postKind: true },
    });
    if (!svc) throw notFoundWithCode('Service not found', BOOKING_CODES.SERVICE_NOT_FOUND);
    return { days: await this.onlineGrid(org.id, svc) };
  }

  /**
   * A booking from /zapis. INSTANT → a CONFIRMED booking with its master (the least loaded free skilled one), no post,
   * taken under the same locks as `createByAdmin` plus the candidate masters' locks: it holds a slot of its type's pool
   * and the studio puts it on a post. REQUEST → an inbox request.
   *
   * Manual input matches an EXACT phone. A verified Telegram client can keep their existing card even if its phone
   * has legacy formatting. The typed name goes to the note; it never overwrites the existing client's name.
   */
  async createOnline(orgSlug: string, dto: OnlineBookingDto, verifiedChatId?: string, attemptKey?: string) {
    // Honeypot: a bot filled the field a human never sees. Answer as if it worked, write nothing.
    const trapped = dto.website?.trim();
    if (trapped && !attemptKey) return { ok: true as const, mode: 'REQUEST' as const };
    const org = await this.orgBySlug(orgSlug);
    // Staff keys cannot contain ':'. Use the signed chat, never a phone or an identity from the form.
    const idem = verifiedChatId !== undefined && attemptKey ? {
      orgId: org.id, userId: `telegram:${verifiedChatId}`, scope: 'telegram.onlineBooking', target: dto.serviceId,
      key: `telegram:${verifiedChatId}:${attemptKey}`, requestHash: requestHash(dto),
    } : undefined;
    const replay = idem && await findReplay(this.prisma, idem);
    if (replay) return replay.result;
    if (trapped) return { ok: true as const, mode: 'REQUEST' as const };

    // A twin with the same payload takes the same phone lock. Check before the flood limit and before reserving
    // a slot; only the transaction that creates the booking has a notification to deliver after commit.
    const submit = async (work: (tx: Prisma.TransactionClient) => Promise<{ result: Prisma.InputJsonObject; notify: () => void }>) => {
      const outcome = await this.prisma.$transaction(async (tx) => {
        await lockOnlinePhone(tx, org.id, dto.phone);
        const twin = idem && await findReplay(tx, idem);
        if (twin) return { result: twin.result, notify: null };
        const created = await work(tx);
        if (idem) await recordOutcome(tx, idem, created.result);
        return created;
      });
      if (outcome.notify) {
        outcome.notify();
        if (idem) await pruneExpired(this.prisma, org.id);
      }
      return outcome.result;
    };

    const service = await this.prisma.service.findFirst({
      where: { id: dto.serviceId, orgId: org.id, active: true, ...ONLINE_VISIBLE },
      include: { prices: { select: { vehicleClass: true, price: true } } },
    });
    if (!service) throw notFoundWithCode('Service not found', BOOKING_CODES.SERVICE_NOT_FOUND);
    const entry = catalogEntry(service);
    const price = entry.prices[dto.vehicleClass] ?? null;
    // The catalog offers a fixed-price service only for classes it has a price for; a stale page or a hand-made POST
    // must not book a class the studio cannot price — the order would later refuse to open (Codex P2).
    if (!entry.openPrice && price === null) {
      throw badRequestWithCode('Для этого класса машины услугу онлайн не записать — позвоните в студию', BOOKING_CODES.ONLINE_CLASS_UNAVAILABLE);
    }

    // The per-phone flood limit is counted UNDER an org+phone advisory lock, in the same transaction as the insert:
    // read-then-write without it let simultaneous submissions all see «one booking» and all write (Codex P2). Taken
    // FIRST in both modes — before the INSTANT pool lock. Native contact delivery also takes this phone lock first.
    const phoneGate = async (tx: Prisma.TransactionClient) => {
      const clients = await clientsOnPhone(tx, org.id, dto.phone, verifiedChatId !== undefined);
      const future = await tx.booking.count({
        where: {
          orgId: org.id,
          source: 'ONLINE',
          status: { in: ['REQUEST', 'CONFIRMED'] },
          clientId: { in: clients.map((c) => c.id) },
          OR: [{ startsAt: { gt: new Date() } }, { startsAt: null }],
        },
      });
      // A client-less request carries its phone only in the note. Match the note's OWN «Телефон:» line exactly —
      // a number quoted in someone's comment must not count against its owner (Codex P2). `flat()` keeps the
      // comment on one line, so a line-anchored match cannot hit it.
      const [{ n: requestsByPhone }] = await tx.$queryRaw<Array<{ n: number }>>`
        SELECT count(*)::int AS n FROM bookings
        WHERE org_id = ${org.id} AND source = 'ONLINE' AND status = 'REQUEST' AND client_id IS NULL
          AND request_note ~ ${`(^|\n)Телефон: \\+${dto.phone.slice(1)}(\n|$)`}`;
      if (future + requestsByPhone >= ONLINE_MAX_FUTURE_PER_PHONE) {
        throw conflictWithCode('На этот номер уже есть две онлайн-записи. Позвоните в студию — поможем.', BOOKING_CODES.ONLINE_LIMIT);
      }
      if (!verifiedChatId || clients.length !== 1 || clients[0].tgChatId !== verifiedChatId) return null;
      const linked = await linkedClient(tx, org.id, verifiedChatId);
      return linked?.id === clients[0].id ? clients[0] : null;
    };

    /**
     * The service as it is NOW, under this transaction's locks: still on for this mode, and still priced for the chosen
     * class. The pre-lock read only decides which locks to take; a studio edit made while we waited wins (Codex P2).
     */
    const current = async (tx: Prisma.TransactionClient, mode: 'INSTANT' | 'REQUEST') => {
      const row = await tx.service.findFirst({
        where: { id: service.id, orgId: org.id, active: true, onlineBooking: mode },
        include: { prices: { select: { vehicleClass: true, price: true } } },
      });
      if (!row) throw notFoundWithCode('Service not found', BOOKING_CODES.SERVICE_NOT_FOUND);
      const e = catalogEntry(row);
      const p = e.prices[dto.vehicleClass] ?? null;
      if (!e.openPrice && p === null) {
        throw badRequestWithCode('Для этого класса машины услугу онлайн не записать — позвоните в студию', BOOKING_CODES.ONLINE_CLASS_UNAVAILABLE);
      }
      return { durationMin: row.durationMin, price: p, openPrice: e.openPrice, priceFrom: e.priceFrom };
    };

    const plate = dto.plate?.trim() || null;
    const carNote = [dto.carName?.trim(), plate].filter(Boolean).join(', ');
    const classLabel = { PASSENGER: 'легковой', CROSSOVER: 'кроссовер', SUV: 'внедорожник', PICKUP: 'пикап', VAN: 'минивэн' }[
      dto.vehicleClass
    ];

    if (service.onlineBooking === 'REQUEST') {
      const { day, part } = dto;
      if (!day || !part) throw badRequestWithCode('Choose a day and part of day', BOOKING_CODES.ONLINE_WHEN_REQUIRED);
      const branchId = await this.resolveBranch(org.id, null, undefined);
      return submit(async (tx) => {
        const linked = await phoneGate(tx);
        const quote = await current(tx, 'REQUEST');
        const hours = await this.studioHours(org.id, tx);
        if (!isWorkDay(hours, day)) {
          throw badRequestWithCode('В этот день студия не работает', BOOKING_CODES.ONLINE_DAY_CLOSED);
        }
        const window = partWindow(part, hours);
        if (!window) throw badRequestWithCode('В это время студия не работает', BOOKING_CODES.ONLINE_PART_CLOSED);
        const [y, m, d] = day.split('-').map(Number);
        const end = zonedTimeToUtc(y, m, d, Math.floor(window.to / 60), window.to % 60, 0, org.timezone);
        const now = Date.now();
        if (now >= end.getTime()) {
          throw badRequestWithCode('Это время уже прошло. Выберите другое.', BOOKING_CODES.ONLINE_PART_EXPIRED, { serverNow: now });
        }
        const note = this.composeRequestNote({
          name: dto.name,
          phone: dto.phone,
          car: [classLabel, carNote].filter(Boolean).join(', '),
          services: service.name,
          desiredAt: `${day.split('-').reverse().join('.')}, ${partLabel(part, hours)}`,
          comment: ['Онлайн-заявка', dto.comment?.trim()].filter(Boolean).join(' · '),
        });
        await tx.booking.create({
          data: {
            orgId: org.id,
            branchId,
            status: 'REQUEST',
            source: 'ONLINE',
            clientId: linked?.id,
            serviceIds: [service.id],
            kind: service.postKind,
            requestNote: note,
          },
        });
        return {
          result: {
            ok: true, mode: 'REQUEST', day, part, service: { name: service.name, durationMin: quote.durationMin },
            price: quote.price, openPrice: quote.openPrice, priceFrom: quote.priceFrom,
          },
          notify: () => { void this.notifications?.notifyNewRequest(org.id, note); },
        };
      });
    }

    if (!dto.startsAt) throw badRequestWithCode('Choose a time', BOOKING_CODES.ONLINE_WHEN_REQUIRED);
    const startsAt = new Date(dto.startsAt);
    if (startsAt.getTime() > Date.now() + SHOWCASE_HORIZON_DAYS * 24 * 60 * 60 * 1000) {
      throw conflictWithCode('Это время вне доступного окна записи', BOOKING_CODES.OUTSIDE_HORIZON);
    }
    // Re-read under the lock (see below); everything after the lock — the reservation, alternatives, the answer — uses it.
    let durationMin = service.durationMin;
    let quoted = { price, openPrice: entry.openPrice, priceFrom: entry.priceFrom };
    // The pool the request is checked against — the one derived UNDER the lock; alternatives must come from it too.
    let pool: 'WASH' | 'DETAILING' = service.postKind;
    let endsAt = new Date(startsAt.getTime() + durationMin * 60_000);
    const timeZone = await this.timezoneOf(org.id);
    const day = zonedDateString(startsAt, timeZone);
    const branchId = await this.resolveBranch(org.id, null, undefined);

    const taken = async (db: Db = this.prisma) => {
      const alternatives = (await this.onlineFreeSlots(org.id, day, { id: service.id, durationMin, postKind: pool }, new Date(), db))
        .filter((d) => d.getTime() !== startsAt.getTime())
        .slice(0, 3)
        .map((d) => d.toISOString());
      return conflictWithCode('Это время только что заняли', BOOKING_CODES.SLOT_TAKEN, { alternatives });
    };

    try {
      return await submit(async (tx) => {
        const linked = await phoneGate(tx);
        // Lock order everywhere: post → master → pool (booking-rules.ts). An online booking has no post, so it takes the
        // locks of EVERY skilled master (id order — the same order for every online request) before its pool lock. An
        // admin booking holds one master lock then the pool; a second online request queues on the same master locks.
        const candidates = await tx.user.findMany({
          where: { orgId: org.id, active: true, role: 'MASTER', skills: { some: { serviceId: service.id } } },
          select: { id: true },
          orderBy: { id: 'asc' },
        });
        const locked = new Set(candidates.map((c) => c.id));
        for (const c of candidates) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${masterLockKey(org.id, c.id)}))`;
        const kind = await this.lockSlotForServices(tx, org.id, null, null, [service.id]);
        pool = kind;
        // Eligibility AFTER the lock: the studio may have archived the service or taken it off INSTANT while we
        // waited — the pre-lock snapshot must not book it anyway (Codex P2). Duration is re-read with it.
        const fresh = await current(tx, 'INSTANT');
        durationMin = fresh.durationMin;
        quoted = { price: fresh.price, openPrice: fresh.openPrice, priceFrom: fresh.priceFrom };
        endsAt = new Date(startsAt.getTime() + durationMin * 60_000);
        // Under the locks: the visitor may only take a start the page could have offered — a working-hours grid slot
        // that is still free (pool AND a skilled master), not any instant they post.
        // Hours read with `tx`, like everything else here; `onlineFreeSlots` below reads them through it too.
        const { open, close } = this.dayWindow(day, timeZone, await this.studioHours(org.id, tx));
        // Re-read under the locks; a master who got the skill while we waited is NOT ours to give — we hold no lock of his.
        // Absences, deactivation and skill edits take no master lock, so one committed concurrently can still let a booking
        // land on that master — same as admin bookings; the calendar then shows his column as «выходной · N записей — перенесите».
        const masters = (await this.onlineMastersContext(org.id, service.id, open, close, timeZone, tx)).filter((m) => locked.has(m.id));
        const free = await this.onlineFreeSlots(org.id, day, { id: service.id, durationMin, postKind: kind }, new Date(), tx, masters);
        if (!free.some((d) => d.getTime() === startsAt.getTime())) throw await taken(tx);
        const master = pickMaster(masters, startsAt, endsAt, day, open, close);
        if (!master) throw await taken(tx);
        await this.assertNoConflict(org.id, null, master.id, kind, startsAt, endsAt, null, tx);

        // A signed launch alone proves nothing about a typed number. Keep the public exact-phone match.
        const existing = linked ?? await tx.client.findFirst({
          where: { orgId: org.id, phone: dto.phone }, select: { id: true, name: true },
        });
        const clientId =
          existing?.id ?? (await tx.client.create({ data: { orgId: org.id, name: dto.name.trim(), phone: dto.phone }, select: { id: true } })).id;

        let vehicleId: string | null = null;
        let classConflict: string | null = null;
        if (dto.carName?.trim()) {
          const norm = normalizePlate(plate);
          const same = norm
            ? await tx.vehicle.findFirst({ where: { orgId: org.id, clientId, plateNormalized: norm }, select: { id: true, vehicleClass: true } })
            : null;
          // The client's car with this plate is filed under ANOTHER class: attaching it would price the order by the
          // stored class while the page quoted the chosen one (Codex P2). Leave the booking without a car and say why.
          if (same && same.vehicleClass !== dto.vehicleClass) classConflict = `класс выбран «${classLabel}», в базе машина с этим номером другого класса — сверьте`;
          else if (same) vehicleId = same.id;
          else {
            const { make, model } = splitCarName(dto.carName);
            vehicleId = (
              await tx.vehicle.create({
                data: { orgId: org.id, clientId, make, model, plate, plateNormalized: norm, vehicleClass: dto.vehicleClass },
                select: { id: true },
              })
            ).id;
          }
        }

        const comment = [
          'Онлайн-запись',
          existing && existing.name !== dto.name.trim() ? `представился: ${dto.name.trim()}` : null,
          vehicleId ? null : [classLabel, carNote].filter(Boolean).join(', '),
          classConflict,
          dto.comment?.trim() || null,
        ]
          .filter(Boolean)
          .join(' · ');

        const booking = await tx.booking.create({
          data: {
            orgId: org.id,
            branchId,
            clientId,
            vehicleId,
            postId: null,
            masterId: master.id,
            startsAt,
            endsAt,
            serviceIds: [service.id],
            kind,
            status: 'CONFIRMED',
            source: 'ONLINE',
            comment,
          },
          select: { id: true, master: { select: { name: true } } },
        });
        return {
          result: {
            ok: true, mode: 'INSTANT', startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(),
            service: { name: service.name, durationMin }, ...quoted,
          },
          notify: () => {
            if (linked && verifiedChatId) {
              void this.notifications?.notifyBookingConfirmed(booking.id, { chatId: verifiedChatId, phone: dto.phone });
            }
            const when = new Intl.DateTimeFormat('ru-RU', { timeZone, day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(startsAt);
            void this.notifications?.notifyNewRequest(
              org.id,
              this.composeRequestNote({
                name: dto.name,
                phone: dto.phone,
                car: [classLabel, carNote].filter(Boolean).join(', '),
                services: service.name,
                desiredAt: when,
                comment: `Онлайн-запись — уже в календаре, мастер ${booking.master?.name ?? '—'}`,
              }),
            );
          },
        };
      });
    } catch (e) {
      // The pool is full or the master is taken at that moment (`assertNoConflict` under the locks): the same answer as
      // a taken slot, with options.
      const code = e instanceof ConflictException ? (e.getResponse() as { code?: string }).code : undefined;
      if (code === BOOKING_CODES.NO_FREE_POST || code === BOOKING_CODES.SLOT_CONFLICT) throw await taken();
      throw e;
    }
  }

  async showcaseServices(orgSlug: string) {
    const org = await this.prisma.org.findUnique({ where: { slug: orgSlug }, select: { id: true } });
    if (!org) throw notFoundWithCode('Organization not found', BOOKING_CODES.ORG_NOT_FOUND);
    const rows = await this.prisma.service.findMany({
      where: { orgId: org.id, active: true },
    });
    // Order the storefront: the whole «Мойка авто» category leads — it's what most visitors come for
    // and the studio's most-booked work. Within washes (and within the rest) popular items surface
    // first, then alphabetical. Done in JS (not Prisma orderBy) because a category-first rank is a
    // CASE-style order Prisma can't express cleanly.
    const washRank = (s: { category: string | null }) => (s.category === 'Мойка авто' ? 0 : 1);
    rows.sort(
      (a, b) =>
        washRank(a) - washRank(b) ||
        Number(b.showcasePopular) - Number(a.showcasePopular) ||
        a.name.localeCompare(b.name, 'ru'),
    );
    return rows.map((s) => ({
      id: s.id,
      name: s.name,
      category: s.category,
      durationMin: s.durationMin,
      description: s.showcaseDescription,
      popular: s.showcasePopular,
      priceFrom: s.showcasePriceFrom ? s.showcasePriceFrom.toString() : null,
      priceNote: s.showcasePriceNote,
      // The raw key, not a presigned URL: the bucket (`minio:9000`) is a private docker hostname a
      // visitor's browser can never resolve, so any URL built from it here would be dead on arrival.
      // The Mini App fetches the bytes through this project's own `/m/img` proxy instead (`showcaseImage` below).
      imageKey: s.showcaseImageKey ?? null,
    }));
  }

  /**
   * Streams one storefront photo's bytes for the `/public/image` proxy endpoint. `orgSlug` scopes
   * the lookup so a key can't be used to fish for another org's photo, and doubles as the existence
   * check `showcaseServices` already vouched for (a key that isn't actually on file for this org's
   * active services 404s here rather than falling through to storage with an arbitrary key).
   */
  async showcaseImage(orgSlug: string, key: string): Promise<{ body: Buffer; contentType: string | null }> {
    const org = await this.prisma.org.findUnique({ where: { slug: orgSlug }, select: { id: true } });
    if (!org) throw notFoundWithCode('Organization not found', BOOKING_CODES.ORG_NOT_FOUND);
    const service = await this.prisma.service.findFirst({
      where: { orgId: org.id, active: true, showcaseImageKey: key },
      select: { id: true },
    });
    if (!service) throw notFoundWithCode('Image not found', BOOKING_CODES.IMAGE_NOT_FOUND);
    return this.storage.getObject(key);
  }

  /** Free days/slots for one storefront service, keyed by org slug — the Mini App's time picker. */
  async availability(orgSlug: string, serviceId: string, horizonDays = SHOWCASE_HORIZON_DAYS) {
    const org = await this.prisma.org.findUnique({ where: { slug: orgSlug }, select: { id: true } });
    if (!org) throw notFoundWithCode('Organization not found', BOOKING_CODES.ORG_NOT_FOUND);
    const service = await this.prisma.service.findFirst({
      where: { id: serviceId, orgId: org.id, active: true },
      select: { durationMin: true, postKind: true },
    });
    if (!service) throw notFoundWithCode('Service not found', BOOKING_CODES.SERVICE_NOT_FOUND);

    const days = await this.freeDays(org.id, service.durationMin, service.postKind, horizonDays);
    const withSlots = await Promise.all(
      days.map(async (day) => ({
        day,
        slots: (await this.freeSlots(org.id, day, service.durationMin, service.postKind)).map((d) => d.toISOString()),
      })),
    );
    return { days: withSlots };
  }
}
