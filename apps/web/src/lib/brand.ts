export interface Brand {
  /** Path to the tenant's logo under `public/`, or null when the deployment has no mark of its own. */
  logo: string | null;
  /** The studio's name. Doubles as the logo's alt text, so a screen reader still hears whose CRM this is. */
  name: string;
  /** The logo's intrinsic aspect ratio (width / height), so a rendered box never shifts the layout. */
  aspect: number;
}

const FALLBACK_NAME = 'CRM детейлинга';

/** The source PNG is 1651×627. Kept here so both call sites size the image from one number. */
const DEFAULT_ASPECT = 2.633;

export function brand(): Brand {
  const logo = process.env.BRAND_LOGO?.trim();
  const aspect = Number(process.env.BRAND_LOGO_ASPECT);
  return {
    logo: logo && logo.startsWith('/') ? logo : null,
    name: process.env.BRAND_NAME?.trim() || FALLBACK_NAME,
    aspect: Number.isFinite(aspect) && aspect > 0 ? aspect : DEFAULT_ASPECT,
  };
}
