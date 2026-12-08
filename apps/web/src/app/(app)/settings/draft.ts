import type { InvoiceIssuerRequisites } from '@/lib/invoices';

/**
 * Split out of `actions.ts` for one reason only: a `'use server'` file may export ONLY async
 * functions (Next enforces this at build time — see the review fix this constant belongs to, in
 * `actions.ts`'s long comment on `updateStudioRequisites`), so the cookie NAME both that file and
 * `page.tsx` need to agree on cannot live there as a plain `export const`. This file carries no
 * directive and no side effects — just the two facts the stash's writer and its reader both need.
 */
export const DRAFT_COOKIE = 'crm_settings_draft';

// Long enough for Славик to read the refusal and fix the one field it names without racing a timer;
// short enough that a draft never outlives the mistake it was for. Not a security boundary (the value
// is nine legal-identity fields he is about to save anyway, not a secret) — just a leash on how long a
// half-finished edit can survive past the request it belonged to, on a cookie no other request writes.
export const DRAFT_TTL_SECONDS = 300;

export type StudioRequisitesDraft = Partial<InvoiceIssuerRequisites>;
