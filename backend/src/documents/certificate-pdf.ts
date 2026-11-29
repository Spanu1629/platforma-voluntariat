import PDFDocument from 'pdfkit';
import type { OfficialPdfFields } from './certificate-policy';
import { localDate } from '../eligibility/eligibility-rules';
import type { CertificateIssue } from '../generated/prisma/client';
import { dateString, type CertificateSnapshot } from './certificate-source';

export const demoSeries = 'DEMO';
export const templateVersion = 1;
export const officialTemplateVersion = 2;

export function documentNumber(row: Pick<CertificateIssue, 'mode' | 'series' | 'number' | 'templateVersion'>) {
  return row.series + '-' + (row.mode === 'OFFICIAL' && row.templateVersion === officialTemplateVersion ? String(row.number).padStart(4, '0') : row.number);
}
export const demoMark = 'DEMONSTRAȚIE — nu atestă activitate de voluntariat';
export type PdfKind = 'certificate' | 'report';
const regular = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';
const bold = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';

function duration(milliseconds: number) {
  const minutes = Math.floor(milliseconds / 60_000);
  const remainder = milliseconds % 60_000;
  const seconds = (remainder / 1000).toLocaleString('ro-RO', { maximumFractionDigits: 3 });
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min${remainder ? ` ${seconds} s` : ''}`;
}

export async function certificatePdf(row: CertificateIssue, snapshot: CertificateSnapshot, kind: PdfKind, official?: OfficialPdfFields) {
  if (row.mode === 'OFFICIAL' && row.templateVersion === templateVersion) {
    const original = snapshot.legacyPdfs?.[kind];
    if (!original?.startsWith('JVBERi0')) throw new Error('Original official document is missing.');
    return Buffer.from(original, 'base64');
  }
  if (row.mode === 'OFFICIAL' ? row.templateVersion !== officialTemplateVersion || !official : row.templateVersion !== templateVersion) {
    throw new Error('Unsupported certificate template version or mode.');
  }
  const title = kind === 'certificate' ? official?.certificateTitle ?? 'Certificat de voluntariat'
    : official?.reportTitle ?? 'Raport de activitate';
  const pdf = new PDFDocument({ size: 'A4', margin: 54, info: { Title: title, CreationDate: row.issuedAt } });
  const chunks: Buffer[] = [];
  const result = new Promise<Buffer>((resolve, reject) => {
    pdf.on('data', (bytes: Buffer) => chunks.push(bytes));
    pdf.once('end', () => resolve(Buffer.concat(chunks)));
    pdf.once('error', reject);
  });
  const mark = () => {
    if (row.mode === 'DEMO') pdf.font(bold).fontSize(10).fillColor('#712817').text(demoMark).moveDown();
    pdf.font(regular).fontSize(10).fillColor('#1f352d');
  };
  pdf.on('pageAdded', mark);
  try {
    mark();
    pdf.font(bold).fontSize(20).text(title).moveDown(0.3);
    pdf.font(regular).fontSize(10).text(`${official?.hostName ?? 'VolunTrack'} • ${documentNumber(row)} • ${localDate(row.issuedAt)}`).moveDown();
    if (official) pdf.text(official.hostIdentification).moveDown();
    pdf.text(`Voluntar: ${snapshot.volunteerName}`);
    if (official) {
      pdf.text(`Data nașterii: ${official.volunteerBirthDate} · Localitate: ${official.volunteerLocality}`);
      pdf.text('CNP: _________________________');
    }
    pdf.text(`Eveniment: ${snapshot.eventTitle}`);
    pdf.text(`Contract: ${snapshot.contractNumber} / ${snapshot.contractDate}`);
    pdf.text(`Perioada: ${dateString(row.from)} – ${dateString(row.to)}`);
    pdf.text(`Timp validat: ${duration(snapshot.milliseconds)}`).moveDown();
    if (kind === 'report') {
      pdf.font(bold).text('Activități și atribuții').font(regular);
      for (const activity of snapshot.activities) {
        pdf.text(`${activity.day} • ${activity.role} • ${duration(activity.milliseconds)}`);
        if (activity.tasks) pdf.text(activity.tasks, { indent: 12 });
        pdf.moveDown(0.3);
      }
      pdf.moveDown().font(bold).text('Competențe confirmate').font(regular);
      for (const skill of snapshot.skills) pdf.text(skill, { indent: 12 });
    }
    if (official) {
      if (kind === 'certificate') pdf.text(official.responsibilityStatement).moveDown();
      pdf.font(bold).text('Semnare olografă').font(regular).moveDown();
      pdf.text(`Coordonator: ${official.coordinatorName}`).text('Semnătură: _________________________').moveDown();
      pdf.text(`Reprezentant legal: ${official.legalRepresentative}`).text('Semnătură: _________________________');
    }
    pdf.end();
    return await result;
  } catch (error) {
    pdf.destroy();
    throw error;
  }
}
