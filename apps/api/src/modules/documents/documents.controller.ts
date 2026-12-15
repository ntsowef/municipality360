import {
  BadRequestException,
  Body,
  Controller,
  Get,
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
import { CheckPolicies, CorrelationId, CurrentAbility } from '../authorisation/policies.decorator.js';
import { CurrentPrincipal, CurrentTenant, RequireTenant } from '../identity/decorators.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import { DocumentService } from './document.service.js';
import { UploadDocumentBody, type DocumentRecordType } from './document.types.js';

function mapGraphqlErrorToHttp(err: unknown): never {
  if (err && typeof err === 'object' && 'extensions' in err) {
    const ext = (err as { message?: string; extensions?: { code?: string } }).extensions;
    const msg = (err as { message?: string }).message ?? 'Request failed.';
    if (ext?.code === M360ErrorCode.NotFound) throw new NotFoundException(msg);
    if (ext?.code === M360ErrorCode.BadUserInput) throw new BadRequestException(msg);
    if (ext?.code === M360ErrorCode.Forbidden) throw new HttpException(msg, HttpStatus.FORBIDDEN);
  }
  throw err;
}

/**
 * Secure REST endpoints for tenant document upload and authenticated streaming download (REST_API §3, TEN-5).
 * Guarded globally by OidcAuthGuard + TenantGuard (@RequireTenant) + PoliciesGuard (@CheckPolicies).
 */
@RequireTenant()
@Controller('api/v1/documents')
export class DocumentsController {
  constructor(private readonly service: DocumentService) {}

  @Post()
  @CheckPolicies((ability) => ability.can('create', 'Document'))
  async upload(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Body() body: UploadDocumentBody,
  ): Promise<DocumentRecordType> {
    try {
      return await this.service.upload(tenant, principal, ability, body, correlationId);
    } catch (err) {
      mapGraphqlErrorToHttp(err);
    }
  }

  @Get(':id/download')
  @CheckPolicies((ability) => ability.can('read', 'Document'))
  async download(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Res() res: Response,
  ): Promise<void> {
    try {
      const file = await this.service.download(tenant, ability, id);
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
