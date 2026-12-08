import { installedModules } from '../installed-modules';
import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { BranchesService } from '../branches/branches.service';
import { UpdateSettingsDto } from './dto/update-settings.dto';
import { StudioRequisitesDto } from './dto/studio-requisites.dto';
import { badRequestWithCode } from '../common/coded-exception';
import { PAYROLL_CODES } from './payroll-error-codes';
import { DEFAULT_HOURS, validateHours } from '../bookings/studio-hours';

/**
 * Studio-as-issuer requisites. These live on `Org`, not `OrgSettings` — see the block comment on
 * `update()` for why — but `GET/PATCH /settings` is where the owner reads and writes them, so every
 * read here re-selects exactly this set and merges it into the flat settings object.
 *
 * Typed as `Record<keyof StudioRequisitesDto, true>` on purpose, not `as const`: add a field to
 * `StudioRequisitesDto` and forget it here, and `tsc` fails with `TS2741: Property '<field>' is
 * missing` — the compiler remembers even when a developer doesn't. (Verified: temporarily adding
 * `directorTitle?: string | null` to the DTO without adding it below reproduces exactly that error.)
 * `REQUISITES_FIELDS`, used to split an incoming DTO in `update()`, is derived from this object's own
 * keys rather than typed out a second time — one list, not the same nine names copy-pasted per site.
 *
 * Exported because `invoices/document-snapshot.ts` selects the issuer side of a sent invoice's
 * frozen snapshot with the very same object: the snapshot IS "whatever the owner filled in here", and
 * a second hand-written list of the nine names is how the form and the printed document drift apart.
 */
export const REQUISITES_SELECT: Record<keyof StudioRequisitesDto, true> = {
  legalName: true,
  inn: true,
  kpp: true,
  ogrn: true,
  legalAddress: true,
  bankName: true,
  bankAccount: true,
  bankBik: true,
  bankCorrAccount: true,
  directorName: true,
};

const REQUISITES_FIELDS = Object.keys(REQUISITES_SELECT) as (keyof StudioRequisitesDto)[];

@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly branches: BranchesService,
  ) {}

  /** Lazily create-and-return the org's settings row with defaults, merged with its requisites. */
  async get(orgId: string) {
    const [settings, org] = await Promise.all([
      this.prisma.orgSettings.upsert({ where: { orgId }, create: { orgId }, update: {} }),
      this.prisma.org.findUniqueOrThrow({ where: { id: orgId }, select: REQUISITES_SELECT }),
    ]);
    return { ...settings, ...org };
  }

  /**
   * Только реквизиты студии — то, что печатается в шапке документа. Отдельно от `get()`, потому что
   * у них РАЗНЫЕ права: общий объект настроек несёт выплаты, доли мастеров и политику актов (дело
   * владельца), а бумагу печатает админ, стоя у машины. `REQUISITES_SELECT` тот же, что у счёта —
   * второй список тех же имён и есть способ разойтись с печатным документом.
   */
  async requisites(orgId: string) {
    return this.prisma.org.findUniqueOrThrow({ where: { id: orgId }, select: REQUISITES_SELECT });
  }

  /**
   * The five vehicle-class dials on their own — everything the warehouse needs and nothing it does not.
   *
   * An admin enters the norms, so he must be able to see what a hand-over will actually take off the
   * shelf. He has no business knowing the payout cadence or the acceptance-act policy, and `get()` would
   * hand him both.
   */
  async vehicleFactors(orgId: string) {
    if (!installedModules().stock) throw new NotFoundException();
    const settings = await this.get(orgId);
    return {
      factorPassenger: settings.factorPassenger,
      factorCrossover: settings.factorCrossover,
      factorSuv: settings.factorSuv,
      factorPickup: settings.factorPickup,
      factorVan: settings.factorVan,
    };
  }

  /**
   * `UpdateSettingsDto` carries two unrelated things in one bag: the settings dials (payout
   * cadence, split rule, size factors, ...) that belong on `OrgSettings`, and the studio's legal
   * requisites (`StudioRequisitesDto`) that belong on `Org` — they are not a "setting" with a
   * default, they are the organization's legal identity (mirrors `Client` requisites for the
   * counterparty side, and is what Task 4 snapshots as `issuer:` on a sent invoice). Spreading the
   * whole DTO into `orgSettings.upsert` (the old code) would hand requisite fields to a model that
   * has no such columns — so the DTO is split here by `REQUISITES_FIELDS`, derived from
   * `REQUISITES_SELECT` (see its comment), not by hand-listing the nine names again.
   *
   * The `orgSettings.upsert` and `org.update` below run inside one interactive `$transaction`, so a
   * partial failure of either can't leave requisites saved while settings dials didn't move, or vice
   * versa — the money lesson in this repo about operations that snap a value early applies just as
   * much to "the bank account on file". That guarantee does NOT extend to the two `branches` calls
   * above: `assertCanDisable`/`ensureDefault` run before this transaction even opens (pre-existing —
   * not something this change touches), so a transaction failure after they've run can in principle
   * leave an orphaned default `Branch` behind. Out of scope here; noted so this comment doesn't
   * overclaim what the transaction covers.
   */
  async update(orgId: string, dto: UpdateSettingsDto) {
    const stockSettings = [dto.stockMode, dto.factorPassenger, dto.factorCrossover, dto.factorSuv, dto.factorPickup, dto.factorVan];
    if (!installedModules().stock && stockSettings.some(value => value !== undefined)) throw new NotFoundException();
    // Turning multi-branch off while a second branch still holds rows would hide those rows behind
    // a dimension the API no longer exposes. Force the operator to deactivate them first.
    if (dto.multiBranchEnabled === false) await this.branches.assertCanDisable(orgId);
    if (dto.multiBranchEnabled === true) await this.branches.ensureDefault(orgId);

    const requisites = {} as StudioRequisitesDto;
    const settingsDto = { ...dto } as Partial<UpdateSettingsDto>;
    for (const field of REQUISITES_FIELDS) {
      requisites[field] = dto[field];
      delete settingsDto[field];
    }

    return this.prisma.$transaction(async (tx) => {
      // Studio hours: the pair is valid or not only together, so check the FINAL values — what was sent over
      // what is stored (or the defaults, for a row not created yet). Read under this transaction, then write.
      if (dto.workDays !== undefined || dto.openMin !== undefined || dto.closeMin !== undefined) {
        // Two PATCHes (one moving open, one moving close) each valid against the old row could together leave
        // open >= close; serialize hour edits of one org so the second reads the first's commit.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`settings-hours:${orgId}`}))`;
        const stored = await tx.orgSettings.findUnique({ where: { orgId }, select: { workDays: true, openMin: true, closeMin: true } });
        const base = stored ?? DEFAULT_HOURS;
        const reason = validateHours({
          workDays: dto.workDays ?? base.workDays,
          openMin: dto.openMin ?? base.openMin,
          closeMin: dto.closeMin ?? base.closeMin,
        });
        if (reason) throw badRequestWithCode(reason, PAYROLL_CODES.SETTINGS_HOURS_INVALID);
      }
      const settings = await tx.orgSettings.upsert({
        where: { orgId },
        create: { orgId, ...settingsDto },
        update: { ...settingsDto },
      });
      const org = await tx.org.update({ where: { id: orgId }, data: requisites, select: REQUISITES_SELECT });
      return { ...settings, ...org };
    });
  }
}
