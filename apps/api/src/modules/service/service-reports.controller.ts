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
import { ServiceControlTowerService } from './service-control-tower.service.js';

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
 * Authenticated, non-coercive M360 Service report download controller
 * (`GET /api/v1/service/reports/:id/download`). Gated strictly by `service` module entitlement
 * (never requires `research`, `connect`, or `revenue`), verifying tenant ownership & SHA-256 integrity.
 */
@Controller('api/v1/service')
export class ServiceReportsController {
  constructor(private readonly controlTower: ServiceControlTowerService) {}

  @RequireTenant()
  @RequireModule('service')
  @RequireFeature('service.sla_assurance')
  @CheckPolicies((ability) => ability.can('read', 'ServiceRequest'))
  @Get('reports/:id/download')
  async downloadReport(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Res() res: Response,
  ): Promise<void> {
    try {
      const file = await this.controlTower.downloadServiceReport(tenant, ability, id);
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
