'use client';

import { createContext, useContext } from 'react';

/**
 * Как карточка в сетке узнаёт, кому сообщить о растягивании.
 *
 * Через контекст, а не пропом: сетку рендерит СЕРВЕРНАЯ страница и передаёт готовым элементом внутрь
 * клиентского `BookingLayer`, а функцию через эту границу не передать. Контекст ставит клиентский
 * слой, читает клиентская карточка, и серверу об этом знать не нужно.
 *
 * `null` — «растягивать нельзя»: так календарь мастера и любой другой неинтерактивный показ получают
 * сетку без ручек, ничего не отключая отдельно.
 */
export type ResizeBooking = (bookingId: string, endMin: number, seenStartsAt: string, seenEndsAt: string) => void;

const ResizeContext = createContext<ResizeBooking | null>(null);

export const ResizeProvider = ResizeContext.Provider;

export const useResizeBooking = (): ResizeBooking | null => useContext(ResizeContext);
