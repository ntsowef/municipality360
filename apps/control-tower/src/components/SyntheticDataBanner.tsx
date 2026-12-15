'use client';

import { AlertTriangle } from 'lucide-react';

interface SyntheticDataBannerProps {
  tenantSlug: string;
  isDemo: boolean;
}

/**
 * Mandatory persistent synthetic-data banner whenever viewing a demo tenant (AGENTS.md C7).
 */
export function SyntheticDataBanner({ tenantSlug, isDemo }: SyntheticDataBannerProps) {
  if (!isDemo) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="border-b border-amber-300 bg-amber-50 px-6 py-2.5 text-sm text-amber-950"
    >
      <div className="mx-auto flex max-w-7xl items-center gap-2.5">
        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
        <p className="font-medium">
          Synthetic demonstration data ({tenantSlug}): records shown here are generated test data only, never
          real municipal or personal information.
        </p>
      </div>
    </div>
  );
}
