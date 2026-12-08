import 'server-only';
import { apiGet } from './api';

/**
 * The slice of the API this screen draws. Hand-written on purpose: a generated client would drag in
 * every endpoint and every field, and the act screen would still only use these.
 *
 * The inspection vocabulary is NOT written here. It is fetched from `/acts/vocabulary`, because the
 * API validates it: a second copy on this side is a dictionary that drifts, and the first symptom is
 * a 400 the admin did nothing to deserve.
 */

export type ActKind = 'INTAKE' | 'ADDENDUM' | 'HANDBACK';
export type Section = 'BODY' | 'INTERIOR';

export interface Defect {
  id: string;
  section: Section;
  zone: string;
  kind: string;
  note: string | null;
}

export interface Act {
  id: string;
  orderId: string;
  kind: ActKind;
  version: number;
  sections: Section[];
  contentHash: string | null;
  finalizedAt: string | null;
  signedAt: string | null;
  signatureMediaId: string | null;
  clientRefused: boolean;
  refusedAt: string | null;
  sentAt: string | null;
  shareToken: string;
  shareRevokedAt: string | null;
  createdAt: string;
  lines: Array<{ serviceName: string; price: string; qty: number; position: number }>;
  defects: Defect[];
}

export interface ActList {
  acts: Act[];
  /** The X-Trail: the work changed after the client agreed to it. */
  consentStale: boolean;
  consentActId: string | null;
}

export interface OrderSummary {
  id: string;
  status: 'NEW' | 'IN_PROGRESS' | 'READY' | 'DELIVERED';
  discountAmount: string;
  client: { name: string; phone: string | null };
  vehicle: { make: string; model: string | null; plate: string | null };
  items: Array<{ id: string; price: string; qty: number; service: { id: string; name: string } }>;
}

export interface Option {
  value: string;
  label: string;
}

export interface Vocabulary {
  sections: Array<Option & { zones: Option[] }>;
  defectKinds: Option[];
}

export const listActs = (orderId: string) => apiGet<ActList>(`/orders/${orderId}/acts`);
export const getOrder = (orderId: string) => apiGet<OrderSummary>(`/orders/${orderId}`);
export const getVocabulary = () => apiGet<Vocabulary>('/acts/vocabulary');

/** A finalized act is frozen; only its outcome can still be recorded. */
export const isDraft = (act: Act) => act.finalizedAt === null;

export const KIND_LABELS: Record<ActKind, string> = {
  INTAKE: 'Акт приёма',
  ADDENDUM: 'Доп-согласование',
  HANDBACK: 'Акт выдачи',
};

export function labelOf(options: Option[], value: string): string {
  return options.find((o) => o.value === value)?.label ?? value;
}
