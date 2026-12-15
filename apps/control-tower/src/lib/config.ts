export interface ControlTowerConfig {
  apiUrl: string;
  oidcIssuerUrl: string;
  oidcClientId: string;
}

export function getControlTowerConfig(): ControlTowerConfig {
  return {
    apiUrl: process.env.NEXT_PUBLIC_API_URL ?? 'http://127.0.0.1:36400/graphql',
    oidcIssuerUrl: process.env.NEXT_PUBLIC_OIDC_ISSUER_URL ?? 'http://127.0.0.1:36080/realms/m360',
    oidcClientId: process.env.NEXT_PUBLIC_OIDC_CLIENT_ID ?? 'm360-web',
  };
}
