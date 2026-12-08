import { brand } from '@/lib/brand';
import type { Viewport } from 'next';
import localFont from 'next/font/local';
import { Suspense, type ComponentType } from 'react';
import { publicGet, ZAPIS_SLUG } from '@/lib/public-api';
import { publicLinks } from '@/lib/public-urls';
import { ZapisApp, type ZapisCatalog, type BookingProps } from './zapis-app';
import './zapis.css';

const head = localFont({ src: '../../fonts/unbounded.woff2', weight: '200 900', variable: '--z-head', display: 'swap' });
const body = localFont({ src: '../../fonts/manrope.woff2', weight: '200 800', variable: '--z-body', display: 'swap' });
const mono = localFont({ src: '../../fonts/jetbrains-mono.woff2', weight: '100 800', variable: '--z-mono', display: 'swap' });

export const bookingViewport: Viewport = { themeColor: '#000000', width: 'device-width', initialScale: 1, viewportFit: 'cover' };

export async function BookingPage({ App = ZapisApp }: { App?: ComponentType<BookingProps> }) {
  const catalog = await publicGet<ZapisCatalog>(`/public/${ZAPIS_SLUG}/booking-catalog`).catch(() => null);
  const { policyUrl, signatureUrl } = publicLinks();
  return (
    <div className={`zapis ${head.variable} ${body.variable} ${mono.variable}`}>
      <Suspense>
        <App studio={{ name: brand().name, address: process.env.STUDIO_ADDRESS?.trim() || '' }} catalog={catalog} phone={process.env.STUDIO_PHONE ?? ''} links={{ policyUrl, signatureUrl }} />
      </Suspense>
    </div>
  );
}
