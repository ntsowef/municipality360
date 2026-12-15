import type { PlatformClient } from './client.js';
import { METRO_SOURCE, METROS } from './reference-data.js';

/** Idempotent upsert of the metro reference rows. Safe to run on every deploy. */
export async function seedReferenceData(db: PlatformClient): Promise<number> {
  for (const metro of METROS) {
    const data = { ...metro, sourceUrl: METRO_SOURCE.url, sourceRetrievedAt: METRO_SOURCE.retrievedAt };
    await db.municipality.upsert({
      where: { demarcationCode: metro.demarcationCode },
      create: data,
      update: { ...data, version: { increment: 1 } },
    });
  }
  return METROS.length;
}
