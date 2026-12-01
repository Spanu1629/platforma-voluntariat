const at = (time) => new Date(`2027-02-14T${time}:00+02:00`);
const span = (start, end) => ({ startsAt: at(start), endsAt: at(end) });
const interval = (start, end, breaks = [], status = 'VALIDATED') => ({ ...span(start, end), breaks, status });
const minutes = (value) => value * 60_000;
const rules = () => require('../dist/attendance/attendance-rules');

test('clips presence to the shift and subtracts overlapping performed breaks once', () => {
  const { calculateTimesheet } = rules();
  expect(calculateTimesheet(span('09:00', '14:00'), [
    interval('08:45', '14:15', [span('11:00', '11:25'), span('11:15', '11:30')]),
  ])).toEqual({ milliseconds: minutes(270), issues: [] });
});

test('reentry does not earn time between intervals and separate pauses do not satisfy the continuous minimum', () => {
  const { calculateTimesheet } = rules();
  expect(calculateTimesheet(span('09:00', '15:00'), [
    interval('09:00', '11:00', [span('09:30', '09:45')]),
    interval('12:00', '14:00', [span('13:00', '13:15')]),
  ])).toEqual({ milliseconds: minutes(210), issues: ['BREAK_REQUIRED'] });
  expect(calculateTimesheet(span('09:00', '15:00'), [
    interval('09:00', '11:00'), interval('12:00', '13:59'),
  ])).toEqual({ milliseconds: minutes(239), issues: [] });
});

test('pending and open visits cannot contribute automatically, and a rejected scan preserves the audit trail', () => {
  const { calculateTimesheet } = rules();
  expect(calculateTimesheet(span('09:00', '15:00'), [
    interval('09:00', '10:00', [], 'REJECTED'),
    interval('10:00', '11:00', [], 'PENDING'),
    { ...interval('11:00', '12:00'), endsAt: null },
    interval('12:15', '13:15'),
  ])).toEqual({ milliseconds: minutes(60), issues: ['PRESENCE_UNCONFIRMED', 'PRESENCE_OPEN'] });
});

test('clock elapsed time honors the Bucharest DST fold', () => {
  const { calculateTimesheet } = rules();
  const shift = { startsAt: new Date('2027-10-31T03:30:00+03:00'), endsAt: new Date('2027-10-31T03:30:00+02:00') };
  expect(calculateTimesheet(shift, [{ ...shift, breaks: [], status: 'VALIDATED' }]))
    .toEqual({ milliseconds: minutes(60), issues: [] });
});

test('entrance excludes shift end while the checkout window includes its final millisecond', () => {
  const { inScanWindow } = rules();
  const shift = span('09:00', '14:00');
  expect(inScanWindow('CHECK_IN', at('08:44'), shift, 15, 30)).toBe(false);
  expect(inScanWindow('CHECK_IN', at('08:45'), shift, 15, 30)).toBe(true);
  expect(inScanWindow('CHECK_IN', at('14:00'), shift, 15, 30)).toBe(false);
  expect(inScanWindow('CHECK_OUT', at('14:30'), shift, 15, 30)).toBe(true);
  expect(inScanWindow('CHECK_OUT', new Date(+at('14:30') + 1), shift, 15, 30)).toBe(false);
});

test('projects individual presence separately from the shift and the timesheet', () => {
  const { attendancePresence } = rules();
  const shift = { ...span('09:00', '14:00'), canceledAt: null };
  const pending = { startsAt: at('09:00'), endsAt: null, status: 'PENDING', decidedAt: null, breaks: [] };
  const confirmed = { ...pending, status: 'VALIDATED', decidedAt: at('09:01') };
  expect(attendancePresence(shift, [], at('08:59'))).toMatchObject({ shiftStatus: 'UPCOMING', presenceStatus: 'NOT_ARRIVED' });
  expect(attendancePresence(shift, [pending], at('09:00'))).toMatchObject({ shiftStatus: 'ACTIVE', presenceStatus: 'PENDING' });
  expect(attendancePresence(shift, [confirmed], at('11:00'))).toMatchObject({ presenceStatus: 'PRESENT', presenceConfirmed: true });
  expect(attendancePresence(shift, [{ ...confirmed, breaks: [{ endsAt: null }] }], at('11:05')))
    .toMatchObject({ presenceStatus: 'ON_BREAK', presenceConfirmed: true });
  expect(attendancePresence(shift, [{ ...confirmed, endsAt: at('12:00') }], at('12:01')))
    .toMatchObject({ shiftStatus: 'ACTIVE', presenceStatus: 'CHECKED_OUT', presenceConfirmed: true });
  expect(attendancePresence(shift, [{ ...confirmed, endsAt: at('12:00') }, { ...pending, startsAt: at('12:10') }], at('12:11')))
    .toMatchObject({ presenceStatus: 'PENDING', presenceConfirmed: false });
});
