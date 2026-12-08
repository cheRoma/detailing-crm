import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { badRequestWithCode } from '../common/coded-exception';
import { COMMON_CODES } from '../common/common-error-codes';
import { findReplay, idempotencyRequest, pruneExpired, recordOutcome } from '../common/idempotency';
import { PrismaService } from '../prisma/prisma.service';
import { bonusExpiry, moscowDay, projectBalance } from './loyalty-balance';
import { debitLots, enabledFor } from './loyalty-ledger';
import { AdjustLoyaltyDto, LoyaltyTermsDto } from './loyalty.dto';

type Tx = Prisma.TransactionClient;

async function readClient(tx: Tx, orgId: string, id: string) {
  const client = await tx.client.findFirst({
    where: { orgId, id }, select: {
      type: true, loyaltyMode: true, loyaltyDiscountPct: true, fullBonusRedemption: true, org: { select: { loyaltyStartedAt: true } },
    },
  });
  if (!client) throw new NotFoundException('Клиент не найден');
  return client;
}

async function lockClient(tx: Tx, orgId: string, id: string) {
  await tx.$queryRaw`SELECT id FROM clients WHERE org_id = ${orgId} AND id = ${id} FOR NO KEY UPDATE`;
}

function readEntries(tx: Tx, orgId: string, clientId: string) {
  return tx.loyaltyEntry.findMany({
    where: { orgId, clientId }, orderBy: { id: 'asc' },
    include: { actor: { select: { name: true } } },
  });
}

type Entries = Awaited<ReturnType<typeof readEntries>>;
function history(rows: Entries) {
  type Row = Entries[number];
  const grouped = new Map<string, { first: Row; amount: Prisma.Decimal }>();
  for (const row of rows) {
    const existing = grouped.get(row.operationId);
    if (existing) existing.amount = existing.amount.add(row.amount);
    else grouped.set(row.operationId, { first: row, amount: row.amount });
  }
  return [...grouped.values()].reverse().map(({ first, amount }) => ({
    id: first.operationId, kind: first.kind, date: first.createdAt.toISOString(), amount: amount.toFixed(2),
    reason: first.reason, orderId: first.orderId, authorName: first.actor?.name ?? null,
  }));
}

function creditExpiry(value: string | undefined, at: Date) {
  if (value === undefined) return bonusExpiry(at);
  const date = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== value || value < moscowDay(at)) {
    throw new BadRequestException('Укажите действительный срок бонусов, не раньше сегодняшнего дня');
  }
  return date;
}

@Injectable()
export class LoyaltyService {
  constructor(private readonly prisma: PrismaService) {}

  get(orgId: string, id: string) {
    return this.prisma.$transaction(async tx => {
      const client = await readClient(tx, orgId, id);
      const now = new Date();
      const enabled = enabledFor(client, client.org, now);
      const rows = enabled ? await readEntries(tx, orgId, id) : [];
      const balance = projectBalance(rows, now);
      return {
        enabled, mode: client.loyaltyMode, discountPct: client.loyaltyDiscountPct, fullRedemption: client.fullBonusRedemption,
        available: balance.available.toFixed(2), nextExpiry: balance.nextExpiry, history: history(rows),
      };
    }, { isolationLevel: 'RepeatableRead' });
  }

  setTerms(orgId: string, id: string, dto: LoyaltyTermsDto) {
    return this.prisma.$transaction(async tx => {
      await lockClient(tx, orgId, id);
      const client = await readClient(tx, orgId, id);
      const now = new Date();
      if (!enabledFor(client, client.org, now)) throw new ConflictException('Программа для клиента не действует');
      if ((dto.mode === 'DISCOUNT' && dto.fullRedemption) || (dto.mode === 'BONUS' && dto.discountPct)) {
        throw new BadRequestException('Выберите один вариант: бонусы или постоянную скидку');
      }
      if (client.loyaltyMode === 'BONUS' && dto.mode === 'DISCOUNT') {
        const { available } = projectBalance(await readEntries(tx, orgId, id), now);
        if (available.gt(0)) throw new ConflictException(`Сначала используйте остаток бонусов: ${available.toFixed(2)}`);
      }
      await tx.client.update({
        where: { id, orgId }, data: {
          loyaltyMode: dto.mode, loyaltyDiscountPct: dto.mode === 'DISCOUNT' ? dto.discountPct : 0,
          fullBonusRedemption: dto.mode === 'BONUS' ? dto.fullRedemption : false,
        },
      });
      return { mode: dto.mode };
    });
  }

  async adjust(orgId: string, id: string, userId: string, dto: AdjustLoyaltyDto, key: string | undefined) {
    const idem = idempotencyRequest({ orgId, userId, target: id, scope: 'clients.loyalty.adjust' }, key, dto);
    if (!idem) throw badRequestWithCode('Idempotency-Key required', COMMON_CODES.IDEMPOTENCY_KEY_REQUIRED);
    const prior = await findReplay(this.prisma, idem);
    if (prior) return prior.result;

    const result = await this.prisma.$transaction(async tx => {
      await lockClient(tx, orgId, id);
      const replay = await findReplay(tx, idem);
      if (replay) return replay.result;
      const client = await readClient(tx, orgId, id);
      const now = new Date();
      if (!enabledFor(client, client.org, now) || client.loyaltyMode !== 'BONUS') {
        throw new ConflictException('У клиента не включена бонусная программа');
      }
      const amount = new Prisma.Decimal(dto.amount);
      const reason = dto.reason.trim();
      if (!amount.gt(0) || !reason) throw new BadRequestException('Укажите положительную сумму и причину операции');
      let operationId: string;
      if (dto.kind === 'CREDIT') {
        const credit = await tx.loyaltyEntry.create({
          data: { orgId, clientId: id, actorId: userId, kind: dto.kind, reason, amount, expiresOn: creditExpiry(dto.expiresOn, now), createdAt: now },
          select: { operationId: true },
        });
        operationId = credit.operationId;
      } else {
        if (dto.expiresOn !== undefined) throw new BadRequestException('Срок указывается при начислении бонусов');
        const balance = projectBalance(await readEntries(tx, orgId, id), now);
        if (amount.gt(balance.available)) throw new ConflictException(`Доступно бонусов: ${balance.available.toFixed(2)}`);
        operationId = await debitLots(tx, orgId, id, 'DEBIT', userId, null, reason, now, balance.allocate(amount));
      }
      const response = { id: operationId };
      await recordOutcome(tx, idem, response);
      return response;
    });
    await pruneExpired(this.prisma, orgId);
    return result;
  }
}
