import { Injectable } from '@nestjs/common';
import { ClientType, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateClientDto } from './dto/create-client.dto';
import { UpdateClientDto } from './dto/update-client.dto';
import { notFoundWithCode } from '../common/coded-exception';
import { CLIENT_CODES } from './client-error-codes';
import { orderTotals } from '../orders/order-math';
import { ACTIVE_PAYMENT } from '../orders/active-payment';

/** How many of the newest visits the overview lists. The counts and money cover ALL of them. */
export const OVERVIEW_RECENT = 10;

@Injectable()
export class ClientsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * `type` (feature: счета юрлицам, Task 8) narrows the newest-50 window BEFORE it is capped, not
   * after: the invoice creation screen needs to pick a COMPANY client, and this endpoint's own newest-50
   * cap means a company could already have fallen out of the window by the time an unfiltered fetch got
   * to it — swamped by individuals, who are the common case everywhere else this endpoint is called.
   * Any value other than the two real ones is ignored rather than 400'd — `q` already degrades the same
   * way, and a stray `?type=` should read as "no filter", not as a screen the admin cannot reach.
   */
  list(orgId: string, q?: string, type?: string) {
    const typeFilter: ClientType | undefined = type === 'COMPANY' || type === 'INDIVIDUAL' ? type : undefined;
    return this.prisma.client.findMany({
      where: {
        orgId,
        ...(typeFilter ? { type: typeFilter } : {}),
        ...(q
          ? {
              OR: [
                { name: { contains: q, mode: 'insensitive' } },
                { phone: { contains: q } },
              ],
            }
          : {}),
      },
      include: { vehicles: true },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }

  async getOne(orgId: string, id: string) {
    const client = await this.prisma.client.findFirst({
      where: { id, orgId },
      include: { vehicles: true },
    });
    if (!client) throw notFoundWithCode('Not Found', CLIENT_CODES.NOT_FOUND);
    // Derived, never stored: correcting a NO_SHOW marked in error corrects the count for free.
    // An indicator only — the tenant decides what to do about it. A hard confirmation gate is a
    // separate, deferred capability (see the parked deposit/no-show spec).
    const noShowCount = await this.prisma.booking.count({
      where: { orgId, clientId: id, status: 'NO_SHOW' },
    });
    return { ...client, noShowCount };
  }

  /**
   * «Как в YClients»: the client beside a booking — how many visits, who did what, what was sold and
   * what was paid. Asked for by the studio on 17.11.
   *
   * BALANCE IS NOT DEBT. Debt (`/reports/debtors`) counts READY/DELIVERED orders only and stays that
   * way — /today and the dashboard ring people by it. Balance answers a different question: everything
   * we have billed this person versus everything they have brought in, REGARDLESS OF ORDER STATUS. The
   * studio leaves most orders in NEW, and a regular with 42 unpaid NEW orders read «долг 3 900 ₽» on a
   * card that should have said almost two hundred thousand.
   *
   * A visit is an order: it is the only row that says a car was actually worked on. Its date is the
   * earliest booking's start when there is one (the day the client came), else the order's own creation.
   *
   * `paid` adds invoice payments: a company pays by invoice, never on the order, and leaving those out
   * would show every company as owing its whole history.
   */
  async overview(orgId: string, id: string) {
    await this.getOne(orgId, id);
    const [orders, invoicePaid] = await Promise.all([
      this.prisma.order.findMany({
        where: { orgId, clientId: id },
        select: {
          id: true,
          status: true,
          settlement: true,
          createdAt: true,
          discountAmount: true,
          bonusRedeemed: true,
          bookings: { select: { startsAt: true } },
          master: { select: { name: true } },
          payments: { where: ACTIVE_PAYMENT, select: { amount: true } },
          items: {
            orderBy: { id: 'asc' },
            select: {
              price: true,
              qty: true,
              service: { select: { name: true } },
              master: { select: { name: true } },
              masters: { orderBy: { createdAt: 'asc' }, select: { user: { select: { name: true } } } },
            },
          },
        },
      }),
      this.prisma.payment.aggregate({ where: { orgId, invoice: { clientId: id } }, _sum: { amount: true } }),
    ]);

    const zero = new Prisma.Decimal(0);
    let sold = zero;
    let redeemed = zero;
    let paid = invoicePaid._sum.amount ?? zero;
    const visits = orders.map((o) => {
      const { total } = orderTotals(o.items, o.discountAmount);
      const orderPaid = o.payments.reduce((s, p) => s.add(p.amount), zero);
      sold = sold.add(total);
      redeemed = redeemed.add(o.bonusRedeemed);
      paid = paid.add(orderPaid);
      // Who did the work — per line, by the precedence payroll uses (`participantsOf`): the line's
      // participants, else the line's master, else the order's. The order default is NOT a performer of
      // lines handed to someone else; unioning it in would credit a visit to a person who never touched it.
      const masters = new Set<string>();
      for (const it of o.items) {
        if (it.masters.length > 0) for (const m of it.masters) masters.add(m.user.name);
        else if (it.master) masters.add(it.master.name);
        else if (o.master) masters.add(o.master.name);
      }
      if (o.items.length === 0 && o.master) masters.add(o.master.name);
      // The visit's date is its earliest booking (a visit can hold several), else the order's creation.
      const starts = o.bookings.map((b) => b.startsAt).filter((s): s is Date => s !== null);
      return {
        orderId: o.id,
        at: starts.length ? new Date(Math.min(...starts.map((s) => s.getTime()))) : o.createdAt,
        createdAt: o.createdAt,
        status: o.status,
        settlement: o.settlement,
        services: o.items.map((it) => it.service.name),
        masters: [...masters],
        total: total.toFixed(2),
        paid: orderPaid.toFixed(2),
        bonusRedeemed: o.bonusRedeemed,
      };
    });
    visits.sort((a, b) => b.at.getTime() - a.at.getTime() || b.createdAt.getTime() - a.createdAt.getTime());

    return {
      visits: visits.length,
      firstVisitAt: visits.at(-1)?.at.toISOString() ?? null,
      lastVisitAt: visits[0]?.at.toISOString() ?? null,
      sold: sold.toFixed(2),
      paid: paid.toFixed(2),
      balance: paid.add(redeemed).sub(sold).toFixed(2),
      ...(redeemed.gt(0) && { bonusRedeemed: redeemed.toFixed(2) }),
      recent: visits.slice(0, OVERVIEW_RECENT).map((v) => ({
        orderId: v.orderId,
        at: v.at.toISOString(),
        status: v.status,
        settlement: v.settlement,
        services: v.services,
        masters: v.masters,
        total: v.total,
        paid: v.paid,
        ...(v.bonusRedeemed.gt(0) && { bonusRedeemed: v.bonusRedeemed.toFixed(2) }),
      })),
    };
  }

  create(orgId: string, dto: CreateClientDto) {
    return this.prisma.client.create({ data: { ...dto, orgId, phone: this.cleanPhone(dto.phone) } });
  }

  async update(orgId: string, id: string, dto: UpdateClientDto) {
    await this.getOne(orgId, id);
    return this.prisma.client.update({
      where: { id },
      // Normalise a blank phone to NULL so multiple phone-less clients don't collide on the
      // @@unique([orgId, phone]) constraint (Postgres keeps NULLs distinct, empty strings not).
      data: { ...dto, ...(dto.phone !== undefined ? { phone: this.cleanPhone(dto.phone) } : {}) },
    });
  }

  /** Empty/whitespace phone => NULL (distinct under the unique constraint); otherwise trimmed. */
  private cleanPhone(phone?: string | null): string | null {
    const trimmed = phone?.trim();
    return trimmed ? trimmed : null;
  }
}
