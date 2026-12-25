import { computeTotals, lineNet } from '@/features/documents/lines';
import type { CompanySettings } from '@/features/settings/api';
import { invoiceDueDate } from '@/lib/account-type';
import { formatIban } from '@/lib/iban';
import { parisDay } from '@/lib/paris-day';
import {
  createPdf,
  drawLetterhead,
  MARGIN,
  PAGE_W,
  pdfDate,
  pdfFileName,
  pdfMoney,
  pdfText,
} from '@/lib/pdf';
import {
  BRAND,
  drawClientBox,
  drawDocumentHeader,
  drawFooter,
  drawLinesTable,
  drawMentions,
  drawMeta,
  drawTerms,
  drawTotals,
  ensureSpace,
  MUTED,
  offeredSentence,
  offeredValue,
  type DocumentLine,
} from '@/lib/pdf-document';
import type { AccountType, ClientBilling, CreditNote, InvoiceLine, InvoiceOverview } from './api';

const RED: [number, number, number] = [176, 58, 46];
const isoDate = (value: string) => new Date(value.length === 10 ? `${value}T12:00:00` : value);

export interface InvoicePdfInput {
  invoice: InvoiceOverview;
  lines: InvoiceLine[];
  company: CompanySettings;
  logo: string | null;
  /** Brouillon : facture pro forma sans numéro (coordonnées client actuelles). */
  proforma?: { client: ClientBilling; accountType: AccountType; paymentTermsDays: number; now?: Date };
}

/** Lignes imprimées. */
export function invoiceDocumentLines(lines: InvoiceLine[]): DocumentLine[] {
  return lines.map((line) => ({
    line_type: line.line_type,
    description: line.description,
    unit_price: line.unit_price,
    quantity: line.quantity,
    discount_percent: line.discount_percent,
    net: lineNet(line),
  }));
}

/** Facture (maquette « PDF devis et facture ») : dates, client, lignes, totaux, geste commercial, mentions. */
export async function buildInvoicePdf({ invoice, lines, company, logo, proforma }: InvoicePdfInput) {
  const kit = await createPdf();
  const { doc } = kit;
  drawDocumentHeader(
    doc,
    company,
    logo,
    proforma ? 'Facture pro forma' : 'Facture',
    proforma ? 'Pro forma' : (invoice.number ?? ''),
  );

  const now = proforma?.now ?? new Date();
  const issuedAt = proforma ? now : isoDate(invoice.issued_at ?? invoice.created_at);
  const dueDate = proforma
    ? isoDate(
        invoiceDueDate(proforma.accountType, parisDay(now.toISOString()) ?? '', proforma.paymentTermsDays),
      )
    : isoDate(invoice.due_date ?? invoice.created_at);
  const vatNumber = invoice.vat_exempt ? invoice.client_vat_number : null;
  const client = proforma
    ? { ...proforma.client, vat_number: vatNumber }
    : {
        name: invoice.client_name ?? '',
        billing_address: invoice.client_address,
        siret: invoice.client_siret,
        country: invoice.client_country,
        foreign_id: invoice.client_foreign_id,
        vat_number: vatNumber,
      };

  const meta: [string, string][] = [
    [proforma ? 'Établie le' : 'Date d’émission', pdfDate(issuedAt)],
    [
      lines.some((line) => line.line_type === 'vehicle') ? 'Date de la vente' : 'Date de la prestation',
      invoice.service_date ? pdfDate(isoDate(invoice.service_date)) : proforma ? pdfDate(now) : '-',
    ],
    ['Échéance', pdfDate(dueDate)],
  ];
  // Facture sans véhicule : pas de ligne vide
  const vehicle = [
    invoice.vehicle_label,
    invoice.mileage ? `${invoice.mileage.toLocaleString('fr-FR')} km` : null,
  ].filter(Boolean);
  if (vehicle.length) meta.push(['Véhicule', vehicle.join(' · ')]);
  if (invoice.repair_order_numbers.length) meta.push(['Réf. OR', invoice.repair_order_numbers.join(', ')]);
  const metaEnd = drawMeta(doc, meta);
  const boxEnd = drawClientBox(doc, 'Facturé à', client);

  const documentLines = invoiceDocumentLines(lines);
  const margin = invoice.vat_scheme === 'margin';
  let y =
    drawLinesTable(
      kit,
      [{ title: null, lines: documentLines }],
      Math.max(metaEnd, boxEnd) + 8,
      margin ? 'TTC' : 'HT',
    ) + 8;

  // Totaux : figés à l'émission, recalculés pour un brouillon
  const computed = computeTotals(lines);
  const totals = {
    ...(proforma
      ? computed
      : { ...computed, ht: invoice.total_ht, vat: invoice.total_vat, ttc: invoice.total_ttc }),
    offered: offeredValue(documentLines),
  };
  y = ensureSpace(doc, y, 42);
  const totalsEnd = drawTotals(doc, totals, y, company.default_vat_rate, margin);

  // À gauche des totaux : conditions de paiement et geste commercial
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.4);
  doc.setTextColor(...MUTED);
  doc.text(`À régler au plus tard le ${pdfDate(dueDate)}.`, MARGIN, y + 4, {
    maxWidth: 98,
  });
  let below = y + 10;
  if (company.iban) {
    // RIB de l'atelier : règlement par virement
    doc.text(
      `Règlement par virement : IBAN ${formatIban(company.iban)}${company.bic ? ` · BIC ${company.bic}` : ''}`,
      MARGIN,
      below,
      { maxWidth: 98 },
    );
    below += 6;
  }
  const gesture = offeredSentence(documentLines);
  if (gesture) {
    doc.setTextColor(...BRAND);
    doc.text(gesture, MARGIN, below, { maxWidth: 98 });
  }

  // Facture sans TVA ou TVA sur la marge : la mention du régime en premier
  const exemption =
    (invoice.vat_exempt || margin) && invoice.vat_exempt_mention ? [invoice.vat_exempt_mention] : [];
  drawMentions(doc, [...exemption, ...company.invoice_legal_mentions], totalsEnd + 10);
  drawTerms(doc, company.invoice_terms);
  drawFooter(doc, proforma ? ['Facture pro forma : document sans valeur comptable.'] : []);

  const fileName = proforma
    ? pdfFileName('Proforma', invoice.vehicle_label ?? 'client')
    : pdfFileName('Facture', invoice.number, invoice.vehicle_label ?? 'client');
  return { doc, fileName };
}

export interface CreditNotePdfInput {
  creditNote: CreditNote;
  invoice: Pick<InvoiceOverview, 'number' | 'issued_at' | 'client_name' | 'vehicle_label'>;
  company: CompanySettings;
  logo: string | null;
}

/** Avoir au format de l'ancienne appli (montants négatifs, en-tête de tableau rouge). */
export async function buildCreditNotePdf({ creditNote, invoice, company, logo }: CreditNotePdfInput) {
  const { doc, table } = await createPdf();
  // TVA sur la marge : jamais détaillée sur le document remis au client
  const margin = creditNote.margin_vat !== null && creditNote.margin_vat !== undefined;
  drawLetterhead(doc, company, logo, 'AVOIR');

  let y = 44;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(`Avoir n° ${creditNote.number}`, MARGIN, y);
  y += 7;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text(`Date : ${pdfDate(new Date(creditNote.issued_at))}`, MARGIN, y);
  y += 6;
  doc.text(
    `En déduction de la facture n° ${invoice.number ?? '-'}${invoice.issued_at ? ` du ${pdfDate(new Date(invoice.issued_at))}` : ''}`,
    MARGIN,
    y,
  );
  y += 8;
  doc.setFont('helvetica', 'bold');
  // Nom long : à la ligne plutôt que hors de la page
  const clientLines = doc.splitTextToSize(
    pdfText(`Client : ${invoice.client_name ?? '-'}`),
    PAGE_W - 2 * MARGIN,
  ) as string[];
  doc.text(clientLines, MARGIN, y);
  y += 6 + (clientLines.length - 1) * 4.5;
  if (invoice.vehicle_label) {
    doc.text(pdfText(`Véhicule : ${invoice.vehicle_label}`), MARGIN, y);
    y += 10;
  } else {
    y += 4;
  }

  y =
    table({
      startY: y,
      margin: { left: MARGIN, right: MARGIN },
      head: [['Motif', margin ? 'Montant TTC' : 'Montant HT']],
      body: [
        [
          pdfText(creditNote.reason || 'Avoir client'),
          `-${pdfMoney(margin ? (creditNote.total_ttc ?? 0) : creditNote.amount_ht)}`,
        ],
      ],
      theme: 'grid',
      styles: { fontSize: 10, cellPadding: 3, lineColor: [180, 180, 180], lineWidth: 0.2 },
      headStyles: { fillColor: RED, textColor: 255, fontStyle: 'bold' },
      columnStyles: { 1: { cellWidth: 35, halign: 'right' } },
    }) + 8;

  const label = PAGE_W - MARGIN - 55;
  const right = PAGE_W - MARGIN;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  if (margin) {
    doc.text(
      'TVA sur la marge : régime particulier - biens d’occasion (articles 297 A et 297 E du CGI).',
      MARGIN,
      y + 8,
    );
  } else {
    doc.text('Total HT :', label, y);
    doc.text(`-${pdfMoney(creditNote.amount_ht)}`, right, y, { align: 'right' });
    y += 6;
    doc.text(`TVA (${String(creditNote.vat_rate).replace('.', ',')}%) :`, label, y);
    doc.text(`-${pdfMoney(creditNote.total_vat ?? 0)}`, right, y, { align: 'right' });
    y += 6;
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('Total TTC :', label, y);
  doc.text(`-${pdfMoney(creditNote.total_ttc ?? 0)}`, right, y, { align: 'right' });

  return { doc, fileName: pdfFileName('Avoir', creditNote.number, invoice.vehicle_label ?? 'client') };
}
