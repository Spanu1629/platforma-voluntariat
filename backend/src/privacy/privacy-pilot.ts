import { parseCalendarDate } from '../eligibility/eligibility-rules';

export function pilotEvaluationDate() {
  const value = process.env.PRIVACY_PILOT_EVALUATED_ON;
  if (!value) return undefined;
  if (process.env.DOCUMENTS_DEMO !== 'true') {
    throw new Error('Pilot retirement requires a dedicated demonstration environment.');
  }
  const date = parseCalendarDate(value);
  if (!date) throw new Error('Pilot retirement requires a documented evaluation date.');
  return date;
}
