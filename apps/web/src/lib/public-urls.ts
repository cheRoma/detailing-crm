type PublicEnvironment = Record<string, string | undefined>;

/** Read on the server at request time; these values must not be baked into the client bundle. */
export function publicLinks(env: PublicEnvironment = process.env) {
  const base = (env.WEB_URL?.trim() || env.PUBLIC_ACT_URL?.trim() || 'http://localhost:3001').replace(/\/+$/, '');
  const signature = new URL('https://ostov.dev/');
  signature.searchParams.set('utm_source', new URL(base).hostname);
  signature.searchParams.set('utm_medium', 'footer');
  signature.searchParams.set('utm_campaign', 'signature');
  return {
    actBase: base,
    policyUrl: env.PRIVACY_POLICY_URL?.trim() || '',
    signatureUrl: signature.toString(),
  };
}
