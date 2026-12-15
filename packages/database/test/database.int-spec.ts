import { Client } from 'pg';

import { createPlatformClient, MunicipalitySpatialRepository, type PlatformClient } from '../src/index';
import { startPlatformTestDatabase, syntheticSquare, type PlatformTestDatabase } from '../src/testing/index';

/** Integration: init script + migrations + seed on real PostGIS, then role separation and spatial queries. */
describe('platform database', () => {
  let db: PlatformTestDatabase;
  let app: PlatformClient;

  beforeAll(async () => {
    db = await startPlatformTestDatabase();
    app = createPlatformClient({ connectionString: db.appUrl, poolMax: 2 });
  });

  afterAll(async () => {
    await app.$disconnect();
    await db.stop();
  });

  it('seeds the eight metros with source attribution', async () => {
    const rows = await app.municipality.findMany({ orderBy: { demarcationCode: 'asc' } });
    expect(rows.map((r) => r.demarcationCode)).toEqual([
      'BUF',
      'CPT',
      'EKU',
      'ETH',
      'JHB',
      'MAN',
      'NMA',
      'TSH',
    ]);
    expect(rows.every((r) => r.sourceUrl.startsWith('https://municipaldata.treasury.gov.za/'))).toBe(true);
  });

  it('seeding twice is idempotent', async () => {
    const { seedReferenceData } = await import('../src/seed-reference.js');
    const migrator = createPlatformClient({ connectionString: db.migratorUrl, poolMax: 1 });
    try {
      await seedReferenceData(migrator);
      expect(await app.municipality.count()).toBe(8);
    } finally {
      await migrator.$disconnect();
    }
  });

  describe('application role (m360_app)', () => {
    it('cannot create tables, truncate or bypass row-level security', async () => {
      await expect(app.$executeRaw`CREATE TABLE reference.should_fail (id int)`).rejects.toThrow();
      await expect(app.$executeRaw`TRUNCATE reference.municipality`).rejects.toThrow();
      const su = new Client({ connectionString: db.superuserUrl });
      await su.connect();
      try {
        const { rows } = await su.query<{ rolsuper: boolean; rolbypassrls: boolean }>(
          `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'm360_app'`,
        );
        expect(rows[0]).toEqual({ rolsuper: false, rolbypassrls: false });
        const owner = await su.query<{ tableowner: string }>(
          `SELECT tableowner FROM pg_tables WHERE schemaname = 'reference' AND tablename = 'municipality'`,
        );
        expect(owner.rows[0]?.tableowner).toBe('m360_migrator');
      } finally {
        await su.end();
      }
    });
  });

  describe('spatial repository (PostGIS)', () => {
    it('finds the municipality whose boundary covers a point', async () => {
      const repo = new MunicipalitySpatialRepository(app);
      // Synthetic test shape, not the real NMA boundary.
      expect(
        await repo.setBoundaryFromGeoJson('NMA', syntheticSquare(25.6, -33.9), 'synthetic-test-shape'),
      ).toBe(true);
      expect(await repo.findCoveringPoint({ latitude: -33.9, longitude: 25.6 })).toMatchObject({
        demarcationCode: 'NMA',
      });
      expect(await repo.findCoveringPoint({ latitude: -26.2, longitude: 28.0 })).toBeNull();
    });

    it('rejects invalid geometry through the database constraint', async () => {
      const repo = new MunicipalitySpatialRepository(app);
      const bowtie = JSON.stringify({
        type: 'Polygon',
        coordinates: [
          [
            [0, 0],
            [1, 1],
            [1, 0],
            [0, 1],
            [0, 0],
          ],
        ],
      });
      await expect(repo.setBoundaryFromGeoJson('BUF', bowtie, 'synthetic-invalid')).rejects.toThrow();
    });

    it('rejects out-of-range coordinates before they reach SQL', async () => {
      const repo = new MunicipalitySpatialRepository(app);
      await expect(repo.findCoveringPoint({ latitude: 95, longitude: 0 })).rejects.toThrow('latitude');
      await expect(repo.findCoveringPoint({ latitude: 0, longitude: Number.NaN })).rejects.toThrow(
        'longitude',
      );
    });

    it('treats hostile input as data, not SQL', async () => {
      const repo = new MunicipalitySpatialRepository(app);
      expect(
        await repo.setBoundaryFromGeoJson(
          `NMA'; DROP TABLE reference.municipality; --`,
          syntheticSquare(0, 0),
          'x',
        ),
      ).toBe(false);
      expect(await app.municipality.count()).toBe(8);
    });
  });
});
