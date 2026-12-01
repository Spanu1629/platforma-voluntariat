const { PrismaPg } = require('@prisma/adapter-pg');
const { PrismaClient } = require('../dist/generated/prisma/client');

const quotaUrl = process.env.TEST_PROVIDER_QUOTA_URL;
const suite = quotaUrl ? describe : describe.skip;

suite('shared provider quotas', () => {
  let owner;
  let staging;
  let presentation;
  const object = '11111111-1111-4111-8111-111111111111';
  const secondObject = '22222222-2222-4222-8222-222222222222';
  const client = (connectionString) => new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

  const reserve = async (database, action, namespace = null, id = null, bytes = null) => {
    const [row] = await database.$queryRaw`
      SELECT provider_quota.reserve(${action}, ${namespace}, ${id}::uuid, ${bytes}::integer) AS result
    `;
    return row.result;
  };

  beforeAll(() => {
    owner = client(quotaUrl);
    staging = client(process.env.TEST_PROVIDER_QUOTA_STAGE_URL);
    presentation = client(process.env.TEST_PROVIDER_QUOTA_PRESENTATION_URL);
  });

  afterAll(async () => {
    await Promise.all([owner.$disconnect(), staging.$disconnect(), presentation.$disconnect()]);
  });

  test('closed without a current provider check and retains a single cross-environment cap under concurrency', async () => {
    expect(await reserve(staging, 'r2_read')).toBe('unavailable');
    await owner.$executeRaw`
      INSERT INTO provider_quota.checks (provider, verified_through) VALUES ('r2', now() + interval '1 hour')
    `;
    await owner.$executeRaw`UPDATE provider_quota.limits SET ceiling = 6 WHERE meter = 'r2_read'`;
    const results = await Promise.all(Array.from({ length: 18 }, (_, index) =>
      reserve(index % 2 ? staging : presentation, 'r2_read')));
    expect(results.filter((decision) => decision === 'allowed')).toHaveLength(6);
    expect(results.filter((decision) => decision === 'limit')).toHaveLength(12);
    await staging.$disconnect();
    staging = client(process.env.TEST_PROVIDER_QUOTA_STAGE_URL);
    expect(await reserve(staging, 'r2_read')).toBe('limit');
  });

  test('counts attempts separately and keeps bytes reserved until a confirmed deletion', async () => {
    await owner.$executeRaw`UPDATE provider_quota.limits SET ceiling = 5 WHERE meter = 'r2_storage'`;
    await owner.$executeRaw`UPDATE provider_quota.limits SET ceiling = 4 WHERE meter = 'r2_write'`;
    expect(await reserve(staging, 'r2_put', 'stage', object, 4)).toBe('allowed');
    expect(await reserve(staging, 'r2_put', 'stage', object, 4)).toBe('allowed');
    expect(await reserve(presentation, 'r2_put', 'presentation', secondObject, 2)).toBe('limit');
    expect(await reserve(staging, 'r2_delete', 'stage', object)).toBe('allowed');
    expect(await reserve(presentation, 'r2_put', 'presentation', secondObject, 2)).toBe('limit');
    expect(await reserve(staging, 'r2_deleted', 'stage', object)).toBe('allowed');
    expect(await reserve(presentation, 'r2_put', 'presentation', secondObject, 2)).toBe('allowed');
    expect(await reserve(presentation, 'r2_put', 'presentation', secondObject, 2)).toBe('allowed');
    expect(await reserve(presentation, 'r2_put', 'presentation', secondObject, 2)).toBe('limit');
  });

  test('preserves space for identity messages and applies both daily and monthly mail ceilings', async () => {
    await owner.$executeRaw`
      INSERT INTO provider_quota.checks (provider, verified_through) VALUES ('resend', now() + interval '1 hour')
    `;
    await owner.$executeRaw`UPDATE provider_quota.limits SET ceiling = 2 WHERE meter = 'resend_announcements_daily'`;
    await owner.$executeRaw`UPDATE provider_quota.limits SET ceiling = 3 WHERE meter = 'resend_daily'`;
    expect(await reserve(staging, 'resend_announcement')).toBe('allowed');
    expect(await reserve(presentation, 'resend_announcement')).toBe('allowed');
    expect(await reserve(staging, 'resend_announcement')).toBe('limit');
    expect(await reserve(staging, 'resend_identity')).toBe('allowed');
    expect(await reserve(presentation, 'resend_identity')).toBe('limit');
    await owner.$executeRaw`UPDATE provider_quota.limits SET ceiling = 10 WHERE meter = 'resend_daily'`;
    await owner.$executeRaw`UPDATE provider_quota.limits SET ceiling = 3 WHERE meter = 'resend_monthly'`;
    expect(await reserve(presentation, 'resend_identity')).toBe('limit');
  });

  test('a disconnected check cannot admit operations and runtime roles cannot alter budgets', async () => {
    await expect(staging.$executeRaw`UPDATE provider_quota.limits SET ceiling = 1`).rejects.toThrow();
    await expect(staging.$executeRaw`UPDATE provider_quota.checks SET verified_through = now()`).rejects.toThrow();
    await owner.$executeRaw`UPDATE provider_quota.checks SET verified_through = now() - interval '1 minute'`;
    expect(await reserve(staging, 'r2_read')).toBe('unavailable');
    expect(await reserve(presentation, 'resend_identity')).toBe('unavailable');
  });

  test('caps a request flood and cannot debit an object in a different environment', async () => {
    await owner.$executeRaw`UPDATE provider_quota.checks SET verified_through = now() + interval '1 hour'`;
    await owner.$executeRaw`UPDATE provider_quota.limits SET ceiling = 10 WHERE meter = 'resend_monthly'`;
    const subject = 'A'.repeat(43);
    const attempts = await Promise.all(Array.from({ length: 72 }, () => reserve(staging, 'resend_request', subject)));
    expect(attempts.filter((decision) => decision === 'allowed')).toHaveLength(60);
    expect(attempts.filter((decision) => decision === 'rate')).toHaveLength(12);
    expect(await reserve(staging, 'resend_request', null)).toBe('unavailable');
    expect(await reserve(presentation, 'resend_request', subject)).toBe('allowed');
    expect(await reserve(staging, 'r2_delete', 'presentation', secondObject)).toBe('unavailable');
  });
  test('counts earlier minutes across a fixed-window boundary', async () => {
    const subject = 'B'.repeat(43);
    await owner.$executeRaw`
      INSERT INTO provider_quota.request_rate (namespace, action, subject, bucket, attempts)
      VALUES ('stage', 'resend_request', ${subject}, date_trunc('minute', now()) - interval '1 minute', 59)
    `;
    expect(await reserve(staging, 'resend_request', subject)).toBe('allowed');
    expect(await reserve(staging, 'resend_request', subject)).toBe('rate');
  });

});

test('remote image operations cannot reach the SDK when the quota ledger is unavailable', async () => {
  const { S3Client } = require('@aws-sdk/client-s3');
  const { MediaStorage } = require('../dist/media/media-storage');
  const { ProviderQuota } = require('../dist/provider-quota');
  const environment = process.env;
  process.env = { ...environment, MEDIA_S3_ENDPOINT: 'https://storage.example.invalid',
    MEDIA_S3_BUCKET: 'synthetic', MEDIA_S3_ACCESS_KEY_ID: 'synthetic-id', MEDIA_S3_SECRET_ACCESS_KEY: 'synthetic-value',
    PROVIDER_QUOTA_DATABASE_URL: '', PROVIDER_QUOTA_SCOPE: 'stage' };
  const send = jest.spyOn(S3Client.prototype, 'send').mockRejectedValue(new Error('Unexpected provider request'));
  const storage = new MediaStorage(new ProviderQuota());
  const id = '33333333-3333-4333-8333-333333333333';
  try {
    for (const operation of [
      () => storage.put(id, Buffer.from('synthetic')),
      () => storage.get(id),
      () => storage.remove(id),
    ]) await expect(operation()).rejects.toMatchObject({ decision: 'unavailable' });
    expect(send).not.toHaveBeenCalled();
  } finally {
    storage.onModuleDestroy();
    send.mockRestore();
    process.env = environment;
  }
});
