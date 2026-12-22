// The invoice or estimate as an HTML page for expo-print, laid out like Android Plainbill's PDF: A4, 48pt margins,
// logo and business top left, title and numbers top right, the client, the lines, the totals, the notes.
import { format, lineTotal, plainMilli, plainRate } from './money';
import { blankLine, docTotals, itemsOf, roundingOf, shownClient, showDay, type Data, type Doc } from './model';
import { Est, Tax, TaxId } from './words';
import { AppError } from './error-words';

export const PAGE = { width: 595, height: 842 }; // A4 in points

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);
}

/** Line breaks kept; long unbroken words wrap instead of running off the page. Each line is set apart (<bdi>) so a
 *  Hebrew or Arabic name or address reads right to left, with its brackets and numbers in the right places. */
function text(s: string): string {
  return esc(s.trim())
    .split(/\r?\n/)
    .map(l => (l ? `<bdi>${l}</bdi>` : ''))
    .join('<br>');
}

/** "Invoice INV-0001 Acme Plumbing": the share subject and the file name. */
export function shareTitle(doc: Doc, businessName: string): string {
  return [doc.kind === 'INV' ? 'Invoice' : Est, doc.number, businessName.trim()].filter(Boolean).join(' ');
}

/** A file name the share sheet and mail apps accept. */
export function fileName(doc: Doc, businessName: string): string {
  const base = shareTitle(doc, businessName).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return `${base.slice(0, 80) || doc.number}.pdf`;
}

/** [logoUri] is a data: URI (iOS print cannot read local files from HTML). */
export function pdfHtml(data: Data, docId: number, logoUri: string | null, locale?: string): string {
  const doc = data.docs.find(d => d.id === docId);
  if (!doc) throw new AppError('This document is gone.');
  const b = data.business;
  const money = (c: bigint | number) => format(c, doc.currency, locale);
  const lines = itemsOf(data.items, doc.id).filter(i => !blankLine(i));
  const t = docTotals(doc, data.items);
  const client = shownClient(doc, data.clients);
  const inv = doc.kind === 'INV';

  const from = [b.address, b.phone, b.email, b.taxId.trim() ? `${TaxId} ${b.taxId.trim()}` : ''].filter(s => s.trim()).map(text).join('<br>');
  const to = client ? [client.name, client.address, client.phone, client.email].filter(s => s.trim()).map(text) : [];

  const rows = lines
    .map(
      i => `<tr>
  <td class="desc">${text(i.description) || '&nbsp;'}</td>
  <td class="num">${esc(plainMilli(i.qtyMilli))}</td>
  <td class="num">${esc(money(i.unitCents))}</td>
  <td class="num">${esc(money(lineTotal(i.qtyMilli, i.unitCents, roundingOf(doc))))}</td>
</tr>`,
    )
    .join('\n');

  const sums = [
    `<tr><td>Subtotal</td><td class="num">${esc(money(t.subtotal))}</td></tr>`,
    doc.discountRate ? `<tr><td>Discount ${esc(plainRate(doc.discountRate))}%</td><td class="num">${esc(money(-t.discount))}</td></tr>` : '',
    doc.taxRate ? `<tr><td>${Tax} ${esc(plainRate(doc.taxRate))}%</td><td class="num">${esc(money(t.tax))}</td></tr>` : '',
    `<tr class="total"><td>Total</td><td class="num">${esc(money(t.total))}</td></tr>`,
  ].join('');

  return `<!doctype html>
<html><head><meta charset="utf-8">
<style>
  @page { size: A4; margin: 0; } /* the 48pt margins are set by the printer, so every page gets them */
  @media screen { body { padding: 48pt; max-width: 595pt; margin: 0 auto; } }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body { font-family: -apple-system, "Helvetica Neue", Helvetica, Arial, sans-serif; font-size: 10pt; line-height: 1.35;
         color: #1a1a1a; overflow-wrap: anywhere; word-break: break-word; }
  .top { display: flex; justify-content: space-between; gap: 24pt; align-items: flex-start; }
  .from { flex: 1; min-width: 0; }
  .logo { max-height: 56pt; max-width: 160pt; display: block; margin-bottom: 8pt; }
  .bname { font-weight: 700; font-size: 13pt; margin-bottom: 2pt; }
  .grey { color: #666; }
  .head { text-align: right; flex: 0 0 auto; max-width: 45%; }
  .title { font-weight: 700; font-size: 22pt; letter-spacing: 0.5pt; line-height: 1.1; margin-bottom: 6pt; }
  .meta td { padding: 0 0 1pt 10pt; text-align: right; }
  .meta td:first-child { color: #666; }
  .to { margin-top: 28pt; }
  .label { color: #666; font-size: 8.5pt; text-transform: uppercase; letter-spacing: 0.6pt; margin-bottom: 3pt; }
  .to .who { font-weight: 600; }
  table.lines { width: 100%; border-collapse: collapse; margin-top: 24pt; }
  table.lines thead { display: table-header-group; }
  table.lines th { text-align: left; font-weight: 600; color: #666; font-size: 8.5pt; text-transform: uppercase;
                   letter-spacing: 0.6pt; border-bottom: 1pt solid #1a1a1a; padding: 0 0 4pt 0; }
  table.lines td { padding: 6pt 0; border-bottom: 0.5pt solid #ddd; vertical-align: top; }
  table.lines tr { break-inside: avoid; page-break-inside: avoid; }
  .num { text-align: right; white-space: nowrap; padding-left: 12pt !important; }
  th.num { text-align: right; }
  .desc { width: 100%; }
  .bottom { display: flex; justify-content: flex-end; margin-top: 12pt; break-inside: avoid; page-break-inside: avoid; }
  table.sums { border-collapse: collapse; min-width: 45%; }
  table.sums td { padding: 3pt 0; }
  table.sums td:first-child { color: #444; padding-right: 24pt; }
  table.sums tr.total td { font-weight: 700; font-size: 12pt; color: #1a1a1a; border-top: 1pt solid #1a1a1a; padding-top: 6pt; }
  .notes { margin-top: 28pt; break-inside: avoid; page-break-inside: avoid; }
  .empty { color: #666; padding: 12pt 0; }
</style></head>
<body>
  <div class="top">
    <div class="from">
      ${logoUri ? `<img class="logo" src="${esc(logoUri)}">` : ''}
      ${b.name.trim() ? `<div class="bname">${text(b.name)}</div>` : ''}
      ${from ? `<div class="grey">${from}</div>` : ''}
    </div>
    <div class="head">
      <div class="title">${inv ? 'INVOICE' : Est.toUpperCase()}</div>
      <table class="meta" align="right">
        <tr><td>No.</td><td>${esc(doc.number)}</td></tr>
        <tr><td>Date</td><td>${esc(showDay(doc.issueDay, locale))}</td></tr>
        ${doc.dueDay != null ? `<tr><td>${inv ? 'Due' : 'Valid until'}</td><td>${esc(showDay(doc.dueDay, locale))}</td></tr>` : ''}
      </table>
    </div>
  </div>
  ${to.length ? `<div class="to"><div class="label">${inv ? 'Bill to' : 'Prepared for'}</div><div class="who">${to[0]}</div>${to.slice(1).length ? `<div>${to.slice(1).join('<br>')}</div>` : ''}</div>` : ''}
  <table class="lines">
    <thead><tr><th>Description</th><th class="num">Qty</th><th class="num">Price</th><th class="num">Amount</th></tr></thead>
    <tbody>
${rows || '<tr><td class="empty" colspan="4">No lines yet.</td></tr>'}
    </tbody>
  </table>
  <div class="bottom"><table class="sums">${sums}</table></div>
  ${doc.notes.trim() ? `<div class="notes"><div class="label">Notes</div><div>${text(doc.notes)}</div></div>` : ''}
</body></html>`;
}
