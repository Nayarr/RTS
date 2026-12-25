import type { PdfFile } from '@/components/PdfPreviewDialog';
import { formatDateTime } from '@/features/repair-orders/constants';
import { createPdf, imageToDataUrl, MARGIN, PAGE_W, pdfFileName, pdfMoney, pdfText } from '@/lib/pdf';
import {
  CONTENT_BOTTOM,
  drawClientBox,
  drawDocumentHeader,
  drawFooter,
  drawMeta,
  drawTotals,
  ensureSpace,
  HEAD,
  INK,
  MUTED,
  PANEL,
  RULE,
} from '@/lib/pdf-document';
import type { ParkingDocumentData } from './api';
import { longDate, monthlyHt, placesLabel, placesOf, round2 } from './domain';
import { amendmentText, documentTitle, durationText, tenantStatements } from './statements';

const WIDTH = PAGE_W - 2 * MARGIN;

/**
 * Contrat de location de parking (ou avenant) : conditions particulières, conditions générales,
 * déclarations et signatures. Même fichier pour le bureau et pour le client (page publique).
 */
export async function buildParkingPdf(
  contract: ParkingDocumentData,
  { logo, signatureUrl }: { logo?: string | null; signatureUrl?: string | null } = {},
): Promise<PdfFile> {
  const kit = await createPdf();
  const { doc, table } = kit;
  const { lessor, tenant } = contract;
  const [logoImage, signature] = await Promise.all([
    logo === undefined ? imageToDataUrl('/icons/icon-512.png') : logo,
    signatureUrl ? imageToDataUrl(signatureUrl) : null,
  ]);
  const fingerprint = contract.live.signed_fingerprint;

  const font = (style: 'normal' | 'bold', size: number, rgb = INK) => {
    doc.setFont('helvetica', style);
    doc.setFontSize(size);
    doc.setTextColor(...rgb);
  };
  let y = 0;
  /** Texte sur toute la largeur, coupé ligne à ligne en bas de page. */
  const write = (
    text: string,
    {
      style = 'normal',
      size = 8.2,
      rgb = INK,
      line = 3.8,
      indent = 0,
      after = 1.3,
    }: {
      style?: 'normal' | 'bold';
      size?: number;
      rgb?: typeof INK;
      line?: number;
      indent?: number;
      after?: number;
    } = {},
  ) => {
    font(style, size, rgb);
    for (const row of doc.splitTextToSize(pdfText(text), WIDTH - indent) as string[]) {
      y = ensureSpace(doc, y, line);
      font(style, size, rgb);
      doc.text(row, MARGIN + indent, y);
      y += line;
    }
    y += after;
  };
  const heading = (text: string) => {
    y = ensureSpace(doc, y + 3, 14);
    write(text.toUpperCase(), { style: 'bold', size: 9.5, line: 4.5, after: 1.5 });
  };

  drawDocumentHeader(
    doc,
    lessor,
    logoImage,
    contract.revision > 1 ? `Avenant n° ${contract.revision - 1}` : 'Contrat de location de parking',
    contract.number,
  );
  const metaEnd = drawMeta(doc, [
    ['Établi le', longDate(contract.created_at)],
    ['Bailleur', lessor.legal_name],
    ...(contract.issued_by ? [['Établi et émis par', contract.issued_by] as [string, string]] : []),
    ['Début du contrat', longDate(contract.start_date)],
    ['Durée', durationText(contract)],
  ]);
  const boxEnd = drawClientBox(
    doc,
    tenant.kind === 'individual' ? 'Locataire' : 'Locataire (professionnel)',
    {
      name: tenant.name,
      billing_address: tenant.address,
      siret: tenant.siret,
      vat_number: tenant.vat_number,
      country: tenant.country,
      foreign_id: tenant.foreign_id,
    },
  );
  y = Math.max(metaEnd, boxEnd) + 8;

  font('bold', 13);
  doc.text(pdfText(documentTitle(contract)), MARGIN, y);
  y += 6;
  const amendment = amendmentText(contract);
  if (amendment) write(amendment, { after: 2 });

  heading('Conditions particulières');
  const conditions: [string, string][] = [
    ['Adresse du parking', contract.site_address.replace(/\s*\n\s*/g, ', ')],
    ['Places louées', placesLabel(placesOf(contract.lines))],
    [
      'Véhicules autorisés',
      contract.vehicles || 'Tout véhicule du Locataire en état de circuler, immatriculé et assuré',
    ],
    ['Paiement', 'Par mois et d’avance, sur facture'],
    ['Dépôt de garantie', contract.deposit > 0 ? pdfMoney(contract.deposit) : 'Aucun'],
    [
      'Contact du Locataire',
      [tenant.contact_name, tenant.email, tenant.phone].filter(Boolean).join(' · ') || '-',
    ],
  ];
  y = table({
    startY: y,
    margin: { left: MARGIN, right: MARGIN, bottom: 297 - CONTENT_BOTTOM },
    body: conditions.map((row) => row.map(pdfText)),
    theme: 'plain',
    styles: {
      font: 'helvetica',
      fontSize: 8.2,
      textColor: INK,
      cellPadding: { top: 1.8, bottom: 1.8, left: 3, right: 3 },
      lineColor: RULE,
      lineWidth: { bottom: 0.2 },
    },
    columnStyles: { 0: { cellWidth: 45, textColor: MUTED } },
  });
  y = table({
    startY: y + 5,
    margin: { left: MARGIN, right: MARGIN, bottom: 297 - CONTENT_BOTTOM },
    head: [['Emplacements', 'Nombre', 'Loyer HT / place / mois', 'Total HT / mois']],
    body: contract.lines.map((line) => [
      pdfText(line.label || 'Place de parking'),
      String(line.quantity),
      pdfMoney(line.unit_price),
      pdfMoney(round2(line.quantity * line.unit_price)),
    ]),
    theme: 'plain',
    styles: {
      font: 'helvetica',
      fontSize: 8.2,
      textColor: INK,
      cellPadding: { top: 2.6, bottom: 2.6, left: 3, right: 3 },
      lineColor: RULE,
      lineWidth: { bottom: 0.2 },
    },
    headStyles: { fillColor: HEAD, textColor: MUTED, fontSize: 7, fontStyle: 'normal' },
    columnStyles: { 1: { cellWidth: 20 }, 2: { cellWidth: 42 }, 3: { cellWidth: 36 } },
    didParseCell: ({ column, cell }) => {
      if (column.index > 0) cell.styles.halign = 'right';
    },
  });
  const ht = monthlyHt(contract.lines);
  const vat = round2((ht * contract.vat_rate) / 100);
  y = ensureSpace(doc, y + 5, 44);
  font('normal', 7.6, MUTED);
  doc.text(pdfText('Loyer total, par mois :'), 120, y + 1);
  y =
    drawTotals(
      doc,
      { ht, vat, ttc: round2(ht + vat), rates: [{ rate: contract.vat_rate, amount: vat }], offered: 0 },
      y + 3,
      contract.vat_rate,
    ) + 4;

  heading('Conditions générales');
  contract.terms.forEach((article, index) => {
    y = ensureSpace(doc, y, 12);
    write(`Article ${index + 1} - ${article.title}`, { style: 'bold', size: 8.4, after: 0.6 });
    for (const paragraph of article.paragraphs)
      write(paragraph, { size: 7.8, line: 3.5, after: 0.9, indent: paragraph.startsWith('• ') ? 4 : 0 });
    y += 1.4;
  });

  heading(contract.signed_at ? 'Déclarations du Locataire' : 'Déclarations à accepter lors de la signature');
  const signedOn = (contract.signed_at ?? new Date().toISOString()).slice(0, 10);
  for (const statement of tenantStatements(contract, signedOn)) write(`• ${statement}`, { size: 8 });

  // Signatures : un cadre par partie, jamais coupé entre deux pages
  // Signé sans l'image (copie du client) : cadre plus bas, le nom et la date suffisent
  const boxHeight = contract.signed_at && !signature ? 26 : 48;
  y = ensureSpace(doc, y + 3, boxHeight + 4);
  const half = (WIDTH - 6) / 2;
  const box = (x: number, title: string, lines: string[]) => {
    doc.setFillColor(...PANEL);
    doc.roundedRect(x, y, half, boxHeight, 2.5, 2.5, 'F');
    font('bold', 7, MUTED);
    doc.text(title.toUpperCase(), x + 5, y + 6);
    font('normal', 8);
    doc.text(
      lines.flatMap((line) => doc.splitTextToSize(pdfText(line), half - 10) as string[]),
      x + 5,
      y + 11.5,
    );
  };
  box(MARGIN, 'Le Bailleur', [
    lessor.legal_name,
    contract.issued_by
      ? `Contrat établi et émis par ${contract.issued_by}`
      : 'Contrat établi et émis par le Bailleur',
    `le ${longDate(contract.created_at)}`,
  ]);
  box(
    MARGIN + half + 6,
    'Le Locataire',
    contract.signed_at
      ? [
          tenant.name,
          `Signé électroniquement par ${contract.signer_name ?? '-'}`,
          `le ${formatDateTime(contract.signed_at)}`,
        ]
      : [tenant.name, 'Nom, date et signature :'],
  );
  if (signature) {
    try {
      doc.addImage(signature, 'PNG', MARGIN + half + 11, y + 23, 54, 22, 'signature', 'FAST');
    } catch {
      // Image illisible : le nom, la date et l'empreinte restent imprimés.
    }
  }
  y += boxHeight + 5;
  if (fingerprint)
    write(`Empreinte du document signé (SHA-256) : ${fingerprint}`, { size: 6.6, rgb: MUTED, line: 3.2 });

  drawFooter(doc, [
    `${documentTitle(contract)} · ${contract.number}${contract.signed_at ? '' : ' · exemplaire non signé'}`,
  ]);
  return {
    blob: doc.output('blob'),
    fileName: pdfFileName(
      contract.revision > 1 ? `Avenant-${contract.revision - 1}` : 'Contrat-parking',
      contract.number,
      contract.signed_at ? 'signe' : null,
    ),
  };
}
