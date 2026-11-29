import { equalToken, MINUTE } from '../identity/identity-input';
import { IdentitySettings } from '../identity/identity-settings';

export function shiftQr(settings: IdentitySettings, eventId: string, shiftId: string, now: Date) {
  const period = Math.floor(+now / MINUTE);
  const signature = settings.signature('attendance-qr', `${eventId}:${shiftId}:${period}`);
  return {
    code: `v1.${period}.${signature}`,
    expiresAt: new Date((period + 1) * MINUTE),
  };
}

export function validShiftQr(settings: IdentitySettings, eventId: string, shiftId: string, now: Date, code: string) {
  return equalToken(code, shiftQr(settings, eventId, shiftId, now).code);
}
