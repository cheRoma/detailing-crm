import 'server-only';
import { apiGet } from './api';

/** The owner's Telegram onboarding link. Throws (ApiError) if Telegram linking isn't configured. */
export const getTelegramLink = () => apiGet<{ url: string }>('/telegram/link');
