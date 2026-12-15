export class SegregationOfDutiesError extends Error {
  constructor(actionLabel: string) {
    super(`Segregation of duties violation: the same actor cannot perform ${actionLabel}.`);
    this.name = 'SegregationOfDutiesError';
  }
}

/**
 * Enforces maker-checker / investigator-verifier segregation of duties (ADR-0021, E3-6).
 * Fails closed if either actor identifier is blank or if both resolve to the same principal.
 */
export function assertSegregatedActors(
  firstActor: string,
  secondActor: string,
  actionLabel = 'both steps of this workflow',
): void {
  const a = firstActor.trim().toLowerCase();
  const b = secondActor.trim().toLowerCase();
  if (!a || !b || a === b) {
    throw new SegregationOfDutiesError(actionLabel);
  }
}
