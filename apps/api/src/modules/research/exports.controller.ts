import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
} from '@nestjs/common';
import type { AuthenticatedPrincipal } from '@m360/auth';
import type { AppAbility } from '@m360/permissions';
import type { Response } from 'express';

import { M360ErrorCode } from '../../common/graphql/error-codes.js';
import {
  CheckPolicies,
  CorrelationId,
  CurrentAbility,
  IdempotencyKeyHeader,
} from '../authorisation/policies.decorator.js';
import { CurrentPrincipal, CurrentTenant, RequireTenant } from '../identity/decorators.js';
import { RequireFeature, RequireModule } from '../tenancy/entitlement.decorator.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import { ResearchService } from './research.service.js';
import { RequestExportBody, type ResearchExportJobType } from './research.types.js';

function mapErrorToHttp(err: unknown): never {
  if (err && typeof err === 'object' && 'extensions' in err) {
    const ext = (err as { message?: string; extensions?: { code?: string } }).extensions;
    const msg = (err as { message?: string }).message ?? 'Request failed.';
    if (ext?.code === M360ErrorCode.NotFound) throw new NotFoundException(msg);
    if (ext?.code === M360ErrorCode.BadUserInput) throw new BadRequestException(msg);
    if (ext?.code === M360ErrorCode.Conflict) throw new ConflictException(msg);
    if (ext?.code === M360ErrorCode.Forbidden) throw new HttpException(msg, HttpStatus.FORBIDDEN);
  }
  throw err;
}

/**
 * REST endpoints for asynchronous attributed CSV/XLSX Research exports (docs/REST_API.md §2 & §7, E8-6).
 * Guarded by OIDC + MFA + TenantGuard + ModuleEntitlementGuard (`research`) + CASL PoliciesGuard.
 */
@RequireTenant()
@RequireModule('research')
@RequireFeature('research.peer_comparisons')
@Controller('api/v1/exports')
export class ExportsController {
  constructor(private readonly service: ResearchService) {}

  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  @CheckPolicies((ability) => ability.can('create', 'ResearchExport'))
  async createExport(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @IdempotencyKeyHeader() idempotencyKey: string | undefined,
    @Body() body: RequestExportBody,
  ): Promise<ResearchExportJobType> {
    try {
      return await this.service.requestExport(
        tenant,
        principal,
        ability,
        body,
        correlationId,
        idempotencyKey,
      );
    } catch (err) {
      mapErrorToHttp(err);
    }
  }

  @Get(':id')
  @CheckPolicies((ability) => ability.can('read', 'ResearchExport'))
  async getExport(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<ResearchExportJobType> {
    try {
      return await this.service.getExportById(tenant, ability, id);
    } catch (err) {
      mapErrorToHttp(err);
    }
  }

  @Get(':id/download')
  @CheckPolicies((ability) => ability.can('read', 'ResearchExport'))
  async downloadExport(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Res() res: Response,
  ): Promise<void> {
    try {
      const file = await this.service.downloadExport(tenant, ability, id);
      res.setHeader('Content-Type', file.contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-M360-Sha256', file.sha256);
      res.status(200).send(file.bytes);
    } catch (err) {
      mapErrorToHttp(err);
    }
  }
}
