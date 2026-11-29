import PDFDocument from 'pdfkit';
import type { CertificateIssue } from '../generated/prisma/client';
import { dateString, type CertificateSnapshot } from './certificate-source';

export const demoSeries = 'DEMO';
export const templateVersion = 1;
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

export async function certificatePdf(row: CertificateIssue, snapshot: CertificateSnapshot, kind: PdfKind) {
  if (row.templateVersion !== templateVersion) throw new Error('Unsupported certificate template version.');
  const title = kind === 'certificate' ? 'Certificat de voluntariat' : 'Raport de activitate';
  const pdf = new PDFDocument({ size: 'A4', margin: 54, info: { Title: title, CreationDate: row.issuedAt } });
  const chunks: Buffer[] = [];
  const result = new Promise<Buffer>((resolve, reject) => {
    pdf.on('data', (bytes: Buffer) => chunks.push(bytes));
    pdf.once('end', () => resolve(Buffer.concat(chunks)));
    pdf.once('error', reject);
  });
  const mark = () => {
    pdf.font(bold).fontSize(10).fillColor('#712817').text(demoMark).moveDown();
    pdf.font(regular).fontSize(10).fillColor('#1f352d');
  };
  pdf.on('pageAdded', mark);
  try {
    mark();
    pdf.font(bold).fontSize(20).text(title).moveDown(0.3);
    pdf.font(regular).fontSize(10).text(`VolunTrack • ${row.series}-${row.number} • ${dateString(row.issuedAt)}`).moveDown();
    pdf.text(`Voluntar: ${snapshot.volunteerName}`);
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
    pdf.end();
    return await result;
  } catch (error) {
    pdf.destroy();
    throw error;
  }
}
