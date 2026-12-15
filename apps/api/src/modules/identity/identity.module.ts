import { Global, Module } from '@nestjs/common';
import { OidcTokenVerifier } from '@m360/auth';

import { API_CONFIG, type ApiConfig } from '../../config/api-config.js';
import { IdentityResolver } from './identity.resolver.js';
import { OidcAuthGuard } from './oidc-auth.guard.js';

@Global()
@Module({
  providers: [
    {
      provide: OidcTokenVerifier,
      inject: [API_CONFIG],
      useFactory: (config: ApiConfig) =>
        new OidcTokenVerifier({
          issuer: config.oidc.issuer,
          ...(config.oidc.jwksUri ? { jwksUri: config.oidc.jwksUri } : {}),
          audience: config.oidc.audience,
          // Keep 5 s anti-flood cooldown outside tests; allow instant JWKS rotation tests when NODE_ENV=test.
          jwksCooldownMs: config.nodeEnv === 'test' ? 0 : 5_000,
        }),
    },
    OidcAuthGuard,
    IdentityResolver,
  ],
  exports: [OidcTokenVerifier, OidcAuthGuard],
})
export class IdentityModule {}
