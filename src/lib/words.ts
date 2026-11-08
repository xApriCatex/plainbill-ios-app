// What an estimate is called. In the UK, Ireland, Australia and New Zealand a tradesperson sends a "quote", so phones
// set to those regions say Quote everywhere (screens, PDF, spreadsheet); everywhere else says Estimate. Only the word
// changes: stored data, numbers (EST-0006) and backups are the same in every region.
import { getLocales } from 'expo-localization';

const QUOTE_REGIONS = new Set(['GB', 'IE', 'AU', 'NZ']);

function region(): string | undefined {
  try {
    const l = getLocales()[0];
    return l?.regionCode ?? l?.languageTag?.split('-')[1];
  } catch {
    return undefined;
  }
}

export const usesQuote = QUOTE_REGIONS.has((region() ?? '').toUpperCase());

/** "Quote" or "Estimate". */
export const Est = usesQuote ? 'Quote' : 'Estimate';
/** "quote" or "estimate". */
export const est = Est.toLowerCase();

/** What sales tax is called: VAT in the UK and Ireland, GST in Australia and New Zealand, Tax elsewhere. */
const r = (region() ?? '').toUpperCase();
export const Tax = r === 'GB' || r === 'IE' ? 'VAT' : r === 'AU' || r === 'NZ' ? 'GST' : 'Tax';

/** What the business's tax number is called on the PDF and the My business screen. */
export const TaxId = r === 'GB' || r === 'IE' ? 'VAT number' : r === 'AU' ? 'ABN' : r === 'NZ' ? 'GST number' : 'Tax ID';
