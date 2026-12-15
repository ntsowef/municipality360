'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

import { setSessionTokens } from '@/lib/auth-store';
import { getControlTowerConfig } from '@/lib/config';
import { consumePkceHandshake, exchangeCodeForTokens } from '@/lib/pkce';

export default function OidcCallbackPage() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const idpError = params.get('error_description') ?? params.get('error');
    if (idpError) {
      setError(`Sign-in cancelled or rejected by identity provider: ${idpError}`);
      return;
    }

    const code = params.get('code');
    const state = params.get('state');
    if (!code) {
      setError('Missing authorization code in callback.');
      return;
    }

    const config = getControlTowerConfig();
    let codeVerifier: string;
    try {
      codeVerifier = consumePkceHandshake(state);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid OIDC handshake.');
      return;
    }

    void exchangeCodeForTokens({
      issuerUrl: config.oidcIssuerUrl,
      clientId: config.oidcClientId,
      redirectUri: `${window.location.origin}/auth/callback`,
      code,
      codeVerifier,
    })
      .then((tokens) => {
        setSessionTokens({ accessToken: tokens.accessToken, idToken: tokens.idToken });
        router.replace('/');
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Unable to complete sign-in.');
      });
  }, [router]);

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 px-6">
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 text-center shadow-sm">
        {error ? (
          <>
            <h1 className="text-base font-semibold text-red-900">Sign-in could not be completed</h1>
            <p className="mt-2 text-sm text-slate-600">{error}</p>
            <button
              type="button"
              onClick={() => {
                router.replace('/');
              }}
              className="mt-4 rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
            >
              Return to Control Tower
            </button>
          </>
        ) : (
          <p className="text-sm text-slate-600">Completing OIDC + MFA sign-in...</p>
        )}
      </div>
    </main>
  );
}
