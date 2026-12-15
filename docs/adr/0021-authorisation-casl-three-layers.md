# ADR-0021: Authorisation with NestJS guards and CASL at three layers

- **Status:** Proposed · **Date:** 2026-12-12

## Context

The brief requires role- and attribute-based authorisation, department, municipality and geographic restrictions, field-level restrictions, service accounts, and enforcement at the resolver, application-service and repository boundaries. Client-supplied municipality identifiers must never be trusted on their own.

## Decision

- **Authentication:** OIDC bearer tokens (Keycloak or a municipal IdP, ADR-0008) validated with `jose` against the issuer's JWKS (cached, rotated). Issuer, audience, expiry and MFA claims (`acr`/`amr`, configurable per tenant) are checked. Machine clients use the client-credentials flow and service-account roles.
- **Principal:** built per request from the token and the tenant's role assignments: `{ subject, tenantId, roles, scopes: { orgUnits, geoAreas, modules, sourceSystems }, mfa, isServiceAccount }`.
- **Policies:** CASL abilities (`packages/permissions`) built from the principal. Rules use subjects (`ExceptionCase`, `Finding`, `ConfigVersion`, …), actions (`read`, `create`, `transition`, `approve`, `export`, `unmask`) and conditions on attributes (for example `{ orgUnitId: { $in: scopes.orgUnits } }`).
- **Three enforcement layers:**
  1. **Resolver/controller:** a global `AuthGuard` (authenticated, MFA asserted, tenant selected and allowed) plus `@CheckPolicies(...)` for coarse permission.
  2. **Application service:** object-level checks on the loaded entity (`ability.can('transition', caseEntity)`), segregation of duties (investigator ≠ verifier).
  3. **Repository:** queries are scoped by tenant (RLS, ADR-0015) and by `accessibleBy(ability)` conditions translated to Prisma `where` (`@casl/prisma`), so lists can never include out-of-scope rows.
- **Field-level:** sensitive fields (for example account references) are resolved through a field middleware that masks unless the principal holds `unmask` on that subject. Every unmask is audited.
- **Deny by default:** a resolver without a policy decorator fails a CI check (authorisation matrix, [TEST_PLAN §5](../TEST_PLAN.md)).

## Consequences

- Policy logic lives in one package and is unit-testable. The same abilities can drive UI affordances.
- Three layers cost some duplication, but a gap in one layer does not expose data.
