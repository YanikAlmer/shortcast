export const AFFILIATE_COOKIE = "shortcast_affiliate";
export const MAX_LOCATIONS = 50;

export function affiliateCode(value: string | null | undefined) {
  return value && /^[a-z0-9_-]{1,64}$/i.test(value) ? value : undefined;
}

export function checkoutUnits(value: string) {
  const count = Number(value);
  return Number.isSafeInteger(count) && count >= 1 && count <= MAX_LOCATIONS ? count : null;
}

export function configuredTrialDays() {
  const days = Number(process.env.CREEM_TRIAL_DAYS);
  return Number.isInteger(days) && days >= 1 && days <= 400 ? days : undefined;
}
