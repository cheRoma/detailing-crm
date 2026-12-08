'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * The camera, pointed at a bottle.
 *
 * Two decoders, and the split is not gold-plating: Chrome on Android ships `BarcodeDetector` natively —
 * fast, free, zero bytes — and Safari on iPhone does not. Shipping only the native path would mean the
 * owner scanning happily on his Android while the admin's iPhone shows a button that does nothing; and
 * shipping only the library would mean paying ~80 KB and a slower loop on the phone that needed neither.
 *
 * So: native where it exists, ZXing where it does not — imported DYNAMICALLY, so the phone with a built-in
 * decoder never downloads the fallback at all.
 *
 * The manual field below the viewfinder is not a courtesy either. A scuffed code, a bottle already half
 * peeled, a torch that will not focus in a dark corner of the workshop: the scan is the fast path, never
 * the only one. Nobody gets stranded holding a bottle.
 */

interface Detected {
  rawValue: string;
}
interface NativeDetector {
  detect(source: HTMLVideoElement): Promise<Detected[]>;
}
type DetectorCtor = new (opts?: { formats?: string[] }) => NativeDetector;

/** The formats actually printed on chemistry and consumables. QR is here for the odd re-labelled canister. */
const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'qr_code'];

export function Scanner({ onCode, onClose }: { onCode: (code: string) => void; onClose: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [manual, setManual] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let stopped = false;
    // ZXing's controls, when the fallback path is the one running.
    let zxingControls: { stop: () => void } | null = null;

    const hit = (code: string) => {
      if (stopped) return;
      stopped = true;
      // A scan lands as a beep-and-done: no confirm step, because the person is holding a bottle in the
      // other hand. Mis-scans are recoverable (the sheet that opens shows what was recognised).
      if (typeof navigator.vibrate === 'function') navigator.vibrate(40);
      onCode(code);
    };

    const start = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          // The BACK camera. `environment` rather than a device id: phones lie about their labels, and
          // an admin who gets a selfie view of himself will simply put the phone down.
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        if (stopped || !videoRef.current) return;
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        setReady(true);

        const Native = (window as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector;

        if (Native) {
          const detector = new Native({ formats: FORMATS });
          const tick = async () => {
            if (stopped || !videoRef.current) return;
            try {
              const found = await detector.detect(videoRef.current);
              if (found.length > 0 && found[0].rawValue) return hit(found[0].rawValue);
            } catch {
              // A single failed frame is nothing — a hand moved, the focus hunted. Keep looking.
            }
            requestAnimationFrame(() => void tick());
          };
          void tick();
          return;
        }

        // No native decoder (Safari/iOS). Only now is the library worth its bytes.
        const { BrowserMultiFormatReader } = await import('@zxing/browser');
        if (stopped || !videoRef.current) return;
        const reader = new BrowserMultiFormatReader();
        const controls = await reader.decodeFromVideoElement(videoRef.current, (result) => {
          const text = result?.getText();
          if (text) hit(text);
        });
        // The sheet can be closed WHILE that await is in flight. Assigning first and checking later would
        // leave a decoder running against a dead element — and the camera light on, which people notice.
        if (stopped) controls.stop();
        else zxingControls = controls;
      } catch (e) {
        // The honest three: permission refused, no camera, or a browser that will not open one over
        // plain http. All three end the same way — type the digits, they are printed under the bars.
        setError(
          e instanceof DOMException && e.name === 'NotAllowedError'
            ? 'Камера не разрешена. Разрешите доступ в браузере — или введите код цифрами.'
            : 'Не удалось открыть камеру. Введите код цифрами — он напечатан под полосками.',
        );
      }
    };

    void start();

    return () => {
      stopped = true;
      zxingControls?.stop();
      // Release the camera. Skip this and the light stays on, which people notice and distrust.
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [onCode]);

  return (
    <div className="sheet-backdrop" role="dialog" aria-modal="true" aria-label="Сканировать штрих-код">
      <div className="sheet">
        <div className="sheet-h">
          <h2>Наведите на штрих-код</h2>
          <button type="button" className="btn small" onClick={onClose}>
            Закрыть
          </button>
        </div>

        <div className="sheet-b">
          {error ? (
            <div className="banner err" role="alert">
              <span aria-hidden>✕</span>
              <span>{error}</span>
            </div>
          ) : (
            <div className="scanbox">
              {/* muted + playsInline: iOS refuses to autoplay otherwise, and a paused <video> decodes
                  nothing at all — the scanner would look broken while working perfectly. */}
              <video ref={videoRef} muted playsInline />
              <div className="scanline" aria-hidden />
              {!ready && <div className="faint scanhint">Включаем камеру…</div>}
            </div>
          )}

          <div className="sheet-s">
            <label>
              Или введите код цифрами
              <input
                inputMode="numeric"
                value={manual}
                onChange={(e) => setManual(e.target.value.trim())}
                placeholder="4607091380101"
                aria-label="Штрих-код"
              />
            </label>
            <div className="faint">Код напечатан под полосками. Пригодится, если он затёрся.</div>
          </div>
        </div>

        <div className="sheet-f">
          <button
            type="button"
            className="btn primary fixed"
            disabled={manual === ''}
            onClick={() => onCode(manual)}
          >
            Найти
          </button>
        </div>
      </div>
    </div>
  );
}
