'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useSearchParams } from 'next/navigation';
import { ZapisApp, type BookingProps, type PhoneToolsProps } from '../../(zapis)/zapis/zapis-app';
import { nativeControls, type RequestContact } from './telegram-native';

// The route group's afterInteractive script can finish before or after hydration.
function onScriptLoad(check: () => void) {
  document.addEventListener('load', check, true);
  return () => document.removeEventListener('load', check, true);
}
function loadedSdk() {
  return window.Telegram?.WebApp ? window.Telegram : null;
}

async function readPhone(initData: string, signal: AbortSignal): Promise<string | null> {
  const res = await fetch('/m/api/contact', {
    method: 'POST',
    headers: { 'X-Telegram-Init-Data': initData },
    cache: 'no-store',
    signal,
  });
  if (!res.ok) throw new Error('Contact unavailable');
  const { phone } = await res.json();
  return typeof phone === 'string' && /^\+7\d{10}$/.test(phone) ? phone : null;
}

function TelegramContact({ requestContact, initData, prefill, onPhone }: PhoneToolsProps & { requestContact?: RequestContact; initData: string }) {
  const active = useRef<AbortController | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [hint, setHint] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    active.current = controller;
    if (prefill) {
      void readPhone(initData, controller.signal).then((phone) => {
        if (phone && !controller.signal.aborted) onPhone(phone, 'prefill');
      }).catch(() => { /* Manual entry stays available. */ });
    }
    return () => {
      controller.abort();
      active.current = null;
    };
  }, [initData, prefill, onPhone]);

  function manual() {
    setWaiting(false);
    setHint('Введите номер вручную.');
  }

  async function fillSharedPhone(signal: AbortSignal) {
    // The SDK reports consent. The bot's contact update can commit shortly afterwards.
    // Only the guarded endpoint can tell us a phone; never use the SDK callback's contact data.
    try {
      for (const delay of [0, 350, 900, 1600]) {
        if (delay) await new Promise((resolve) => window.setTimeout(resolve, delay));
        if (signal.aborted) return;
        const phone = await readPhone(initData, signal);
        if (signal.aborted) return;
        if (phone) {
          onPhone(phone, 'share');
          return;
        }
      }
    } catch { /* A failed lookup is not consent to use an unverified number. */ }
    if (!signal.aborted) manual();
  }

  function share() {
    const signal = active.current?.signal;
    if (!requestContact || !signal || waiting) return;
    setWaiting(true);
    setHint('');
    try {
      requestContact((granted) => {
        if (signal.aborted) return;
        if (granted) void fillSharedPhone(signal);
        else manual();
      }, signal);
    } catch {
      manual();
    }
  }

  if (!requestContact) return null;
  return (
    <>
      <button type="button" className="z-text" onClick={share} disabled={waiting}>
        {waiting ? 'Ждём номер из Telegram…' : 'Поделиться номером из Telegram'}
      </button>
      <span role="status" className="z-quiet">{hint}</span>
    </>
  );
}

export function MiniApp(props: BookingProps) {
  const sdk = useSyncExternalStore<Window['Telegram'] | null>(onScriptLoad, loadedSdk, () => undefined);
  const step = useSearchParams().get('step');
  const [entry] = useState(() => {
    const launch = typeof window !== 'undefined' ? new URLSearchParams(window.location.hash.slice(1)) : null;
    const reopen = !!launch && !launch.get('tgWebAppData') && window.history.state?.telegramBooking === true;
    return { launch, reopen };
  });
  const { app, initData, requestContact, back } = useMemo(
    () => nativeControls(entry.reopen ? undefined : sdk ?? undefined, entry.launch),
    [sdk, entry],
  );
  useLayoutEffect(() => {
    // Next creates a new history entry for each step. Mark those entries, including the first,
    // without retaining credentials. A direct browser visit has its own unmarked entry.
    if (initData && (!window.history.state?.telegramBooking || window.location.hash)) {
      window.history.replaceState({ ...window.history.state, telegramBooking: true }, '', window.location.pathname + window.location.search);
    }
  }, [initData, step]);
  useEffect(() => {
    app?.ready?.();
    app?.expand?.();
  }, [app]);
  // The server cannot inspect browser history. Mount the interactive form only after that check;
  // notably, a reloaded ?step=3 must not normalize itself into a fresh public /m.
  if (sdk === undefined || entry.reopen) {
    return <div className="z-app"><main className="z-screen">
      {entry.reopen && sdk !== undefined
        ? <h1>Откройте «Записаться» в боте ещё раз</h1>
        : <p role="status">Открываем запись…</p>}
    </main></div>;
  }
  return <ZapisApp {...props} initData={initData} nativeBack={back}
    phoneTools={initData ? (field) => <TelegramContact requestContact={requestContact} initData={initData} {...field} /> : undefined} />;
}
