/**
 * retailSyncWorkflow: hold back lump-sum charges from retailers that a retail-sync tool (e.g. the
 * actual-retail-sync browser extension) will itemize, so actual-ai doesn't categorize the whole
 * charge as one thing before it's split. Generalizes amazonNoterWorkflow to any retailer whose
 * itemizer writes `#<Retailer>-Order-ID` tags into the parent transaction's notes.
 *
 * Unlike amazonNoterWorkflow, the hold expires: a charge that's still unsplit after `holdDays`
 * (an in-store purchase with no receipt online, an order the extension couldn't match) is
 * released and categorized as a whole rather than sitting uncategorized forever.
 */

export interface RetailHoldConfig {
  /** Retailer names as they appear at the start of payee names, e.g. ["Target", "Costco"]. */
  retailers: string[];
  holdDays: number;
}

export interface HoldableTransaction {
  date?: string | null;
  notes?: string | null;
  imported_payee?: string | null;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const tagName = (retailer: string) => retailer.replace(/[^A-Za-z0-9]/g, '');

/**
 * Anchored at the start of the payee: bank descriptors lead with the merchant ("TARGET 00012345
 * OAKLAND CA", "TARGET.COM *"), while a bare substring check would also hold unrelated payees
 * such as "Contribution Vanguard Target".
 */
export function retailerForPayee(
  names: (string | null | undefined)[],
  retailers: string[],
): string | null {
  const match = retailers.find((retailer) => {
    const re = new RegExp(`^\\s*${escape(retailer)}(?![a-z])`, 'i');
    return names.some((n) => !!n && re.test(n));
  });
  return match ?? null;
}

export function hasRetailOrderTag(notes: string | null | undefined, retailer: string): boolean {
  return (notes ?? '').includes(`#${tagName(retailer)}-Order-ID`);
}

function ageInDays(date: string | null | undefined, today: Date): number {
  if (!date) return Number.POSITIVE_INFINITY;
  const t = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(t)) return Number.POSITIVE_INFINITY;
  const todayUtc = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  return Math.floor((todayUtc - t) / 86_400_000);
}

/** True when actual-ai should skip this transaction for now. */
export function shouldHoldForRetailSync(
  transaction: HoldableTransaction,
  payeeName: string | null | undefined,
  parent: (HoldableTransaction & { payeeName?: string | null }) | undefined,
  config: RetailHoldConfig,
  today = new Date(),
): boolean {
  const own = retailerForPayee([payeeName, transaction.imported_payee], config.retailers);
  const parentRetailer = parent
    ? retailerForPayee([parent.payeeName, parent.imported_payee], config.retailers)
    : null;
  const retailer = own ?? parentRetailer;
  if (!retailer) return false;

  // Already itemized: any split line (split by retail sync or by hand), or an unsplit
  // single-item order that carries the order tag itself.
  if (parent) return false;
  if (hasRetailOrderTag(transaction.notes, retailer)) return false;

  return ageInDays(transaction.date, today) < config.holdDays;
}

/** `#Target-Product-Name-Split-2 Foo` and friends; same layout as the noter's Amazon tags. */
export function extractRetailProductNames(notes: string): string[] | null {
  const single = /#([A-Za-z0-9]+)-Product-Name\s+(.*?)(?=\s*#[A-Za-z-]+|$)/.exec(notes);
  const splitRe = /#[A-Za-z0-9]+-Product-Name-Split-\d+\s+(.*?)(?=\s*#[A-Za-z-]+|$)/g;
  const splits = [...notes.matchAll(splitRe)]
    .map((m) => m[1].trim())
    .filter(Boolean);
  if (splits.length > 0) return splits;
  const name = single?.[2].trim();
  if (name) return [name];
  return null;
}
