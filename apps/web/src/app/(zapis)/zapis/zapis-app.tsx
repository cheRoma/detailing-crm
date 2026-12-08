'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { VEHICLE_CLASSES } from '@/lib/service-types';
import type { VehicleClass } from '@/lib/references';
import { shorterAlternatives } from '@/lib/zapis-suggest';
import { formatPhone, icsFor, rub } from '@/lib/zapis-input';
import { AttemptKeys } from '@/lib/attempt-key';
import { addDays, isoToMoscowSlot, moscowToday } from '@/lib/format';
import { EMPTY_PLATE, PlateField, plateForBooking, type PlateDrafts } from './plate-field';

/** What `GET /public/:slug/booking-catalog` returns. Prices are decimal strings; `null` — no price for that class. */
export interface ZapisService {
  id: string;
  name: string;
  category: string | null;
  durationMin: number;
  description: string | null;
  popular: boolean;
  mode: 'INSTANT' | 'REQUEST';
  openPrice: boolean;
  priceFrom: string | null;
  prices: Record<VehicleClass, string | null>;
}
export type ZapisWeekday = 'MON' | 'TUE' | 'WED' | 'THU' | 'FRI' | 'SAT' | 'SUN';
/** Studio hours: minutes from midnight and the days of the week the studio works. */
export interface ZapisHours {
  openMin: number;
  closeMin: number;
  workDays: ZapisWeekday[];
}
export interface ZapisCatalog {
  classes: VehicleClass[];
  services: ZapisService[];
  /** Absent only if the API predates studio hours — then every day and the old 10–21 window apply. */
  hours?: ZapisHours;
}

type Part = 'MORNING' | 'DAY' | 'EVENING';
type Done = {
  mode: 'INSTANT' | 'REQUEST';
  startsAt?: string;
  endsAt?: string;
  day?: string;
  part?: Part;
  service: { name: string; durationMin: number };
  price: string | null;
  openPrice: boolean;
  priceFrom: string | null;
};
type Avail = Array<{ day: string; slots: string[] }>;

type Studio = { name: string; address: string };
const TZ = 'Europe/Moscow';
const STEP_LABELS = ['Машина', 'Услуга', 'Время', 'Контакты'];
const PART_LABELS: Record<Part, string> = { MORNING: 'утро', DAY: 'день', EVENING: 'вечер' };
/** Short names for the category strip (approved mockup 26.11); a category not listed here shows its own name. */
const CATEGORY_SHORT: Record<string, string> = { 'Мойка авто': 'Мойка', Автостекла: 'Стёкла', Оклейка: 'Плёнка' };
const OTHER_CATEGORY = 'Другие услуги';
const WEEKDAY_KEYS: ZapisWeekday[] = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const DEFAULT_HOURS: ZapisHours = { openMin: 600, closeMin: 1260, workDays: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'] };
const EASE_OUT = 'cubic-bezier(.23,1,.32,1)';
/** Day `YYYY-MM-DD` is already a Moscow calendar date, so its weekday is read off the date itself (UTC noon). */
const isWorkDay = (hours: ZapisHours, day: string) => hours.workDays.includes(WEEKDAY_KEYS[dayDate(day).getUTCDay()]);
const hourText = (min: number) => (min % 60 === 0 ? String(min / 60) : `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`);
/**
 * Morning open–13, day 13–17, evening 17–close, cut by the studio hours; a part with no time left is dropped.
 * The same rule as `partWindow` in the API (`bookings/online-booking.ts`) — change one, change both.
 */
function partsFor(hours: ZapisHours, afterMinute: number) {
  const cuts: Array<{ key: Part; label: string; from: number; to: number }> = [
    { key: 'MORNING', label: 'Утро', from: 0, to: 13 * 60 },
    { key: 'DAY', label: 'День', from: 13 * 60, to: 17 * 60 },
    { key: 'EVENING', label: 'Вечер', from: 17 * 60, to: 24 * 60 },
  ];
  return cuts
    .map((c) => ({ key: c.key, label: c.label, from: Math.max(c.from, hours.openMin), to: Math.min(c.to, hours.closeMin) }))
    .filter((c) => c.to > c.from && c.to > afterMinute)
    .map((c) => ({ key: c.key, label: c.label, hours: `${hourText(c.from)}–${hourText(c.to)}` }));
}
const IMG: Record<VehicleClass, string> = {
  PASSENGER: '/zapis/passenger.webp',
  CROSSOVER: '/zapis/crossover.webp',
  SUV: '/zapis/suv.webp',
  PICKUP: '/zapis/pickup.webp',
  VAN: '/zapis/van.webp',
};
const classOf = (k: VehicleClass) => VEHICLE_CLASSES.find((c) => c.key === k)!;

const dayDate = (day: string) => new Date(`${day}T12:00:00Z`);
const dayFmt = (day: string, opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('ru-RU', { ...opts, timeZone: 'UTC' }).format(dayDate(day));
const dayLabel = (day: string, today = moscowToday()) => {
  const date = dayFmt(day, { day: 'numeric', month: 'long' });
  if (day === today) return 'сегодня, ' + date;
  if (day === addDays(today, 1)) return 'завтра, ' + date;
  return dayFmt(day, { weekday: 'short', day: 'numeric', month: 'long' });
};
const hhmm = (iso: string) => new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: TZ }).format(new Date(iso));
const dayOfIso = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(iso));
const duration = (min: number) => (min % 60 === 0 ? `${min / 60} ч` : min > 60 ? `${Math.floor(min / 60)} ч ${min % 60} мин` : `${min} мин`);

function priceText(s: ZapisService, cls: VehicleClass): string | null {
  if (s.openPrice) return s.priceFrom ? `от ${rub(s.priceFrom)}` : null;
  const p = s.prices[cls];
  return p ? (s.mode === 'REQUEST' ? `от ${rub(p)}` : rub(p)) : null;
}
const priceOrAsk = (s: ZapisService, cls: VehicleClass) => priceText(s, cls) ?? 'По согласованию';

/** Motion only for pointer users who did not ask for less of it; keyboard and history navigation stay immediate. */
const motionAllowed = () =>
  typeof window !== 'undefined' &&
  document.documentElement.dataset.zInput === 'pointer' &&
  !window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function Chevron() {
  return (
    <svg className="z-chev" viewBox="0 0 16 16" aria-hidden="true">
      <path d="m6 3 5 5-5 5" />
    </svg>
  );
}


export interface BookingProps {
  studio: Studio;
  catalog: ZapisCatalog | null;
  phone: string;
  links: { policyUrl: string; signatureUrl: string };
}
export interface PhoneToolsProps {
  prefill: boolean;
  onPhone: (phone: string, source: 'prefill' | 'share') => void;
}

export interface NativeBackButton {
  show(): void;
  hide(): void;
  onClick(handler: () => void): void;
  offClick(handler: () => void): void;
}

export function ZapisApp({ studio, catalog, phone: studioPhone, links, initData, phoneTools, nativeBack }: BookingProps & {
  initData?: string;
  phoneTools?: (props: PhoneToolsProps) => ReactNode;
  nativeBack?: NativeBackButton;
}) {
  const router = useRouter();
  const path = usePathname();
  const stepUrl = useCallback((n: number) => n === 0 ? path : `${path}?step=${n}`, [path]);
  const params = useSearchParams();
  const [cls, setCls] = useState<VehicleClass | null>(null);
  const [svcId, setSvcId] = useState<string | null>(null);
  const [day, setDay] = useState(moscowToday);
  const [clock, setClock] = useState(Date.now);
  const [clockOffset, setClockOffset] = useState(0);
  const [slot, setSlot] = useState<string | null>(null);
  const [part, setPart] = useState<Part | null>(null);
  const [comment, setComment] = useState('');
  const [avail, setAvail] = useState<Avail | null>(null);
  const [availError, setAvailError] = useState(false);
  // Availability of the shorter services we may suggest, by service id — the same route as the chosen one's.
  const [altAvail, setAltAvail] = useState<Record<string, Avail>>({});
  const [availTry, setAvailTry] = useState(0);
  const [timeError, setTimeError] = useState('');
  const [name, setName] = useState('');
  // null = untouched; "+7 " can also mean the visitor deliberately cleared the input.
  const [phone, setPhone] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{ name?: string; phone?: string }>({});
  const acceptPhone = useCallback((raw: string, source: 'prefill' | 'share') => {
    setPhone((current) => current === null || (current === '+7 ' && source === 'share') ? formatPhone(raw).display : current);
    setFieldErrors((errors) => ({ ...errors, phone: undefined }));
  }, []);
  const [carName, setCarName] = useState('');
  const [plate, setPlate] = useState<PlateDrafts>(EMPTY_PLATE);
  const [website, setWebsite] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [alternatives, setAlternatives] = useState<string[]>([]);
  const [done, setDone] = useState<Done | null>(null);
  const [category, setCategory] = useState(0);

  const svc = useMemo(() => catalog?.services.find((s) => s.id === svcId) ?? null, [catalog, svcId]);
  const instant = svc?.mode === 'INSTANT';

  // ---- Steps and the browser history -------------------------------------------------------------------------
  // The step is the URL (`?step=`), pushed through Next's router: the phone's own «Назад» goes back a step instead
  // of leaving the page, and Next keeps owning the history (hand-made pushState fought its popstate handler).
  // A step whose prerequisites are gone (a reload mid-way) falls back to the last step it can show.
  const asked = Number(params.get('step') ?? 0) || 0;
  const step =
    done && asked >= 3
      ? 4
      : asked >= 4
        ? svc ? 3 : cls ? 1 : 0
        : asked >= 2 && !svc
          ? cls ? 1 : 0
          : asked >= 1 && !cls
            ? 0
            : asked;

  // Our own picture of the history entries this page made: the step each one shows and where we stand. Going BACK
  // (the header arrow, «Изменить») revisits an existing entry with `history.go(-n)` instead of pushing a new one, so
  // the browser's own «Назад» afterwards never sends the visitor forward again (approved mockup, 26.11).
  const trail = useRef<number[]>([asked]);
  const at = useRef(0);
  const pending = useRef<{ kind: 'push' | 'replace' } | { kind: 'go'; index: number } | null>(null);
  const pendingSince = useRef(0);
  const lastAsked = useRef(asked);
  const isPending = () => pending.current !== null && Date.now() - pendingSince.current < 1500;
  const navigate = useCallback((p: NonNullable<typeof pending.current>) => {
    pending.current = p;
    pendingSince.current = Date.now();
  }, []);

  useLayoutEffect(() => {
    if (asked === lastAsked.current) return;
    lastAsked.current = asked;
    const p = isPending() ? pending.current : null;
    pending.current = null;
    if (p?.kind === 'push') {
      trail.current = [...trail.current.slice(0, at.current + 1), asked];
      at.current += 1;
    } else if (p?.kind === 'replace') {
      trail.current[at.current] = asked;
    } else if (p?.kind === 'go') {
      at.current = p.index;
    } else {
      // The browser's own back/forward: the nearest entry that shows this step, looking back first. An entry from
      // before a reload is unknown to us — the trail is left as it is.
      const t = trail.current;
      for (let d = 1; d < t.length; d += 1) {
        if (t[at.current - d] === asked) { at.current -= d; break; }
        if (t[at.current + d] === asked) { at.current += d; break; }
      }
    }
  }, [asked]);

  // The URL says a step we cannot show (a reload, or «Назад» past a finished booking): make it say what we show.
  useEffect(() => {
    if (step === asked || isPending()) return;
    navigate({ kind: 'replace' });
    router.replace(stepUrl(step), { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, asked, router, stepUrl]);

  const lastNav = useRef<'forward' | 'other'>('other');
  const go = useCallback(
    (next: number) => {
      if (isPending()) return;
      setError(null);
      setTimeError('');
      if (next < step) {
        lastNav.current = 'other';
        let index = -1;
        for (let i = at.current - 1; i >= 0; i -= 1) {
          if (trail.current[i] === next) { index = i; break; }
        }
        if (index >= 0) {
          navigate({ kind: 'go', index });
          window.history.go(index - at.current);
        } else {
          navigate({ kind: 'replace' });
          router.replace(stepUrl(next), { scroll: false });
        }
        return;
      }
      lastNav.current = 'forward';
      navigate({ kind: 'push' });
      router.push(stepUrl(next), { scroll: false });
    },
    [router, step, navigate, stepUrl],
  );

  useEffect(() => {
    if (!nativeBack) return;
    if (step < 1 || step > 3) {
      nativeBack.hide();
      return;
    }
    const back = () => go(step - 1);
    nativeBack.onClick(back);
    nativeBack.show();
    return () => {
      nativeBack.offClick(back);
      nativeBack.hide();
    };
  }, [nativeBack, step, go]);

  const sections = useRef<Array<HTMLElement | null>>([]);
  const screenMotion = useRef<Animation | null>(null);

  // Input modality on <html>: press feedback and screen motion are for pointer users; a key press stops any motion.
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.zInput = 'keyboard';
    const onPointer = () => { root.dataset.zInput = 'pointer'; };
    const onKey = () => { root.dataset.zInput = 'keyboard'; screenMotion.current?.cancel(); };
    document.addEventListener('pointerdown', onPointer, { capture: true, passive: true });
    document.addEventListener('keydown', onKey, true);
    const prevRestoration = history.scrollRestoration;
    history.scrollRestoration = 'manual';
    return () => {
      document.removeEventListener('pointerdown', onPointer, true);
      document.removeEventListener('keydown', onKey, true);
      delete root.dataset.zInput;
      history.scrollRestoration = prevRestoration;
    };
  }, []);

  // ---- Scroll, focus and motion on every step change ---------------------------------------------------------
  const navRef = useRef<HTMLElement | null>(null);
  const daysRef = useRef<HTMLDivElement | null>(null);
  const servicesView = useRef<{ y: number; navX: number } | null>(null);
  const stepRef = useRef(step);
  const shownStep = useRef(step);

  useLayoutEffect(() => {
    const prev = shownStep.current;
    stepRef.current = step;
    if (prev === step) return;
    shownStep.current = step;
    screenMotion.current?.cancel();
    const section = sections.current[step];
    let focusTarget: HTMLElement | null = section?.querySelector('h1') ?? null;
    if (step === 1 && prev > 1 && servicesView.current) {
      // Back to the services: the same place in the list, the same category, the same open descriptions.
      const v = servicesView.current;
      if (navRef.current) navRef.current.scrollLeft = v.navX;
      window.scrollTo({ top: v.y, behavior: 'instant' });
      focusTarget = section?.querySelector<HTMLElement>(`[data-service="${svcId}"]`) ?? focusTarget;
    } else {
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
    focusTarget?.focus({ preventScroll: true });
    if (lastNav.current === 'forward' && step > prev && section && motionAllowed()) {
      screenMotion.current = section.animate(
        [{ opacity: 0.65, transform: 'translateY(4px)' }, { opacity: 1, transform: 'translateY(0)' }],
        { duration: 170, easing: EASE_OUT },
      );
    }
    lastNav.current = 'other';
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs on the shown step only
  }, [step]);

  // ---- Services: category strip and scroll spy ---------------------------------------------------------------
  const offered = useMemo(() => (cls && catalog ? catalog.services.filter((s) => s.openPrice || s.prices[cls] !== null) : []), [catalog, cls]);
  const groups = useMemo(
    () =>
      offered.reduce<Array<{ name: string; items: ZapisService[] }>>((acc, s) => {
        const g = s.category ?? OTHER_CATEGORY;
        const found = acc.find((x) => x.name === g);
        if (found) found.items.push(s);
        else acc.push({ name: g, items: [s] });
        return acc;
      }, []),
    [offered],
  );
  const categoryRef = useRef(0);
  // A tapped category stays lit while the page sits where the tap put it — the last short group may never reach
  // the top, and the spy alone would light the one above it.
  const tapped = useRef<{ i: number; y: number } | null>(null);
  const categoryOffset = () => (navRef.current?.offsetHeight ?? 0) + 12;

  const showCategory = useCallback((i: number) => {
    categoryRef.current = i;
    setCategory(i);
    const nav = navRef.current;
    const button = nav?.querySelector<HTMLElement>(`[data-category="${i}"]`);
    if (!nav || !button) return;
    const r = button.getBoundingClientRect();
    const n = nav.getBoundingClientRect();
    const delta = r.left < n.left + 18 ? r.left - n.left - 18 : r.right > n.right - 18 ? r.right - n.right + 18 : 0;
    if (delta) nav.scrollBy({ left: delta, behavior: 'instant' });
  }, []);

  useEffect(() => {
    let queued = false;
    const onScroll = () => {
      if (stepRef.current !== 1 || queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        if (stepRef.current !== 1) return;
        servicesView.current = { y: window.scrollY, navX: navRef.current?.scrollLeft ?? 0 };
        if (tapped.current && Math.abs(window.scrollY - tapped.current.y) < 4) return;
        tapped.current = null;
        const count = document.querySelectorAll('[data-group]').length;
        let next = 0;
        for (let i = 0; i < count; i += 1) {
          const el = document.getElementById(`z-group-${i}`);
          if (el && el.getBoundingClientRect().top <= categoryOffset() + 2) next = i;
        }
        if (window.scrollY > 0 && window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2) next = count - 1;
        if (next !== categoryRef.current) showCategory(next);
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [showCategory]);

  const pickCategory = (i: number) => {
    const el = document.getElementById(`z-group-${i}`);
    if (!el) return;
    const top = Math.max(0, window.scrollY + el.getBoundingClientRect().top - categoryOffset());
    window.scrollTo({ top, behavior: 'instant' });
    tapped.current = { i, y: window.scrollY };
    showCategory(i);
    servicesView.current = { y: window.scrollY, navX: navRef.current?.scrollLeft ?? 0 };
  };

  // ---- Time --------------------------------------------------------------------------------------------------
  // Free slots for an INSTANT service — loaded each time its time step opens.
  useEffect(() => {
    if (step !== 2 || !svc || svc.mode !== 'INSTANT') return;
    let live = true;
    fetch(`/zapis/api/availability?serviceId=${encodeURIComponent(svc.id)}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(r)))
      .then((j: { days: Avail }) => {
        if (!live) return;
        setAvail(j.days);
        setAvailError(false);
        // A time carried over (a suggestion, or coming back from the contacts) may have been taken meanwhile.
        const kept = slot && j.days.some((d) => d.slots.includes(slot)) ? slot : null;
        setSlot(kept);
        if (kept) setDay(dayOfIso(kept));
        else if (!j.days.some((d) => d.day === day && d.slots.length)) {
          const first = j.days.find((d) => d.slots.length);
          if (first) setDay(first.day);
        }
      })
      .catch(() => live && setAvailError(true));
    return () => {
      live = false;
    };
    // `day` and `slot` are read once to settle the picker, not dependencies to refetch on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, svc, availTry]);

  const request = svc?.mode === 'REQUEST';
  useEffect(() => {
    if (!request) return;
    let timer: number;
    function tick() {
      window.clearTimeout(timer);
      const now = Date.now() + clockOffset;
      setClock(now);
      timer = window.setTimeout(tick, 60_000 - (now % 60_000));
    }
    tick();
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [request, clockOffset]);

  const { date: today, minutes } = isoToMoscowSlot(new Date(clock).toISOString());
  const days = useMemo(() => Array.from({ length: 14 }, (_, i) => addDays(today, i)), [today]);
  const hours = catalog?.hours ?? DEFAULT_HOURS;
  const canRequestDay = (d: string) => isWorkDay(hours, d) && (d > today || (d === today && minutes < hours.closeMin));
  const reqDay = canRequestDay(day) ? day : (days.find(canRequestDay) ?? day);
  const parts = partsFor(hours, reqDay === today ? minutes : -1);
  // A later default day must never inherit yesterday's selected part.
  const partOk = day === reqDay && parts.some((p) => p.key === part);
  const slotsOf = (d: string) => avail?.find((x) => x.day === d)?.slots ?? [];
  // Shorter same-category services to offer (named `shorter`: `alternatives` is the taken-slot list below).
  const shorter = useMemo(
    () => (svc && cls && svc.mode === 'INSTANT' && catalog ? shorterAlternatives(catalog.services, svc, cls) : []),
    [catalog, svc, cls],
  );
  // The chosen service has no time that day (or none in the whole window) — only then do we ask about the others.
  const altPending = shorter.some((a) => !(a.id in altAvail));
  const needAlt = step === 2 && !!avail && (avail.length === 0 || slotsOf(day).length === 0);

  useEffect(() => {
    if (!needAlt) return;
    const missing = shorter.filter((a) => !(a.id in altAvail));
    if (missing.length === 0) return;
    let live = true;
    void Promise.all(
      missing.map((a) =>
        fetch(`/zapis/api/availability?serviceId=${encodeURIComponent(a.id)}`)
          .then((r) => (r.ok ? r.json() : { days: [] }))
          .then((j: { days?: Avail }) => [a.id, j.days ?? []] as const)
          // A failed lookup just means no suggestion — the page still says «всё занято» and offers the phone.
          .catch(() => [a.id, []] as const),
      ),
    ).then((rows) => live && setAltAvail((prev) => ({ ...prev, ...Object.fromEntries(rows) })));
    return () => {
      live = false;
    };
  }, [needAlt, shorter, altAvail]);

  /** Per suggested service: the day to show (the picked day, or its own first free day when ours has none at all) and up to three starts. */
  const suggestions = !needAlt
    ? []
    : shorter
        .map((a) => {
          const adays = altAvail[a.id] ?? [];
          const on = avail && avail.length === 0 ? adays.find((d) => d.slots.length) : adays.find((d) => d.day === day);
          return on && on.slots.length ? { svc: a, day: on.day, slots: on.slots.slice(0, 3) } : null;
        })
        .filter((x): x is { svc: ZapisService; day: string; slots: string[] } => x !== null);

  function takeSuggestion(s: ZapisService, d: string, t: string) {
    // A different job for different money: switch, keep the time, let the visitor read the new price and go on.
    setSvcId(s.id);
    setDay(d);
    setSlot(t);
    setAvail(null);
    setAvailError(false);
    setTimeError('');
  }

  // The picked start counts only while the loaded availability still lists it (not while a refetch is pending).
  const slotOk = !!slot && !!avail && slotsOf(dayOfIso(slot)).includes(slot);
  const firstFree = avail?.find((d) => d.slots.length);

  // ---- Choices -----------------------------------------------------------------------------------------------
  function pickClass(k: VehicleClass) {
    if (k !== cls) {
      setSvcId(null);
      setSlot(null);
      setPart(null);
      setAvail(null);
      setAltAvail({});
      servicesView.current = null;
      tapped.current = null;
      categoryRef.current = 0;
      setCategory(0);
    }
    setCls(k);
    go(1);
  }
  function pickService(s: ZapisService) {
    // Where the list stood: coming back puts the visitor right here (and on this card).
    servicesView.current = { y: window.scrollY, navX: navRef.current?.scrollLeft ?? 0 };
    if (s.id !== svcId) {
      setSlot(null);
      setPart(null);
      setAvail(null);
      setAvailError(false);
      setAltAvail({});
    }
    setSvcId(s.id);
    go(2);
  }
  function continueToContacts() {
    if (instant ? !slotOk : !partOk) {
      setTimeError(instant ? 'Выберите время визита.' : 'Выберите удобную часть дня.');
      sections.current[2]?.querySelector<HTMLElement>('.z-times button')?.focus();
      return;
    }
    go(3);
  }

  // ---- Submit ------------------------------------------------------------------------------------------------
  const ph = formatPhone(phone ?? '');
  const inFlight = useRef(false);
  const attempts = useRef(new AttemptKeys<'telegram'>()).current;

  async function submit() {
    if (!svc || !cls || busy || inFlight.current) return;
    const errors = {
      name: name.trim().length > 1 ? undefined : 'Укажите имя.',
      phone: ph.canonical ? undefined : 'Введите телефон целиком.',
    };
    setFieldErrors(errors);
    if (errors.name || errors.phone) {
      document.getElementById(errors.name ? 'z-name' : 'z-phone')?.focus();
      return;
    }
    if (instant && !slot) {
      setError('Время больше не выбрано. Вернитесь к выбору времени.');
      return;
    }
    // The selected window may expire after a signed submission commits but before its reply arrives.
    // Let the API replay that attempt; a genuinely new request still gets its normal expiry check.
    if (!instant && !partOk && !(initData && part)) {
      setPart(null);
      go(2);
      setTimeError('Выберите новую дату или часть дня.');
      return;
    }
    // A ref as well as the state: two taps inside one frame both see `busy === false`.
    inFlight.current = true;
    setBusy(true);
    setError(null);
    setAlternatives([]);
    try {
      const body = {
        serviceId: svc.id,
        vehicleClass: cls,
        ...(instant ? { startsAt: slot } : { day, part }),
        name: name.trim(),
        phone: ph.canonical,
        carName: carName.trim() || undefined,
        plate: plateForBooking(plate),
        comment: comment.trim() || undefined,
        website,
      };
      const res = await fetch(initData ? '/m/api/book' : '/zapis/api/book', {
        method: 'POST',
        cache: 'no-store',
        headers: {
          'Content-Type': 'application/json',
          ...(initData ? { 'X-Telegram-Init-Data': initData, 'Idempotency-Key': attempts.keyFor('telegram', body) } : {}),
        },
        body: JSON.stringify(body),
      });
      const j = initData && res.ok ? await res.json() : await res.json().catch(() => ({}));
      if (res.ok) {
        if (initData) attempts.succeeded('telegram');
        setDone(j as Done);
        // The finished choice is spent: «Назад» from the confirmation lands on the service list, not on a prefilled,
        // enabled form one tap away from booking the same thing twice (Codex P2).
        setSlot(null);
        setPart(null);
        setComment('');
        setSvcId(null);
        // Replace, not push: «Назад» from the confirmation must not reopen a form that would book a second time.
        lastNav.current = 'forward';
        navigate({ kind: 'replace' });
        router.replace(stepUrl(4), { scroll: false });
        return;
      }
      if (initData && res.status === 401) {
        setError('Сеанс Telegram закончился. Откройте «Записаться» в боте ещё раз.');
      } else if (j.code === 'BOOKINGS_ONLINE_PART_EXPIRED') {
        if (typeof j.serverNow === 'number') {
          setClockOffset(j.serverNow - Date.now());
          setClock(j.serverNow);
        }
        setPart(null);
        go(2);
        setTimeError(j.message);
      } else if (j.code === 'BOOKINGS_SLOT_TAKEN') {
        setAlternatives(Array.isArray(j.alternatives) ? j.alternatives : []);
        setError(Array.isArray(j.alternatives) && j.alternatives.length ? 'Это время только что заняли. Выберите другое:' : 'Это время только что заняли.');
      } else if (j.code === 'BOOKINGS_ONLINE_LIMIT' || j.code === 'BOOKINGS_ONLINE_DAY_CLOSED' || j.code === 'BOOKINGS_ONLINE_PART_CLOSED' || j.code === 'BOOKINGS_ONLINE_CLASS_UNAVAILABLE' || res.status === 429) {
        setError(res.status === 429 ? 'Слишком много попыток подряд. Подождите минуту.' : j.message);
      } else {
        setError('Не получилось записаться. Проверьте связь и попробуйте ещё раз.');
      }
    } catch {
      setError('Нет связи. Проверьте интернет и попробуйте ещё раз.');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  function restart() {
    setDone(null);
    setCls(null);
    servicesView.current = null;
    go(0);
  }

  // ---- Class hint dialog -------------------------------------------------------------------------------------
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const dialogMotion = useRef<Animation | null>(null);
  const dialogOpener = useRef<HTMLElement | null>(null);
  const backdropDown = useRef(false);
  const openClassHelp = (e: React.MouseEvent<HTMLButtonElement>) => {
    const d = dialogRef.current;
    if (!d) return;
    dialogOpener.current = e.currentTarget;
    dialogMotion.current?.cancel();
    d.removeAttribute('data-closing');
    d.showModal();
    if (motionAllowed()) {
      dialogMotion.current = d.animate([{ opacity: 0.6, transform: 'translateY(24px)' }, { opacity: 1, transform: 'translateY(0)' }], { duration: 220, easing: EASE_OUT });
    }
  };
  const closeClassHelp = () => {
    const d = dialogRef.current;
    if (!d || !d.open || d.hasAttribute('data-closing')) return;
    dialogMotion.current?.cancel();
    if (!motionAllowed()) {
      d.close();
      return;
    }
    const style = getComputedStyle(d);
    d.setAttribute('data-closing', '');
    // Keep the native modal in the top layer until the exit finishes, Safari included.
    const m = d.animate([{ opacity: style.opacity, transform: style.transform }, { opacity: 0, transform: 'translateY(16px)' }], { duration: 140, easing: EASE_OUT, fill: 'forwards' });
    dialogMotion.current = m;
    m.finished.then(() => { if (dialogMotion.current === m) d.close(); }).catch(() => {});
  };
  const outside = (d: HTMLDialogElement, x: number, y: number) => {
    const r = d.getBoundingClientRect();
    return x < r.left || x > r.right || y < r.top || y > r.bottom;
  };

  // ---- Render ------------------------------------------------------------------------------------------------
  if (!catalog || catalog.services.length === 0) {
    return (
      <div className="z-app">
        <Header studio={studio} showBack={false} onBack={() => {}} />
        <main>
          <section className="z-screen">
            <h1>Онлайн-запись скоро заработает. Пока — по телефону.</h1>
            {studioPhone && <a className="z-primary" href={`tel:${studioPhone}`}>Позвонить в студию <span aria-hidden="true">→</span></a>}
          </section>
        </main>
      </div>
    );
  }

  const whenText = instant
    ? slot ? `${dayLabel(dayOfIso(slot))} · ${hhmm(slot)}` : ''
    : part && partOk ? `${dayLabel(day, today)} · ${PART_LABELS[part]}` : '';
  const summary = (withTime: boolean) =>
    svc && cls ? (
      <div className="z-summary">
        <div className="z-summary-main">
          <strong>{svc.name}</strong>
          <span className="z-price">{priceOrAsk(svc, cls)}</span>
        </div>
        <div className="z-summary-meta">
          <span>{classOf(cls).label} · {duration(svc.durationMin)}</span>
          <button className="z-text" type="button" onClick={() => go(1)}>Изменить</button>
        </div>
        {withTime && (
          <div className="z-summary-when">
            <span>{whenText || 'Время ещё не выбрано'}</span>
            <button type="button" className="z-text" onClick={() => go(2)}>Изменить</button>
          </div>
        )}
      </div>
    ) : null;

  const slotsToday = instant ? slotsOf(day) : [];
  const timeGroups = (
    [
      ['Утро', slotsToday.filter((t) => hhmm(t) < '13:00')],
      ['День', slotsToday.filter((t) => hhmm(t) >= '13:00' && hhmm(t) < '17:00')],
      ['Вечер', slotsToday.filter((t) => hhmm(t) >= '17:00')],
    ] as Array<[string, string[]]>
  ).filter(([, items]) => items.length);
  const selected = instant ? slotOk : partOk;
  const calDay = instant ? day : reqDay;

  return (
    <div className="z-app" data-step={step}>
      <Header studio={studio} showBack={step > 0 && step < 4} onBack={() => go(step - 1)} />
      <div className="z-progress" aria-hidden="true">
        {[0, 1, 2, 3].map((i) => <i key={i} className={i <= Math.min(step, 3) ? 'on' : ''} />)}
      </div>
      <nav className="z-steps" aria-label="Этапы записи">
        {STEP_LABELS.map((l, i) => <span key={l} aria-current={i === Math.min(step, 3) ? 'step' : undefined}>{l}</span>)}
      </nav>

      <main>
        {/* Every step stays mounted and is only hidden: coming back keeps the open descriptions and the list. */}
        <section className="z-screen" hidden={step !== 0} ref={(el) => { sections.current[0] = el; }} aria-labelledby="z-title-0">
          <h1 id="z-title-0" tabIndex={-1}>Какая у вас машина?</h1>
          <p className="z-intro">Покажем стоимость для вашего класса.</p>
          <div className="z-cars">
            {catalog.classes.map((k, i) => (
              <button key={k} type="button" className="z-car" aria-pressed={cls === k} onClick={() => pickClass(k)}>
                <span className="z-car-image">
                  {/* eslint-disable-next-line @next/next/no-img-element -- 18 KB webp render; next/image adds nothing here */}
                  <img src={IMG[k]} alt="" width={126} height={76} loading={i < 3 ? 'eager' : 'lazy'} />
                </span>
                <span className="z-car-copy">
                  <strong>{classOf(k).label}</strong>
                  <small>{classOf(k).hint}</small>
                </span>
                <Chevron />
              </button>
            ))}
          </div>
          <button className="z-text z-class-help" type="button" onClick={openClassHelp}>
            <span className="z-qmark" aria-hidden="true">?</span>Не уверены в классе?
          </button>
          <p className="z-quiet">Выберите машину, чтобы перейти к услугам.</p>
        </section>

        {cls && (
          <section className="z-screen" hidden={step !== 1} ref={(el) => { sections.current[1] = el; }} aria-labelledby="z-title-1">
            <h1 id="z-title-1" tabIndex={-1}>Что делаем?</h1>
            <div className="z-chosen-car">
              {/* eslint-disable-next-line @next/next/no-img-element -- the chosen class render */}
              <img src={IMG[cls]} alt="" width={54} height={33} />
              <span>{classOf(cls).label}</span>
              <button className="z-text" type="button" onClick={() => go(0)}>Изменить</button>
            </div>
            {offered.length === 0 ? (
              <p className="z-notice">Для этого класса онлайн-записи пока нет — позвоните, подберём.</p>
            ) : (
              <>
                {groups.length > 1 && (
                  <nav className="z-cats" aria-label="Категории услуг" ref={navRef}>
                    {groups.map((g, i) => (
                      <button key={g.name} type="button" data-category={i} aria-current={category === i} onClick={() => pickCategory(i)}>
                        {CATEGORY_SHORT[g.name] ?? g.name}
                      </button>
                    ))}
                  </nav>
                )}
                <div className="z-groups">
                  {groups.map((g, i) => (
                    <section key={g.name} className="z-group" id={`z-group-${i}`} data-group aria-labelledby={`z-group-title-${i}`}>
                      <div className="z-group-title">
                        <h2 id={`z-group-title-${i}`}>{g.name}</h2>
                        <span>{g.items.length}</span>
                      </div>
                      {g.items.map((s) => (
                        <article key={s.id} className={`z-svc${s.description ? '' : ' no-details'}`}>
                          <button className="z-svc-select" type="button" data-service={s.id} aria-pressed={svcId === s.id}
                            aria-label={`${s.name}, ${priceOrAsk(s, cls)}, ${duration(s.durationMin)}`} onClick={() => pickService(s)}>
                            <span className="z-svc-name">{s.name}</span>
                            <span className="z-price">{priceOrAsk(s, cls)}</span>
                            <span className="z-svc-meta">
                              <span>{duration(s.durationMin)}</span>
                              {s.popular && <span className="z-popular">Чаще выбирают</span>}
                              {s.mode === 'REQUEST' && <span>Время по телефону</span>}
                              <Chevron />
                            </span>
                          </button>
                          {s.description && (
                            <details className="z-details">
                              <summary>Подробнее</summary>
                              <p>{s.description}</p>
                            </details>
                          )}
                        </article>
                      ))}
                    </section>
                  ))}
                </div>
              </>
            )}
          </section>
        )}

        {svc && cls && (
          <section className="z-screen z-has-dock" hidden={step !== 2} ref={(el) => { sections.current[2] = el; }} aria-labelledby="z-title-2">
            <h1 id="z-title-2" tabIndex={-1}>{instant ? 'Когда приедете?' : 'Когда вам удобно?'}</h1>
            {summary(false)}
            {instant ? (
              <>
                {availError && (
                  <p className="z-notice">
                    Не удалось загрузить расписание.{' '}
                    <button type="button" className="z-text z-inline" onClick={() => { setAvail(null); setAvailError(false); setAltAvail({}); setAvailTry((n) => n + 1); }}>Повторить</button>
                  </p>
                )}
                {!avail && !availError && <p className="z-line">Смотрим свободное время…</p>}
                {avail && avail.length === 0 && (
                  <>
                    <p className="z-notice">
                      {altPending && suggestions.length === 0
                        ? 'Смотрим, что успеем…'
                        : suggestions.length
                          ? `На ближайшие две недели «${svc.name}» не помещается. Успеем вот это:`
                          : 'На ближайшие две недели всё занято. Позвоните — что-нибудь придумаем.'}
                    </p>
                    <Suggest items={suggestions} cls={cls} onTake={takeSuggestion} />
                    {studioPhone && !altPending && suggestions.length === 0 && <a className="z-primary" href={`tel:${studioPhone}`}>Позвонить в студию <span aria-hidden="true">→</span></a>}
                  </>
                )}
                {avail && avail.length > 0 && firstFree && (
                  <button className="z-soon" type="button" onClick={() => {
                    setDay(firstFree.day);
                    setSlot(firstFree.slots[0]);
                    setTimeError('');
                    if (daysRef.current) daysRef.current.scrollLeft = 0;
                  }}>
                    <span><small>Ближайшее свободное время</small><strong>{dayLabel(firstFree.day)}, {hhmm(firstFree.slots[0])}</strong></span>
                    <Chevron />
                  </button>
                )}
              </>
            ) : (
              <p className="z-line">Выберите удобный день и часть дня. Точное время студия согласует с вами по телефону: длительность скажет осмотр.</p>
            )}

            {(!instant || (avail && avail.length > 0)) && (
              <>
                <div className="z-cal-head"><h2>{dayFmt(calDay, { month: 'long', year: 'numeric' })}</h2><span>МСК</span></div>
                <div className="z-days" role="group" aria-label="Дата визита" ref={daysRef}>
                  {days.map((d) => {
                    const closed = !instant && !isWorkDay(hours, d);
                    const open = instant ? slotsOf(d).length > 0 : canRequestDay(d);
                    // A full day stays tappable while a shorter service could still fit it — that is where we offer one.
                    const disabled = instant ? !open && shorter.length === 0 : !open;
                    return (
                      <button key={d} type="button" className={`z-day${open ? '' : ' full'}`} aria-pressed={calDay === d} disabled={disabled}
                        aria-label={dayLabel(d, today) + (closed ? ', выходной' : open ? '' : instant ? ', всё занято' : ', студия уже закрыта')}
                        onClick={() => { setDay(d); setSlot(null); setPart(null); setTimeError(''); }}>
                        <small>{d === days[0] ? 'сег' : dayFmt(d, { weekday: 'short' })}</small>
                        <strong>{Number(d.slice(8, 10))}</strong>
                        <span className="z-day-dot" aria-hidden="true" />
                      </button>
                    );
                  })}
                </div>
                <div className="z-times">
                  {instant ? (
                    timeGroups.length ? (
                      timeGroups.map(([label, items]) => (
                        <div className="z-time-group" key={label}>
                          <h3>{label}</h3>
                          <div className="z-slots" role="group" aria-label={label}>
                            {items.map((t) => (
                              <button key={t} type="button" className="z-slot" aria-pressed={slot === t} onClick={() => { setSlot(t); setTimeError(''); }}>{hhmm(t)}</button>
                            ))}
                          </div>
                        </div>
                      ))
                    ) : (
                      <>
                        <p className="z-notice">
                          {altPending && suggestions.length === 0
                            ? 'Смотрим, что успеем…'
                            : suggestions.length
                              ? `На ${dayLabel(day)} «${svc.name}» не помещается. В этот день успеем:`
                              : 'На этот день всё занято. Точка под датой — значит, окна есть.'}
                        </p>
                        <Suggest items={suggestions} cls={cls} onTake={takeSuggestion} />
                      </>
                    )
                  ) : (
                    <>
                      <p className="z-request-intro">В какую часть дня вам удобнее?</p>
                      <div className="z-parts" role="group" aria-label="Часть дня">
                        {parts.map((p) => (
                          <button key={p.key} type="button" className="z-part" aria-pressed={partOk && part === p.key} onClick={() => { setDay(reqDay); setPart(p.key); setTimeError(''); }}>
                            <strong>{p.label}</strong><small>{p.hours}</small>
                          </button>
                        ))}
                      </div>
                      <div className="z-f">
                        <label htmlFor="z-comment">Что нужно сделать <span className="z-opt">· по желанию</span></label>
                        <textarea id="z-comment" value={comment} maxLength={500} onChange={(e) => setComment(e.target.value)} placeholder="Например: оклейка капота и фар" />
                      </div>
                    </>
                  )}
                </div>
              </>
            )}
          </section>
        )}

        {svc && cls && (
          <section className="z-screen" hidden={step !== 3} ref={(el) => { sections.current[3] = el; }} aria-labelledby="z-title-3">
            <h1 id="z-title-3" tabIndex={-1}>Машина и контакты</h1>
            {summary(true)}
            <form noValidate onSubmit={(e) => { e.preventDefault(); void submit(); }}>
              <PlateField drafts={plate} onChange={setPlate} />
              <div className="z-f">
                <label htmlFor="z-car">Марка и модель <span className="z-opt">· по желанию</span></label>
                <input id="z-car" value={carName} maxLength={80} autoComplete="off" enterKeyHint="next" onChange={(e) => setCarName(e.target.value)} placeholder="Например, Toyota Camry" />
              </div>
              <div className="z-contacts">
                <div className="z-f">
                  <label htmlFor="z-name">Имя</label>
                  <input id="z-name" value={name} autoComplete="given-name" maxLength={100} enterKeyHint="next" placeholder="Как вас зовут"
                    aria-invalid={fieldErrors.name ? true : undefined} aria-describedby="z-name-error"
                    onChange={(e) => { setName(e.target.value); if (fieldErrors.name) setFieldErrors((f) => ({ ...f, name: undefined })); }} />
                  <p className="z-err" id="z-name-error" aria-live="polite">{fieldErrors.name}</p>
                </div>
                <div className="z-f">
                  <label htmlFor="z-phone">Телефон</label>
                  <input id="z-phone" type="tel" inputMode="tel" autoComplete="tel" enterKeyHint="done" value={phone ?? '+7 '} placeholder="+7 999 123-45-67"
                    aria-invalid={fieldErrors.phone ? true : undefined} aria-describedby="z-phone-error"
                    onChange={(e) => { setPhone(formatPhone(e.target.value).display); if (fieldErrors.phone) setFieldErrors((f) => ({ ...f, phone: undefined })); }} />
                  <p className="z-err" id="z-phone-error" aria-live="polite">{fieldErrors.phone}</p>
                  {step === 3 && (phone === null || phone === '+7 ') && phoneTools?.({ prefill: phone === null, onPhone: acceptPhone })}
                </div>
              </div>
              {/* Honeypot: off-screen, out of the tab order, ignored by autofill. A human never fills it. */}
              <input className="z-hp" tabIndex={-1} aria-hidden="true" autoComplete="off" name="website" value={website} onChange={(e) => setWebsite(e.target.value)} />
              {error && (
                <div className="z-alert" role="alert">
                  <p>{error}</p>
                  {alternatives.length > 0 ? (
                    <div className="z-slots">
                      {alternatives.map((t) => (
                        <button key={t} type="button" className="z-slot" onClick={() => { setSlot(t); setDay(dayOfIso(t)); setError(null); setAlternatives([]); }}>{hhmm(t)}</button>
                      ))}
                    </div>
                  ) : alternatives.length === 0 && error.startsWith('Это время') ? (
                    <button type="button" className="z-text" onClick={() => go(2)}>Выбрать другое время</button>
                  ) : null}
                </div>
              )}
              <button className="z-primary" type="submit" disabled={busy} aria-busy={busy || undefined}>
                {busy ? 'Отправляем…' : instant ? 'Записаться' : 'Отправить заявку'} <span aria-hidden="true">→</span>
              </button>
              <p className="z-legal">
                Нажимая «{instant ? 'Записаться' : 'Отправить заявку'}», вы соглашаетесь на обработку имени и телефона для этой записи.{' '}
                {links.policyUrl && <a href={links.policyUrl} target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'underline' }}>
                  Политика обработки персональных данных
                </a>}
              </p>
            </form>
          </section>
        )}

        {done && cls && (
          <section className="z-screen z-finished" hidden={step !== 4} ref={(el) => { sections.current[4] = el; }} aria-labelledby="z-title-4">
            <DoneScreen studio={studio} done={done} cls={cls} phone={studioPhone} onRestart={restart} />
          </section>
        )}
      </main>

      {step === 2 && svc && cls && (
        <div className="z-dock">
          <div className="z-dock-inner">
            <div className="z-dock-summary">
              <div>
                <span>{selected ? (instant ? 'Дата и время · МСК' : 'Удобное время · МСК') : instant ? 'Выберите время' : 'Выберите часть дня'}</span>
                <strong>{selected ? whenText : dayLabel(calDay, today)}</strong>
              </div>
              <span className="z-dock-price">{priceOrAsk(svc, cls)}</span>
            </div>
            <button className="z-primary" type="button" onClick={continueToContacts}>Продолжить <span aria-hidden="true">→</span></button>
            <p className="z-err" role="status">{timeError}</p>
          </div>
        </div>
      )}

      <footer className="z-foot">
        <span>{studio.name}</span>
        <a className="z-sign" href={links.signatureUrl} target="_blank" rel="noopener" aria-label="Разработка — студия Ostov">
          <span>Разработка — Ost<span className="z-sign-o">o</span>v</span>
          <svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true"><path d="M5 11 11 5M11 5H5.6M11 5v5.4" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </a>
      </footer>

      <dialog
        ref={dialogRef}
        className="z-dialog"
        aria-labelledby="z-class-dialog-title"
        onClose={() => {
          dialogMotion.current?.cancel();
          dialogMotion.current = null;
          dialogRef.current?.removeAttribute('data-closing');
          dialogOpener.current?.focus();
        }}
        onPointerDown={(e) => { backdropDown.current = outside(e.currentTarget, e.clientX, e.clientY); }}
        onClick={(e) => {
          if (backdropDown.current && outside(e.currentTarget, e.clientX, e.clientY)) closeClassHelp();
          backdropDown.current = false;
        }}
      >
        <div className="z-dialog-top">
          <span className="z-eyebrow">КЛАСС АВТОМОБИЛЯ</span>
          <button className="z-icon" type="button" aria-label="Закрыть" onClick={closeClassHelp}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
          </button>
        </div>
        <h2 id="z-class-dialog-title">Ориентируйтесь<br />на примеры</h2>
        <p className="z-intro">Это классы прайса студии. Например, BMW X5 здесь относится к внедорожникам.</p>
        <div>
          {catalog.classes.map((k) => (
            <div key={k} className="z-class-example"><strong>{classOf(k).label}</strong><span>{classOf(k).hint}</span></div>
          ))}
        </div>
        <button className="z-primary z-center" type="button" onClick={closeClassHelp}>Понятно</button>
      </dialog>
    </div>
  );
}

function Header({ studio, showBack, onBack }: { studio: Studio; showBack: boolean; onBack: () => void }) {
  return (
    <header className="z-top">
      <div className="z-brand">
        <span className="z-dot" aria-hidden="true" />
        <div><strong>{studio.name}</strong><small>{studio.address}</small></div>
      </div>
      {showBack && (
        <button className="z-icon z-back" type="button" aria-label="На предыдущий шаг" onClick={onBack}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14 6-6 6 6 6" /></svg>
        </button>
      )}
    </header>
  );
}

function Suggest({ items, cls, onTake }: { items: Array<{ svc: ZapisService; day: string; slots: string[] }>; cls: VehicleClass; onTake: (s: ZapisService, d: string, t: string) => void }) {
  if (items.length === 0) return null;
  return (
    <div className="z-suggest" aria-label="Можно успеть">
      {items.map(({ svc: s, day: d, slots }) => (
        <div key={s.id} className="z-suggest-item">
          <div className="z-summary-main">
            <strong>{s.name}</strong>
            <span className="z-price">{priceOrAsk(s, cls)}</span>
          </div>
          <p>{duration(s.durationMin)} · {dayLabel(d)}</p>
          <div className="z-slots">
            {slots.map((t) => (
              <button key={t} type="button" className="z-slot" onClick={() => onTake(s, d, t)}>{hhmm(t)}</button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function DoneScreen({ studio, done, cls, phone, onRestart }: { studio: Studio; done: Done; cls: VehicleClass; phone: string; onRestart: () => void }) {
  const ok = done.mode === 'INSTANT';
  const when = ok && done.startsAt ? `${dayLabel(dayOfIso(done.startsAt))} · ${hhmm(done.startsAt)}` : `${dayLabel(done.day!)} · ${done.part ? PART_LABELS[done.part] : ''}`;
  const priceLine = done.openPrice ? (done.priceFrom ? `от ${rub(done.priceFrom)}` : 'По согласованию') : done.price ? (ok ? rub(done.price) : `от ${rub(done.price)}`) : 'По согласованию';
  const addToCalendar = () => {
    if (!done.startsAt || !done.endsAt) return;
    const blob = new Blob([icsFor({ title: `${done.service.name} — ${studio.name}`, startsAt: done.startsAt, endsAt: done.endsAt, location: studio.address })], { type: 'text/calendar' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'studio-booking.ics';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  return (
    <>
      <div className="z-finish-icon" aria-hidden="true"><svg viewBox="0 0 32 32"><path d="m8 16 5 5 11-11" /></svg></div>
      <h1 id="z-title-4" tabIndex={-1}>{ok ? 'Вы записаны' : 'Заявка у нас'}</h1>
      <p className="z-intro">{ok ? 'Ждём вас в студии.' : 'Перезвоним в рабочее время и подберём точное время.'}</p>
      <div className="z-summary">
        <div className="z-summary-main"><strong>{done.service.name}</strong><span className="z-price">{priceLine}</span></div>
        <div className="z-summary-meta"><span>{classOf(cls).label}{ok ? ` · ${duration(done.service.durationMin)}` : ''}</span></div>
        <div className="z-summary-when"><span>{when}{ok ? ' · МСК' : ''}</span></div>
      </div>
      <div className="z-acts">
        {studio.address && <a className="z-act" href={'https://yandex.ru/maps/?text=' + encodeURIComponent(studio.address)} target="_blank" rel="noopener">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s7-6.2 7-11.5A7 7 0 005 9.5C5 14.8 12 21 12 21z" /><circle cx="12" cy="9.5" r="2.5" /></svg>
          <span><strong>Открыть в Яндекс Картах</strong><small>{studio.address}</small></span>
        </a>}
        {ok && (
          <button type="button" className="z-act" onClick={addToCalendar}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="5" width="16" height="15" rx="2" /><path d="M8 3v4M16 3v4M4 10h16" /></svg>
            <span><strong>Добавить в календарь</strong><small>Напоминание на телефоне</small></span>
          </button>
        )}
        {phone && (
          <a className="z-act" href={`tel:${phone}`}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h4l2 5-2.5 1.5a11 11 0 005 5L15 13l5 2v4a1 1 0 01-1 1A16 16 0 014 5a1 1 0 011-1z" /></svg>
            <span><strong>Позвонить в студию</strong><small>{ok ? 'Если планы поменялись' : 'Если удобнее голосом'}</small></span>
          </a>
        )}
      </div>
      <button className="z-primary" type="button" onClick={onRestart}>Записать ещё одну машину <span aria-hidden="true">↗</span></button>
    </>
  );
}
