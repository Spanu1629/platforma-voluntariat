import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { localeInput } from '../identity/identity-input';
import { privacyNotice } from './privacy-policy';

@ApiTags('Privacy')
@Controller('privacy')
export class PrivacyPolicyController {
  @Get('policy')
  @ApiOperation({ summary: 'Read the current version of the public privacy notice and minor-friendly summary.' })
  @ApiQuery({ name: 'locale', required: false, enum: ['ro', 'en'] })
  @ApiResponse({ status: 200, schema: {
    type: 'object', required: ['version', 'locale', 'notice', 'minors'],
    properties: { version: { type: 'string' }, locale: { type: 'string', enum: ['ro', 'en'] },
      notice: { type: 'string' }, minors: { type: 'string' } },
  } })
  policy(@Query('locale') locale: unknown) {
    return privacyNotice(localeInput(locale));
  }
}
