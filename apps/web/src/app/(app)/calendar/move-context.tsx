'use client';

import { createContext, useContext } from 'react';

/**
 * Как карточка в сетке узнаёт, кому сообщить о переносе. Близнец `resize-context.tsx`, и по той же
 * причине: сетку рендерит СЕРВЕРНАЯ страница и отдаёт готовым элементом внутрь клиентского
 * `BookingLayer`, а функцию через эту границу не передать.
 *
 * `colId` — это `data-col-id` колонки, куда целится курсор: в виде по постам пост, в виде по
 * мастерам мастер. Что именно это значит, знает `BookingLayer` (он один видит `slotAttr`), а
 * карточке знать не нужно — она сообщает, куда попала, а не что это.
 *
 * `null` — «двигать нельзя»: так календарь мастера и любой другой неинтерактивный показ получают
 * сетку без жеста, ничего не отключая отдельно.
 */
export type MoveBooking = (bookingId: string, colId: string, startMin: number) => void;

const MoveContext = createContext<MoveBooking | null>(null);

export const MoveProvider = MoveContext.Provider;

export const useMoveBooking = (): MoveBooking | null => useContext(MoveContext);
