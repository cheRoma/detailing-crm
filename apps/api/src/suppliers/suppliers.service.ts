import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateSupplierDto, UpdateSupplierDto } from './dto/supplier.dto';
import { CreateLegalEntityDto, UpdateLegalEntityDto } from './dto/legal-entity.dto';
import { CreateSupplierPaymentDto } from './dto/supplier-payment.dto';
import { notFoundWithCode } from '../common/coded-exception';
import { SUPPLIER_CODES } from './supplier-error-codes';

@Injectable()
export class SuppliersService {
  constructor(private readonly prisma: PrismaService) {}

  list(orgId: string, q?: string) {
    return this.prisma.supplier.findMany({
      where: {
        orgId,
        ...(q ? { OR: [{ name: { contains: q, mode: 'insensitive' } }, { phone: { contains: q } }] } : {}),
      },
      include: { legalEntities: true },
      orderBy: { name: 'asc' },
      take: 100,
    });
  }

  async getOwned(orgId: string, id: string) {
    const supplier = await this.prisma.supplier.findFirst({ where: { id, orgId }, include: { legalEntities: true } });
    if (!supplier) throw notFoundWithCode('Not Found', SUPPLIER_CODES.NOT_FOUND);
    return supplier;
  }

  create(orgId: string, dto: CreateSupplierDto) {
    return this.prisma.supplier.create({ data: { ...dto, orgId }, include: { legalEntities: true } });
  }

  async update(orgId: string, id: string, dto: UpdateSupplierDto) {
    await this.getOwned(orgId, id);
    return this.prisma.supplier.update({ where: { id }, data: dto, include: { legalEntities: true } });
  }

  async addLegalEntity(orgId: string, supplierId: string, dto: CreateLegalEntityDto) {
    await this.getOwned(orgId, supplierId);
    return this.prisma.supplierLegalEntity.create({ data: { ...dto, orgId, supplierId } });
  }

  async updateLegalEntity(orgId: string, supplierId: string, leId: string, dto: UpdateLegalEntityDto) {
    const le = await this.prisma.supplierLegalEntity.findFirst({ where: { id: leId, supplierId, orgId } });
    if (!le) throw notFoundWithCode('Not Found', SUPPLIER_CODES.LEGAL_ENTITY_NOT_FOUND);
    return this.prisma.supplierLegalEntity.update({ where: { id: leId }, data: dto });
  }

  /**
   * Append-only AP balance: Σ(what the invoices said) − Σ payments. No lock (append-only).
   *
   * It reads `amount` — the LINE TOTAL as billed — and not `qty × unitPrice`, and the difference is not
   * academic. «5 бутылок по 1 000 ₽» is 5 000 ₽; the bottle holds 0,75 л, so the stored per-litre price
   * is 1333,33 (two decimals, that is the column), and multiplying back out yields 4 999,99. A kopeck
   * short, on every purchase, compounding — and this balance is precisely the number that has to agree
   * with the supplier's own paperwork.
   *
   * `qty × unitPrice` remains the fallback for rows written before the column existed: packs did not
   * exist then, so for those rows the product IS exact.
   */
  async balance(orgId: string, supplierId: string): Promise<Prisma.Decimal> {
    const [purchases, payments] = await Promise.all([
      this.prisma.stockMove.findMany({
        // Scope by material.orgId as defense-in-depth (consistent with the hasUnattributed count):
        // a future mis-stamped move can't cross-contaminate another org's balance.
        where: { supplierId, type: { in: ['IN', 'INTAKE_CORRECTION'] }, material: { orgId } },
        select: { qty: true, unitPrice: true, amount: true },
      }),
      this.prisma.supplierPayment.findMany({ where: { orgId, supplierId }, select: { amount: true } }),
    ]);
    const purchased = purchases.reduce(
      (s, m) => s.add(m.amount ?? m.qty.mul(m.unitPrice)),
      new Prisma.Decimal(0),
    );
    const paid = payments.reduce((s, p) => s.add(p.amount), new Prisma.Decimal(0));
    return purchased.sub(paid);
  }

  async getDetail(orgId: string, id: string) {
    const supplier = await this.getOwned(orgId, id);
    const [balance, hasUnattributed, recentPurchases, recentPayments] = await Promise.all([
      this.balance(orgId, id),
      this.prisma.stockMove.count({ where: { type: 'IN', supplierId: null, material: { orgId } } }),
      this.prisma.stockMove.findMany({
        where: { supplierId: id, type: { in: ['IN', 'INTAKE_CORRECTION'] } },
        include: { material: { select: { name: true, unit: true } }, legalEntity: { select: { legalName: true } } },
        orderBy: { createdAt: 'desc' },
        take: 50,
      }),
      this.prisma.supplierPayment.findMany({ where: { orgId, supplierId: id }, orderBy: { paidAt: 'desc' }, take: 50 }),
    ]);
    return {
      ...supplier,
      balance: balance.toFixed(2),
      hasUnattributedPurchases: hasUnattributed > 0,
      recentPurchases,
      recentPayments,
    };
  }

  async addPayment(orgId: string, supplierId: string, dto: CreateSupplierPaymentDto) {
    await this.getOwned(orgId, supplierId);
    // Append-only, no lock. Unique (orgId, idempotencyKey) defeats double-submit (P2002 → 409).
    return this.prisma.supplierPayment.create({
      data: {
        orgId,
        supplierId,
        amount: new Prisma.Decimal(dto.amount),
        method: dto.method,
        idempotencyKey: dto.idempotencyKey,
        note: dto.note,
      },
    });
  }
}
