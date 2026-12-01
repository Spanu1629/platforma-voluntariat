test('the installed pilot discloses Stockholm in both languages and has its own acknowledgment version', () => {
  const prior = process.env.PRIVACY_AWS_REGION;
  try {
    let baseline;
    delete process.env.PRIVACY_AWS_REGION;
    jest.isolateModules(() => {
      baseline = require('../dist/privacy/privacy-policy').privacyNotice('en');
    });
    process.env.PRIVACY_AWS_REGION = 'eu-north-1';
    jest.isolateModules(() => {
      const { privacyNotice, privacyVersion } = require('../dist/privacy/privacy-policy');
      for (const locale of ['ro', 'en']) {
        const policy = privacyNotice(locale);
        expect(policy.notice).toContain('Stockholm');
        expect(policy.notice).not.toContain('Frankfurt');
        expect(policy.version).toBe(privacyVersion);
      }
      expect(privacyVersion).not.toBe(baseline.version);
      expect(baseline.notice).toContain('Frankfurt');
    });
  } finally {
    if (prior === undefined) delete process.env.PRIVACY_AWS_REGION;
    else process.env.PRIVACY_AWS_REGION = prior;
  }
});
