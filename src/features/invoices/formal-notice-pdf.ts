import type { RowInput } from 'jspdf-autotable';
import type { CompanySettings } from '@/features/settings/api';
import { createPdf, MARGIN, PAGE_W, pdfDate, pdfFileName, pdfMoney, pdfText } from '@/lib/pdf';
import {
  CONTENT_BOTTOM,
  drawClientBox,
  drawDocumentHeader,
  drawFooter,
  ensureSpace,
  HEAD,
  INK,
  MUTED,
  PANEL,
  RULE,
} from '@/lib/pdf-document';
import type { NoticeInvoice } from './formal-notice';

const RIGHT = PAGE_W - MARGIN;
const frDate = (value: string) => value.slice(0, 10).split('-').reverse().join('/');

export interface FormalNoticePdfInput {
  client: { name: string; billing_address: string | null; siret: string | null };
  invoices: NoticeInvoice[];
  /** Texte de la lettre (modifiable avant impression), paragraphes séparés par une ligne vide. */
  text: string;
  company: CompanySettings;
  logo: string | null;
  now?: Date;
}

/** Lettre de mise en demeure (A4) : destinataire, objet, texte, tableau des factures, signature. */
export async function buildFormalNoticePdf({
  client,
  invoices,
  text,
  company,
  logo,
  now = new Date(),
}: FormalNoticePdfInput) {
  const { doc, table } = await createPdf();
  drawDocumentHeader(doc, company, logo, 'Mise en demeure', '');
  const boxEnd = drawClientBox(doc, 'Destinataire', client, 40);

  let y = Math.max(boxEnd, 60) + 10;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(...MUTED);
  doc.text(pdfText(`${company.city}, le ${pdfDate(now)}`), RIGHT, y, { align: 'right' });
  y += 9;
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...INK);
  doc.text('Lettre recommandée avec accusé de réception', MARGIN, y);
  y += 6;
  doc.setFontSize(10);
  const several = invoices.length > 1;
  const subject = several
    ? `Objet : mise en demeure de payer · factures ${invoices.map((invoice) => invoice.number).join(', ')}`
    : `Objet : mise en demeure de payer · facture ${invoices[0]?.number ?? ''}`;
  const subjectLines = doc.splitTextToSize(pdfText(subject), RIGHT - MARGIN) as string[];
  doc.text(subjectLines, MARGIN, y);
  y += subjectLines.length * 5 + 4;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  const paragraphs = text
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter(Boolean);
  paragraphs.forEach((paragraph, index) => {
    const lines = doc.splitTextToSize(pdfText(paragraph), RIGHT - MARGIN) as string[];
    y = ensureSpace(doc, y, lines.length * 4.6);
    doc.text(lines, MARGIN, y);
    y += lines.length * 4.6 + 3;
    // Tableau des factures après le paragraphe qui les annonce (le deuxième)
    if (index === 1) {
      const body: RowInput[] = invoices.map((invoice) => [
        invoice.number,
        frDate(invoice.issued_at),
        frDate(invoice.due_date),
        pdfMoney(invoice.total_ttc),
        pdfMoney(invoice.balance_due),
      ]);
      const total = invoices.reduce((sum, invoice) => sum + invoice.balance_due, 0);
      y =
        table({
          startY: y,
          margin: { left: MARGIN, right: MARGIN, bottom: 297 - CONTENT_BOTTOM },
          head: [['Facture', 'Date', 'Échéance', 'Montant TTC', 'Reste dû']],
          body,
          foot: [[{ content: 'Total restant dû', colSpan: 4, styles: { halign: 'right' } }, pdfMoney(total)]],
          theme: 'plain',
          styles: {
            font: 'helvetica',
            fontSize: 8.5,
            textColor: INK,
            lineColor: RULE,
            lineWidth: { bottom: 0.25 },
            cellPadding: { top: 2, bottom: 2, left: 2, right: 2 },
          },
          headStyles: { fillColor: HEAD, textColor: MUTED, fontSize: 7.5, fontStyle: 'normal' },
          footStyles: { fillColor: PANEL, fontStyle: 'bold' },
          columnStyles: { 3: { halign: 'right' }, 4: { halign: 'right' } },
        }) + 6;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.5);
      doc.setTextColor(...INK);
    }
  });

  y = ensureSpace(doc, y + 4, 18);
  doc.setFont('helvetica', 'bold');
  doc.text(pdfText(company.legal_name), RIGHT, y, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(...MUTED);
  doc.text('La direction', RIGHT, y + 5, { align: 'right' });

  drawFooter(doc, [
    'Article 1344 du Code civil : mise en demeure de payer. Article L441-10 du Code de commerce : pénalités de retard et indemnité forfaitaire pour frais de recouvrement de 40 €.',
  ]);
  const fileName = pdfFileName('Mise_en_demeure', client.name, now.toISOString().slice(0, 10));
  return { doc, fileName };
}
