const assert = require('node:assert/strict');
const test = require('node:test');
const { buildWindows, demoId, assertStaging } = require('./staging-demo.cjs');

test('staging data require the demonstrative staging origin and never execute in primary', () => {
  const stage = { IDENTITY_PUBLIC_URL: 'https://staging.voluntrack.dev', DOCUMENTS_DEMO: 'true', PROVIDER_QUOTA_SCOPE: 'stage' };
  assert.doesNotThrow(() => assertStaging(stage));
  assert.throws(() => assertStaging({ ...stage, IDENTITY_PUBLIC_URL: 'https://voluntrack.dev' }));
  assert.throws(() => assertStaging({ ...stage, PROVIDER_QUOTA_SCOPE: 'primary' }));
});

test('windows include live, historical, overlapping and sequential scenarios', () => {
  const now = new Date('2026-12-01T22:17:00+02:00');
  const shifts = buildWindows(now, { breakThresholdMinutes: 240, minimumBreakMinutes: 30 });
  assert.equal(shifts.length, 7);
  const byName = (name) => shifts.find((row) => row.name === name);
  for (const name of ['active-qr', 'active-long']) {
    const row = byName(name);
    assert.ok(row.startsAt <= now && now < row.endsAt);
  }
  assert.equal(+byName('active-long').endsAt - +byName('active-long').startsAt, 240 * 60_000);
  assert.equal(+byName('active-long').pause.endsAt - +byName('active-long').pause.startsAt, 30 * 60_000);
  assert.ok(byName('history-document').endsAt < now);
  assert.ok(byName('future-open').endsAt > byName('future-overlap').startsAt);
  assert.equal(+byName('future-sequence').startsAt - +byName('future-open').endsAt, 30 * 60_000);
  assert.equal(demoId('slot', 'window-1'), demoId('slot', 'window-1'));
  assert.notEqual(demoId('slot', 'window-1'), demoId('slot', 'window-2'));
});
