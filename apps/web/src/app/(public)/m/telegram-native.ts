import type { NativeBackButton } from '../../(zapis)/zapis/zapis-app';

interface WebApp {
  initData: string;
  ready?: () => void;
  expand?: () => void;
  isVersionAtLeast?: (version: string) => boolean;
  requestContact?: (callback: (granted: boolean) => void) => void;
  BackButton?: NativeBackButton;
}

type HostEvent = (type: string, data?: { status?: string }) => void;
interface WebView {
  onEvent(type: string, callback: HostEvent): void;
  offEvent(type: string, callback: HostEvent): void;
  postEvent(type: string, callback?: (error?: unknown) => void, data?: { is_visible: boolean }): void;
}

declare global {
  interface Window {
    Telegram?: { WebApp?: WebApp; WebView?: WebView };
  }
}

export type RequestContact = (callback: (granted: boolean) => void, signal: AbortSignal) => void;

// When the CDN script arrives after navigation it defaults to 6.0 and refuses even supported
// methods. The launch's advertised version is a UI capability hint only; the API verifies identity.
function launchSupports(version: string | null, minorRequired: number) {
  const [major, minor] = (version ?? '').split('.').map(Number);
  return major > 6 || (major === 6 && minor >= minorRequired);
}

function requestHostContact(view: WebView, callback: (granted: boolean) => void, signal: AbortSignal) {
  function cleanup() {
    view.offEvent('phone_requested', received);
    signal.removeEventListener('abort', cleanup);
  }
  function received(_type: string, data?: { status?: string }) {
    cleanup();
    if (!signal.aborted) callback(data?.status === 'sent');
  }
  view.onEvent('phone_requested', received);
  signal.addEventListener('abort', cleanup, { once: true });
  try {
    view.postEvent('web_app_request_phone', (error) => { if (error) received('phone_requested'); });
  } catch {
    received('phone_requested');
  }
}

export function nativeControls(sdk: Window['Telegram'], launch: URLSearchParams | null) {
  const fresh = launch?.get('tgWebAppData');
  const app = sdk?.WebApp;
  const initData = fresh || app?.initData || undefined;
  if (!initData || !app || (fresh && app.initData && app.initData !== fresh)) return { initData };

  // Only an SDK missing the *current* launch may need the lower-level native events. A nonempty
  // conflicting SDK identity above is never used. No launch credentials are copied to SDK storage.
  const view = fresh && !app.initData ? sdk?.WebView : undefined;
  const version = launch?.get('tgWebAppVersion') ?? null;
  let requestContact: RequestContact | undefined;
  if (app.requestContact && app.isVersionAtLeast?.('6.9') !== false) {
    requestContact = app.requestContact.bind(app);
  } else if (view && launchSupports(version, 9)) {
    requestContact = (callback, signal) => requestHostContact(view, callback, signal);
  }

  let back = app.isVersionAtLeast?.('6.1') !== false ? app.BackButton : undefined;
  if (!back && view && launchSupports(version, 1)) {
    back = {
      onClick: (cb) => view.onEvent('back_button_pressed', cb),
      offClick: (cb) => view.offEvent('back_button_pressed', cb),
      show: () => view.postEvent('web_app_setup_back_button', undefined, { is_visible: true }),
      hide: () => view.postEvent('web_app_setup_back_button', undefined, { is_visible: false }),
    };
  }
  return { initData, app, requestContact, back };
}
