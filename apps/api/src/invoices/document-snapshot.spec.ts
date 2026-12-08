import { InternalServerErrorException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  InvoiceDocumentSnapshot,
  byVehicleOf,
  documentSnapshotForSending,
  missingRequisites,
  parseDocumentSnapshot,
} from './document-snapshot';

const issuer = {
  legalName: 'Тестовая студия',
  inn: '000000000000',
  kpp: null,
  ogrn: '000000000000000',
  legalAddress: 'Тестовый адрес',
  bankName: 'Тестовый банк',
  bankAccount: '00000000000000000000',
  bankBik: '000000000',
  bankCorrAccount: '11111111111111111111',
  directorName: 'Тестовый руководитель',
};

const buyer = {
  companyLegalName: 'Тестовый заказчик',
  companyInn: '0000000000',
  companyKpp: '000000000',
  companyLegalAddress: 'Адрес заказчика',
};

/** One vehicle's row, as `byVehicleOf` renders it — the shape the paper's «Работы» table is printed from. */
const byVehicle = [
  { vehicleId: 'veh_1', make: 'Kia', model: 'K5', plate: 'А123ВС', count: 2, services: ['Мойка', 'Полировка'], total: '6000.00' },
];

/** The round trip is the contract: what the writer stores, the reader must accept unchanged. */
describe('document snapshot', () => {
  describe('parseDocumentSnapshot', () => {
    it('accepts a snapshot this module wrote', () => {
      const written = documentSnapshotForSending(issuer, buyer, 'Ромашка', byVehicle);
      // Through JSON, the way Postgres will actually hand it back.
      const stored = JSON.parse(JSON.stringify(written)) as Prisma.JsonValue;

      const parsed = parseDocumentSnapshot(stored);
      expect(parsed).toEqual(written);
      expect(parsed.issuer.bankAccount).toBe('00000000000000000000');
      expect(parsed.buyer.companyLegalName).toBe('Тестовый заказчик');
      // A blank optional survives as null rather than vanishing.
      expect(parsed.issuer.kpp).toBeNull();
      // The work survives the round trip too — the half that used to be read live at print time.
      expect(parsed.byVehicle).toEqual(byVehicle);
    });

    /**
     * The reason `v` exists. A v4 snapshot is a different shape; handing it back as if it were v3 is
     * how a bank account silently becomes `undefined` and prints as an empty line on a real invoice.
     */
    it('refuses a future version rather than guessing at its shape', () => {
      const v4 = { v: 4, issuer, buyer, byVehicle } as unknown as Prisma.JsonValue;
      expect(() => parseDocumentSnapshot(v4)).toThrow(InternalServerErrorException);
      expect(() => parseDocumentSnapshot(v4)).toThrow('версия 4');
    });

    /**
     * v2 — the shape before ОГРН joined the issuer — IS tolerated, unlike v1. The difference is not
     * taste: v2 shipped and ran on the stand, so an invoice sent yesterday can carry it, and refusing
     * would mean a document already in someone's folder stops printing. It is read forward with the
     * one field it predates left null, which is exactly what it meant: no ОГРН was recorded.
     */
    it('reads a v2 snapshot forward — ОГРН simply was not recorded then', () => {
      const { ogrn: _dropped, ...issuerV2 } = issuer;
      const v2 = { v: 2, issuer: issuerV2, buyer, byVehicle } as unknown as Prisma.JsonValue;

      const parsed = parseDocumentSnapshot(v2);
      expect(parsed.issuer.ogrn).toBeNull();
      // Everything it DID record survives untouched — this is a read-forward, not a reset.
      expect(parsed.issuer.bankAccount).toBe('00000000000000000000');
      expect(parsed.byVehicle).toEqual(byVehicle);
    });

    /**
     * v1 — the requisites-only shape this column briefly held on an unreleased branch — is refused, not
     * tolerated. No row anywhere ever carried it (dev, test and the stand were all counted at zero
     * invoices before the bump), so accepting it would be a reader for data that cannot exist; and if
     * one somehow did, it has no `byVehicle`, so «tolerance» means printing an invoice with an empty
     * «Работы» table. Refusing says so out loud instead.
     */
    it('refuses the v1 requisites-only shape — it has no work to print', () => {
      const v1 = { v: 1, issuer, buyer } as unknown as Prisma.JsonValue;
      expect(() => parseDocumentSnapshot(v1)).toThrow(InternalServerErrorException);
      expect(() => parseDocumentSnapshot(v1)).toThrow('версия 1');
    });

    // The message is the artefact: it surfaces verbatim on a 500 (see the doc comment on
    // `parseDocumentSnapshot`), so it must read as a sentence Славик can read — not
    // `String(undefined)` glued into Russian prose.
    it('refuses a snapshot with no version at all, in a sentence a human can read', () => {
      const unversioned = { issuer, buyer, byVehicle } as unknown as Prisma.JsonValue;
      expect(() => parseDocumentSnapshot(unversioned)).toThrow(InternalServerErrorException);
      try {
        parseDocumentSnapshot(unversioned);
        throw new Error('expected parseDocumentSnapshot to throw');
      } catch (e) {
        expect((e as InternalServerErrorException).message).toBe('Снимок счёта сохранён без версии.');
        expect((e as InternalServerErrorException).message).not.toMatch(/undefined/);
      }
    });

    it.each([
      ['null', null],
      ['a string', 'Тестовый заказчик'],
      ['a number', 42],
      ['an array', [{ v: 2 }]],
    ])('refuses garbage: %s', (_label, value) => {
      expect(() => parseDocumentSnapshot(value as Prisma.JsonValue)).toThrow(InternalServerErrorException);
    });

    it.each([
      ['no issuer', { v: 2, buyer, byVehicle }],
      ['no buyer', { v: 2, issuer, byVehicle }],
      ['a null issuer', { v: 2, issuer: null, buyer, byVehicle }],
      // The «Работы» table is as load-bearing as the bank account: absent, it prints as «В счёте нет
      // ни одной машины» on a document the buyer is being asked to pay.
      ['no byVehicle', { v: 2, issuer, buyer }],
      ['a byVehicle that is not a list', { v: 2, issuer, buyer, byVehicle: {} }],
    ])('refuses a v2 snapshot missing a part: %s', (_label, value) => {
      expect(() => parseDocumentSnapshot(value as unknown as Prisma.JsonValue)).toThrow(InternalServerErrorException);
    });

    // Every message reaches the owner, not a log file — a 500 carries it too (see the doc comment on
    // `parseDocumentSnapshot`: status and text are independent axes).
    it('speaks Russian when it refuses', () => {
      const messages = [null, { v: 3, issuer, buyer }, { v: 2, issuer }, { v: 2, issuer, buyer }].map((v) => {
        try {
          parseDocumentSnapshot(v as unknown as Prisma.JsonValue);
          return '';
        } catch (e) {
          return (e as InternalServerErrorException).message;
        }
      });
      for (const m of messages) expect(m).toMatch(/[а-яё]/i);
    });
  });

  /**
   * The ONE grouping behind both the frozen copy and a draft's live preview. Its arithmetic is money's:
   * `Prisma.Decimal` in, a 2-decimal string out — never a float.
   */
  describe('byVehicleOf', () => {
    const line = (vehicle: { id: string; make: string; model: string; plate: string | null }, amount: string, services: string[]) => ({
      amount: new Prisma.Decimal(amount),
      order: { vehicle, items: services.map((name) => ({ service: { name } })) },
    });
    const camry = { id: 'veh_camry', make: 'Toyota', model: 'Camry', plate: 'А123ВС' };
    const vesta = { id: 'veh_vesta', make: 'Lada', model: 'Vesta', plate: null };

    it('groups a vehicle\'s visits into one row, counting them and summing the money', () => {
      expect(byVehicleOf([line(camry, '1000.00', ['Мойка']), line(camry, '2500.50', ['Полировка']), line(vesta, '300.00', ['Мойка'])])).toEqual([
        { vehicleId: 'veh_camry', make: 'Toyota', model: 'Camry', plate: 'А123ВС', count: 2, services: ['Мойка', 'Полировка'], total: '3500.50' },
        { vehicleId: 'veh_vesta', make: 'Lada', model: 'Vesta', plate: null, count: 1, services: ['Мойка'], total: '300.00' },
      ]);
    });

    // A car with no plate is ordinary (a new car on transit plates) — null, not '', and not dropped.
    it('keeps a missing plate as null', () => {
      expect(byVehicleOf([line(vesta, '300.00', ['Мойка'])])[0].plate).toBeNull();
    });

    it('has nothing to say about an invoice with no lines', () => {
      expect(byVehicleOf([])).toEqual([]);
    });
  });

  describe('missingRequisites', () => {
    it('is empty when both sides are complete', () => {
      expect(missingRequisites(issuer, buyer, 'Ромашка')).toEqual([]);
    });

    // The same sentences `documentSnapshotForSending` throws with, minus the wrapper and the final
    // period — this is the list a DRAFT preview shows before Славик presses «Отправить», so it has to
    // read as the same refusal he would get if he pressed it now.
    it('names every missing field, on both sides, and where to fill it in', () => {
      expect(
        missingRequisites({ ...issuer, legalName: null, bankBik: null }, { ...buyer, companyInn: null }, 'Ромашка'),
      ).toEqual([
        'не заполнены реквизиты студии (юридическое название, БИК банка) — заполни их в разделе «Настройки»',
        'не заполнены реквизиты покупателя «Ромашка» (ИНН) — заполни их в карточке клиента',
      ]);
    });
  });

  describe('documentSnapshotForSending', () => {
    it('stamps the version and keeps the buyer\'s CRM name out of the document', () => {
      const snapshot: InvoiceDocumentSnapshot = documentSnapshotForSending(issuer, buyer, 'Ромашка', byVehicle);
      expect(snapshot.v).toBe(3);
      // «Ромашка» is our shorthand for finding him, not a requisite — the document names him by his
      // legal name. It is passed in only so the refusal below can say whose card to open.
      expect(JSON.stringify(snapshot)).not.toContain('"Ромашка"');
    });

    it('freezes the work exactly as handed to it — the names are Славик\'s, not ours to police', () => {
      expect(documentSnapshotForSending(issuer, buyer, 'Ромашка', byVehicle).byVehicle).toEqual(byVehicle);
    });

    it('names every missing field, on both sides, and where to fill it in', () => {
      expect(() =>
        documentSnapshotForSending(
          { ...issuer, legalName: null, bankBik: null },
          { ...buyer, companyInn: null },
          'Ромашка',
          byVehicle,
        ),
      ).toThrow(
        'Счёт нельзя выставить: не заполнены реквизиты студии (юридическое название, БИК банка) — ' +
          'заполни их в разделе «Настройки»; не заполнены реквизиты покупателя «Ромашка» (ИНН) — ' +
          'заполни их в карточке клиента.',
      );
    });

    it('does not require the optional half — an ИП has no КПП and never will', () => {
      expect(() =>
        documentSnapshotForSending(
          { ...issuer, kpp: null, legalAddress: null, bankCorrAccount: null, directorName: null, bankName: null },
          { ...buyer, companyKpp: null, companyLegalAddress: null },
          'Ромашка',
          byVehicle,
        ),
      ).not.toThrow();
    });
  });
});
