import { Injectable, Module, type OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client';

export class ProviderQuotaError extends Error {
  constructor(readonly decision: 'limit' | 'unavailable' | 'rate') {
    super(decision === 'limit' ? 'The provider quota has been reached.' :
      decision === 'rate' ? 'Too many requests. Try again later.' :
        'The provider quota could not be verified.');
  }
}

type Action = 'r2_put' | 'r2_read' | 'r2_public_read' | 'r2_delete' | 'r2_deleted' |
  'resend_identity' | 'resend_announcement' | 'resend_request';

@Injectable()
export class ProviderQuota implements OnModuleDestroy {
  private readonly ledger?: PrismaClient;
  private readonly scope = process.env.PROVIDER_QUOTA_SCOPE;

  constructor() {
    const connectionString = process.env.PROVIDER_QUOTA_DATABASE_URL;
    if (connectionString) {
      this.ledger = new PrismaClient({ adapter: new PrismaPg({
        connectionString, max: 4, connectionTimeoutMillis: 2000, statement_timeout: 3000,
      }) });
    }
  }

  async reserve(action: Action, key: string | null = null, id: string | null = null, bytes: number | null = null) {
    if (!this.ledger || !this.scope) throw new ProviderQuotaError('unavailable');
    const target = id ? this.scope : key;
    let decision: string | undefined;
    try {
      const [row] = await this.ledger.$queryRaw<{ result: string }[]>`
        SELECT provider_quota.reserve(${action}, ${target}, ${id}::uuid, ${bytes}::integer) AS result
      `;
      decision = row?.result;
    } catch {
      throw new ProviderQuotaError('unavailable');
    }
    if (decision !== 'allowed') {
      throw new ProviderQuotaError(decision === 'limit' || decision === 'rate' ? decision : 'unavailable');
    }
  }

  async onModuleDestroy() {
    await this.ledger?.$disconnect();
  }
}

@Module({ providers: [ProviderQuota], exports: [ProviderQuota] })
export class ProviderQuotaModule {}
