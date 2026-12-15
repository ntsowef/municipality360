# ADR-0008: Identity via Keycloak or municipal OIDC, MFA mandatory

- **Status:** Proposed · **Date:** 2026-12-12

## Context
Municipalities may have their own identity providers (often Microsoft Entra ID or Active Directory). MFA is required. The platform must not store passwords.

## Decision
The API is an OIDC resource server. Keycloak 26 is the default IdP and federation broker; a tenant may configure its own OIDC/SAML IdP (directly or brokered through Keycloak). MFA is enforced by the IdP and verified by the API via `acr`/`amr` claims (configurable). Authorisation (roles and scopes) is managed in M360, mapped from the IdP subject.

## Consequences
- Municipal single sign-on is possible; no password handling in the application.
- MFA verification depends on IdP claims, which differ by provider; claim mapping must be configurable and tested per tenant.
