// Shared between the phone (unlock.native.ts) and the browser preview (unlock.ts).

export const SKU = 'app.plainbill.unlimited';
export const SITE = 'https://xapricatex.github.io/plainbill/';
export const PRIVACY = `${SITE}privacy.html`;

export type UnlockState = {
  status: 'checking' | 'free' | 'waiting' | 'owned';
  /** The local price from the App Store. Null until it answers: no price is ever made up. */
  price: string | null;
  /** 'failed' when the App Store could not be reached or did not offer the product. */
  product: 'loading' | 'ready' | 'failed';
  busy: boolean;
  error: string | null;
};

export type RestoreResult = 'restored' | 'none' | 'failed';
