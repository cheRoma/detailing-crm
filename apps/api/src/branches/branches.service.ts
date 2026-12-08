import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateBranchDto, UpdateBranchDto } from './dto/branch.dto';
import { badRequestWithCode, conflictWithCode, notFoundWithCode } from '../common/coded-exception';
import { BRANCH_CODES } from './branch-error-codes';

/** Reads/writes run either on the pooled client or inside a caller's transaction. */
type Db = PrismaService | Prisma.TransactionClient;

@Injectable()
export class BranchesService {
  constructor(private readonly prisma: PrismaService) {}

  /** Capability flag. Absent settings row ⇒ off (the schema default). */
  async isEnabled(orgId: string): Promise<boolean> {
    const settings = await this.prisma.orgSettings.findUnique({ where: { orgId } });
    return settings?.multiBranchEnabled ?? false;
  }

  /**
   * The org's default branch, created on first use. Orgs predating the migration got theirs in the
   * backfill; orgs created afterwards (and every test fixture) get it here.
   * The partial unique index makes a concurrent double-create fail loudly, so we re-read on P2002
   * instead of racing.
   */
  async ensureDefault(orgId: string, db: Db = this.prisma) {
    const existing = await db.branch.findFirst({ where: { orgId, isDefault: true } });
    if (existing) return existing;
    try {
      return await db.branch.create({
        data: { orgId, name: 'Основной филиал', isDefault: true },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const won = await db.branch.findFirst({ where: { orgId, isDefault: true } });
        if (won) return won;
      }
      throw e;
    }
  }

  async list(orgId: string) {
    await this.ensureDefault(orgId);
    return this.prisma.branch.findMany({ where: { orgId }, orderBy: [{ isDefault: 'desc' }, { name: 'asc' }] });
  }

  async create(orgId: string, dto: CreateBranchDto) {
    if (!(await this.isEnabled(orgId))) {
      throw conflictWithCode('Multi-branch is disabled — enable it in settings first', BRANCH_CODES.MULTI_BRANCH_DISABLED);
    }
    await this.ensureDefault(orgId); // a second branch is meaningless without the first
    return this.prisma.branch.create({ data: { orgId, name: dto.name, address: dto.address } });
  }

  async update(orgId: string, id: string, dto: UpdateBranchDto) {
    const branch = await this.prisma.branch.findFirst({ where: { id, orgId } });
    if (!branch) throw notFoundWithCode('Not Found', BRANCH_CODES.NOT_FOUND);
    if (branch.isDefault && dto.active === false) {
      throw conflictWithCode('The default branch cannot be deactivated', BRANCH_CODES.DEFAULT_CANNOT_DEACTIVATE);
    }
    // Reactivating a non-default branch is `create` by another name: it puts a second live branch
    // back into an org whose flag is off. Without this, assertCanDisable is trivially bypassed —
    // enable, create B, deactivate B, disable, then PATCH B back to active.
    if (!branch.isDefault && dto.active === true && !(await this.isEnabled(orgId))) {
      throw conflictWithCode('Multi-branch is disabled — enable it in settings first', BRANCH_CODES.MULTI_BRANCH_DISABLED);
    }
    return this.prisma.branch.update({ where: { id }, data: dto });
  }

  /**
   * Which branch a new operational row belongs to.
   * Flag off ⇒ always the default (a caller-supplied id is ignored, not rejected: it may simply be
   * echoed back by a client that does not know the flag is off).
   * Flag on ⇒ the id must be given, belong to this org, and be active.
   */
  async resolveForWrite(orgId: string, branchId?: string | null): Promise<string> {
    if (!(await this.isEnabled(orgId))) {
      const def = await this.ensureDefault(orgId);
      return def.id;
    }
    if (!branchId) throw badRequestWithCode('branchId is required when multi-branch is enabled', BRANCH_CODES.BRANCH_ID_REQUIRED);
    return (await this.assertUsable(orgId, branchId)).id;
  }

  /** Branch exists in this org and can still take new rows. */
  async assertUsable(orgId: string, branchId: string, db: Db = this.prisma) {
    const branch = await db.branch.findFirst({ where: { id: branchId, orgId } });
    if (!branch) throw notFoundWithCode('Branch not found', BRANCH_CODES.NOT_FOUND);
    if (!branch.active) throw conflictWithCode('Branch is inactive', BRANCH_CODES.INACTIVE);
    return branch;
  }

  /**
   * `?branchId=` is only meaningful with the flag on. With it off the caller is asking to slice by a
   * dimension that does not exist yet — a 400 says so, rather than silently returning everything.
   */
  async assertQueryAllowed(orgId: string, branchId?: string) {
    if (branchId && !(await this.isEnabled(orgId))) {
      throw badRequestWithCode('branchId filter requires multi-branch to be enabled', BRANCH_CODES.FILTER_NEEDS_MULTI_BRANCH);
    }
  }

  /** Guards the settings toggle: turning multi-branch off must not hide rows of a second branch. */
  async assertCanDisable(orgId: string) {
    const active = await this.prisma.branch.count({ where: { orgId, active: true } });
    if (active > 1) {
      throw conflictWithCode('Deactivate the extra branches before disabling multi-branch', BRANCH_CODES.EXTRA_BRANCHES_ACTIVE);
    }
  }
}
