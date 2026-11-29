import {
  BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, HttpCode, NotFoundException,
  Param, Put, Req, Res, UseFilters, UseGuards,
} from '@nestjs/common';
import { ApiBody, ApiHeader, ApiOperation, ApiResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { cookie, cookieOptions, IdentityCsrf, IdentityExceptionFilter, SESSION_COOKIE } from '../identity/identity-http';
import { accountId, input } from '../identity/identity-input';
import { IdentityService } from '../identity/identity.service';
import { accountActive, lockAdministration } from '../identity/identity-store';
import { nowInDatabase } from '../participation/participation-store';
import { ParticipationService } from '../participation/participation.service';
import { PrismaService } from '../prisma.service';

const csrf = { name: 'X-CSRF-Token', required: true };

@ApiTags('Privacy')
@UseFilters(IdentityExceptionFilter)
@UseGuards(IdentityCsrf)
@Controller()
export class PrivacyAccountController {
  constructor(private readonly db: PrismaService, private readonly identity: IdentityService,
    private readonly participation: ParticipationService) {}

  @Delete('identity/account')
  @HttpCode(204)
  @ApiSecurity('session')
  @ApiHeader(csrf)
  @ApiOperation({ summary: 'Close the signed-in account and revoke its access immediately.' })
  @ApiResponse({ status: 204, description: 'Account closed and scheduled for erasure.' })
  @ApiResponse({ status: 409, description: 'The last active administrator cannot close the account.' })
  async close(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    await this.closeAccount(cookie(request, SESSION_COOKIE));
    response.clearCookie(SESSION_COOKIE, cookieOptions);
  }

  @Put('privacy/accounts/:accountId/closure')
  @HttpCode(204)
  @ApiSecurity('session')
  @ApiHeader(csrf)
  @ApiOperation({ summary: 'Complete a verified account closure request as an administrator.' })
  @ApiBody({ schema: {
    type: 'object', additionalProperties: false, required: ['reference'],
    properties: { reference: { type: 'string', maxLength: 120 } },
  } })
  @ApiResponse({ status: 204, description: 'Account closed and scheduled for erasure.' })
  async closeOnRequest(@Req() request: Request, @Param('accountId') target: string, @Body() body: unknown) {
    const { reference } = input(body, ['reference']);
    if (typeof reference !== 'string' || !/^[A-Za-z0-9._ /-]{1,120}$/.test(reference) || !reference.trim()) {
      throw new BadRequestException('A verified request reference is required.');
    }
    await this.closeAccount(cookie(request, SESSION_COOKIE), { target: accountId(target), reference: reference.trim() });
  }

  private async closeAccount(token: string | undefined, request?: { target: string; reference: string }) {
    await this.db.$transaction(async (tx) => {
      await lockAdministration(tx);
      const actor = request
        ? await this.identity.principalWithAccounts(tx, token, [request.target], (account) => {
          if (account.role !== 'ADMIN') throw new ForbiddenException();
        })
        : await this.identity.principal(tx, token);
      const subject = request ? await tx.identityAccount.findFirst({
        where: { id: request.target, organizationId: actor.organizationId },
      }) : actor;
      if (!subject) throw new NotFoundException();
      if (subject.closedAt) return;
      if (subject.role === 'ADMIN' && accountActive(subject) && await tx.identityAccount.count({
        where: { organizationId: actor.organizationId, role: 'ADMIN', disabledAt: null,
          activatedAt: { not: null }, emailVerifiedAt: { not: null } },
      }) <= 1) throw new ConflictException('The last active administrator must remain.');
      const now = await nowInDatabase(tx);
      if (subject.role === 'VOLUNTEER') await this.participation.closeForAccount(tx, subject, now);
      await tx.identityAccount.update({ where: { id: subject.id },
        data: { closedAt: now, disabledAt: now, passwordHash: null, canApprove: false } });
      await tx.identitySession.deleteMany({ where: { accountId: subject.id } });
      await tx.identityAudit.createMany({ data: { actorId: actor.id, targetId: subject.id,
        action: request ? 'ACCOUNT_CLOSED_ON_REQUEST' : 'ACCOUNT_CLOSED', reference: request?.reference, occurredAt: now } });
    });
  }
}
