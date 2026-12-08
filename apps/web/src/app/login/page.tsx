import Image from 'next/image';
import { redirect } from 'next/navigation';
import { brand } from '@/lib/brand';
import { hasSessionCookie, safeNext } from '@/lib/session';
import { LoginForm } from './form';

/** Logo width on the login screen. The height is derived from the asset's aspect, never guessed. */
const LOGO_W = 232;

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; expired?: string }>;
}) {
  const { next, expired } = await searchParams;
  // Someone who still holds a session does not belong here — typically «Назад» landed on this page.
  // Send him on; middleware checks the session for real and, if it is dead, clears the cookies and
  // sends him back here, where there is then nothing to forward on. `expired` is the API's own 401
  // (`lib/api.ts`): the cookies are still there but refused, so forwarding would loop.
  if (!expired && (await hasSessionCookie())) redirect(safeNext(next));
  const b = brand();
  return (
    <main className="login">
      {/* The mark IS the heading: the page keeps exactly one h1, and its accessible name comes from the
          alt text, so a screen reader still hears whose CRM this is. With no BRAND_LOGO set the same
          h1 renders the wordmark instead — a fresh deployment is not broken, only unbranded. */}
      <h1 className="brandhead">
        {b.logo ? (
          <span className="brandplate">
            {/* `unoptimized` on purpose, and it is not laziness. The runtime container runs as `node`
                against a root-owned /app and writes NOTHING back to disk — that is the stated design in
                deploy/Dockerfile.web. Next's image optimizer wants to cache into .next/cache, cannot,
                and throws an unhandledRejection on every request for the mark. The asset is one static
                PNG we already exported at the size it is drawn at, so there is nothing to optimize:
                serving it straight from public/ is both correct and cheaper. */}
            <Image
              src={b.logo}
              alt={b.name}
              width={LOGO_W}
              height={Math.round(LOGO_W / b.aspect)}
              priority
              unoptimized
            />
          </span>
        ) : (
          b.name
        )}
      </h1>
      <p className="faint">Вход для владельца, администратора и мастера.</p>
      <div className="card">
        <div className="card-b">
          <LoginForm next={safeNext(next)} />
        </div>
      </div>
    </main>
  );
}
