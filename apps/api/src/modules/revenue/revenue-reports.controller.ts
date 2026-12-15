import {
  BadRequestException,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  InternalServerErrorException,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Res,
} from '@nestjs/common';
import type { AppAbility } from '@m360/permissions';
import type { Response } from 'express';
import { GraphQLError } from 'graphql';

import { M360ErrorCode } from '../../common/graphql/error-codes.js';
import { CheckPolicies, CurrentAbility } from '../authorisation/policies.decorator.js';
import { CurrentTenant, RequireTenant } from '../identity/decorators.js';
import { RequireFeature, RequireModule } from '../tenancy/entitlement.decorator.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import { RevenueAssuranceService } from './revenue-assurance.service.js';

function mapGraphqlErrorToHttp(err: unknown): never {
  if (err instanceof GraphQLError) {
    const code = err.extensions['code'];
    if (code === M360ErrorCode.Forbidden) throw new ForbiddenException(err.message);
    if (code === M360ErrorCode.NotFound) throw new NotFoundException(err.message);
    if (code === M360ErrorCode.Conflict) throw new ConflictException(err.message);
    if (code === M360ErrorCode.BadUserInput) throw new BadRequestException(err.message);
    throw new InternalServerErrorException(err.message);
  }
  throw err;
}

/**
 * Authenticated, non-coercive M360 Revenue report download controller
 * (`GET /api/v1/revenue/reports/:id/download`). Gated strictly by `revenue` module entitlement
 * (never requires `research` or `connect`), verifying tenant ownership & SHA-256 object integrity.
 */
@Controller('api/v1/revenue')
export class RevenueReportsController {
  constructor(private readonly assurance: RevenueAssuranceService) {}

  @RequireTenant()
  @RequireModule('revenue')
  @RequireFeature('revenue.exposure_recovery')
  @CheckPolicies((ability) => ability.can('read', 'CustomerAccount'))
  @Get('reports/:id/download')
  async downloadReport(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Res() res: Response,
  ): Promise<void> {
    try {
      const file = await this.assurance.downloadRevenueReport(tenant, ability, id);
      res.setHeader('Content-Type', file.contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-M360-Sha256', file.sha256);
      res.status(200).send(file.bytes);
    } catch (err) {
      mapGraphqlErrorToHttp(err);
    }
  }
}
