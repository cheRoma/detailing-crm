// Spam guard: unhandled requests already sitting in the admin's inbox. Every path that files a
// REQUEST (bot dialog, structured Mini App booking) enforces the same ceiling. Split into its own
// file (rather than living in dialog.service.ts) so BookingsService can import it without a
// circular dependency — dialog.service.ts already imports BookingsService.
export const MAX_OPEN_REQUESTS = 3;
