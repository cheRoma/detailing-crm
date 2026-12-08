import { InspectionSection } from '@prisma/client';

/**
 * The inspection checklist. A tenant-level config point per the council's verdict — but there is one
 * tenant, so it is a constant until there is a second. Kept in its own file so that promoting it to
 * a table is a change of source, not a change of shape.
 */
export const ZONES: Record<InspectionSection, readonly string[]> = {
  BODY: [
    'front_bumper',
    'rear_bumper',
    'hood',
    'roof',
    'trunk_lid',
    'front_left_fender',
    'front_right_fender',
    'rear_left_fender',
    'rear_right_fender',
    'front_left_door',
    'front_right_door',
    'rear_left_door',
    'rear_right_door',
    'windshield',
    'rear_window',
    'left_mirror',
    'right_mirror',
    'wheels',
  ],
  INTERIOR: [
    'dashboard',
    'steering_wheel',
    'front_left_seat',
    'front_right_seat',
    'rear_seat',
    'ceiling',
    'carpet',
    'door_cards',
    'trunk_lining',
  ],
} as const;

export const DEFECT_KINDS = ['scratch', 'dent', 'chip', 'crack', 'rust', 'stain', 'tear', 'burn'] as const;
export type DefectKind = (typeof DEFECT_KINDS)[number];

/** What the client reads on the shared act. The keys are our vocabulary; these are his. */
export const SECTION_LABELS: Record<InspectionSection, string> = {
  BODY: 'Кузов',
  INTERIOR: 'Салон',
};

export const ZONE_LABELS: Record<string, string> = {
  front_bumper: 'Передний бампер',
  rear_bumper: 'Задний бампер',
  hood: 'Капот',
  roof: 'Крыша',
  trunk_lid: 'Крышка багажника',
  front_left_fender: 'Переднее левое крыло',
  front_right_fender: 'Переднее правое крыло',
  rear_left_fender: 'Заднее левое крыло',
  rear_right_fender: 'Заднее правое крыло',
  front_left_door: 'Передняя левая дверь',
  front_right_door: 'Передняя правая дверь',
  rear_left_door: 'Задняя левая дверь',
  rear_right_door: 'Задняя правая дверь',
  windshield: 'Лобовое стекло',
  rear_window: 'Заднее стекло',
  left_mirror: 'Левое зеркало',
  right_mirror: 'Правое зеркало',
  wheels: 'Колёсные диски',
  dashboard: 'Передняя панель',
  steering_wheel: 'Руль',
  front_left_seat: 'Переднее левое сиденье',
  front_right_seat: 'Переднее правое сиденье',
  rear_seat: 'Заднее сиденье',
  ceiling: 'Потолок',
  carpet: 'Ковровое покрытие',
  door_cards: 'Обшивка дверей',
  trunk_lining: 'Обшивка багажника',
};

export const DEFECT_KIND_LABELS: Record<string, string> = {
  scratch: 'Царапина',
  dent: 'Вмятина',
  chip: 'Скол',
  crack: 'Трещина',
  rust: 'Коррозия',
  stain: 'Пятно',
  tear: 'Разрыв',
  burn: 'Прожог',
};

/**
 * Never invent a label: an unknown key is shown verbatim, so a gap is visible rather than silent.
 *
 * `hasOwn`, not `dict[key] ?? key` — the latter answers `constructor` and `__proto__` from
 * Object.prototype and would print a function body onto a legal document.
 */
export const labelFor = (dict: Record<string, string>, key: string): string =>
  Object.hasOwn(dict, key) ? dict[key] : key;

/**
 * Served to the frontend so it never keeps a second copy of a vocabulary this file validates.
 * Built from the very constants `isKnownZone` and `isKnownDefectKind` check against, so the list the
 * admin can pick from and the list the API accepts cannot disagree.
 */
export function inspectionVocabulary() {
  const options = (values: readonly string[], labels: Record<string, string>) =>
    values.map((value) => ({ value, label: labelFor(labels, value) }));

  return {
    sections: (Object.keys(ZONES) as InspectionSection[]).map((value) => ({
      value,
      label: SECTION_LABELS[value],
      zones: options(ZONES[value], ZONE_LABELS),
    })),
    defectKinds: options(DEFECT_KINDS, DEFECT_KIND_LABELS),
  };
}

export function isKnownZone(section: InspectionSection, zone: string): boolean {
  return ZONES[section].includes(zone);
}

export function isKnownDefectKind(kind: string): kind is DefectKind {
  return (DEFECT_KINDS as readonly string[]).includes(kind);
}
