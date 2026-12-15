'use client';

interface DisclaimerFooterProps {
  disclaimer: string;
  environment?: string;
}

/** Displays the mandatory non-endorsement notice from `platformInfo.disclaimer` (AGENTS.md C10). */
export function DisclaimerFooter({ disclaimer, environment }: DisclaimerFooterProps) {
  return (
    <footer className="mt-auto border-t border-slate-200 bg-slate-50 px-6 py-4 text-xs text-slate-600">
      <div className="mx-auto flex max-w-7xl flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
        <p>{disclaimer}</p>
        {environment ? <span className="font-mono text-slate-500">env: {environment}</span> : null}
      </div>
    </footer>
  );
}
