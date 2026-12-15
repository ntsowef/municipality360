import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { createPlatformClient, MunicipalitySpatialRepository } from '@m360/database';
import {
  startPlatformTestDatabase,
  syntheticSquare,
  type PlatformTestDatabase,
} from '@m360/database/testing';
import Redis from 'ioredis';
import request from 'supertest';
import type { StartedTestContainer } from 'testcontainers';

import { AppModule } from '../src/app.module';
import { configureHttp } from '../src/bootstrap';
import { startValkey, VALKEY_TEST_PASSWORD } from './valkey';

type GqlBody = {
  data?: Record<string, any> | null;
  errors?: { message: string; extensions: { code: string } }[];
};

async function createApp(env: Record<string, string>): Promise<NestExpressApplication> {
  Object.assign(process.env, env);
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ bufferLogs: true });
  configureHttp(app);
  await app.init();
  return app;
}

describe('API (integration: PostGIS + Valkey)', () => {
  let db: PlatformTestDatabase;
  let valkey: StartedTestContainer;
  let app: NestExpressApplication;
  let baseEnv: Record<string, string>;

  /** Execution results are HTTP 200; requests rejected before execution (parse, validation, limits) are 400. */
  const gql = async (query: string, variables?: object, expectedStatus = 200): Promise<GqlBody> => {
    const res = await request(app.getHttpServer())
      .post('/graphql')
      .send({ query, variables })
      .expect(expectedStatus);
    return res.body as GqlBody;
  };

  beforeAll(async () => {
    [db, valkey] = await Promise.all([startPlatformTestDatabase(), startValkey()]);
    baseEnv = {
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      PLATFORM_DATABASE_URL: db.appUrl,
      VALKEY_HOST: valkey.getHost(),
      VALKEY_PORT: String(valkey.getMappedPort(6379)),
      VALKEY_PASSWORD: VALKEY_TEST_PASSWORD,
      RATE_LIMIT_PER_MINUTE: '1000',
    };
    app = await createApp(baseEnv);
  });

  afterAll(async () => {
    await app.close();
    await Promise.all([db.stop(), valkey.stop()]);
  });

  describe('REST health', () => {
    it('GET /health/live is 200, hardened and correlated', async () => {
      const res = await request(app.getHttpServer())
        .get('/health/live')
        .set('x-correlation-id', 'it-correlation-0001')
        .expect(200);
      expect(res.body).toEqual({ status: 'ok' });
      expect(res.headers['x-correlation-id']).toBe('it-correlation-0001');
      expect(res.headers['x-powered-by']).toBeUndefined();
      expect(res.headers['content-security-policy']).toBeDefined();
    });

    it('GET /health/ready checks database and queue', async () => {
      const res = await request(app.getHttpServer()).get('/health/ready').expect(200);
      expect(res.body).toEqual({ status: 'ok', checks: { database: 'up', queue: 'up' } });
    });
  });

  describe('GraphQL', () => {
    const LIST = `query($first: Int, $after: String, $filter: MunicipalityFilter) {
      municipalities(first: $first, after: $after, filter: $filter) {
        edges { node { demarcationCode category hasBoundary source { url isRealTime } } }
        pageInfo { hasNextPage endCursor }
      } }`;

    it('pages through all metros with keyset cursors, without gaps or repeats', async () => {
      const seen: string[] = [];
      let after: string | null = null;
      for (let i = 0; i < 5; i++) {
        const body = await gql(LIST, { first: 3, after }); // first request sends after: null explicitly
        const conn = body.data!.municipalities;
        seen.push(...conn.edges.map((e: any) => e.node.demarcationCode));
        if (!conn.pageInfo.hasNextPage) break;
        after = conn.pageInfo.endCursor;
      }
      expect(seen).toEqual(['BUF', 'CPT', 'EKU', 'ETH', 'JHB', 'MAN', 'NMA', 'TSH']);
    });

    it('labels public data with its source and as not real-time', async () => {
      const body = await gql(LIST, { first: 1 });
      expect(body.data!.municipalities.edges[0].node.source).toEqual({
        url: expect.stringMatching(/^https:\/\/municipaldata\.treasury\.gov\.za\//),
        isRealTime: false,
      });
    });

    it('filters by province', async () => {
      const body = await gql(LIST, { filter: { provinceCode: 'GT' } });
      expect(body.data!.municipalities.edges.map((e: any) => e.node.demarcationCode)).toEqual([
        'EKU',
        'JHB',
        'TSH',
      ]);
    });

    it('enforces bounded pagination', async () => {
      const body = await gql(LIST, { first: 101 });
      expect(body.errors?.[0]?.extensions.code).toBe('BAD_USER_INPUT');
    });

    it('rejects unknown filter fields and malformed cursors', async () => {
      expect((await gql(LIST, { filter: { provinceCode: 'gt; drop' } })).errors?.[0]?.extensions.code).toBe(
        'BAD_USER_INPUT',
      );
      expect((await gql(LIST, { after: 'bm90LWEtY3Vyc29y' })).errors?.[0]?.extensions.code).toBe(
        'BAD_USER_INPUT',
      );
    });

    it('answers point-in-polygon queries through PostGIS', async () => {
      const migrator = createPlatformClient({ connectionString: db.migratorUrl, poolMax: 1 });
      try {
        // Synthetic shape, clearly not the real boundary.
        await new MunicipalitySpatialRepository(migrator).setBoundaryFromGeoJson(
          'NMA',
          syntheticSquare(25.6, -33.9),
          'synthetic-test-shape',
        );
      } finally {
        await migrator.$disconnect();
      }
      const AT = `query($p: GeoPointInput!) { municipalityAt(location: $p) { demarcationCode hasBoundary } }`;
      expect((await gql(AT, { p: { latitude: -33.9, longitude: 25.6 } })).data!.municipalityAt).toEqual({
        demarcationCode: 'NMA',
        hasBoundary: true,
      });
      expect((await gql(AT, { p: { latitude: -26.2, longitude: 28.0 } })).data!.municipalityAt).toBeNull();
      expect((await gql(AT, { p: { latitude: 200, longitude: 0 } })).errors?.[0]?.extensions.code).toBe(
        'BAD_USER_INPUT',
      );
    });

    it('rejects deep queries with QUERY_TOO_DEEP', async () => {
      const body = await gql(
        '{ __schema { types { fields { type { ofType { ofType { ofType { ofType { ofType { name } } } } } } } } } }',
        undefined,
        400,
      );
      expect(body.errors?.[0]?.extensions.code).toBe('QUERY_TOO_DEEP');
    });

    it('rejects expensive aliased queries with QUERY_TOO_COMPLEX before resolving', async () => {
      const page =
        'municipalities(first: 100) { edges { cursor node { id demarcationCode name longName category provinceCode provinceName hasBoundary source { url retrievedAt isRealTime } } } }';
      const body = await gql(`{ a: ${page} b: ${page} }`, undefined, 400);
      expect(body.errors?.[0]?.extensions.code).toBe('QUERY_TOO_COMPLEX');
      expect(body.data).toBeUndefined();
    });

    it('serves platform metadata with the no-endorsement disclaimer', async () => {
      const body = await gql('{ platformInfo { name apiVersion disclaimer } }');
      expect(body.data!.platformInfo).toMatchObject({ name: 'Municipal360', apiVersion: 'v1' });
      expect(body.data!.platformInfo.disclaimer).toContain('not endorsed');
    });
  });

  describe('rate limiting', () => {
    let limited: NestExpressApplication;
    beforeAll(async () => {
      // Throttler counters are now shared in Valkey across API instances (E1-7); clear prior test hits.
      const redis = new Redis({
        host: valkey.getHost(),
        port: valkey.getMappedPort(6379),
        password: VALKEY_TEST_PASSWORD,
      });
      try {
        const keys = await redis.keys('m360:throttle:*');
        if (keys.length > 0) await redis.del(...keys);
      } finally {
        await redis.quit();
      }
      limited = await createApp({ ...baseEnv, RATE_LIMIT_PER_MINUTE: '3' });
    });
    afterAll(async () => {
      await limited.close();
      Object.assign(process.env, baseEnv);
    });

    it('returns RATE_LIMITED after the per-minute limit, and never throttles health probes', async () => {
      const codes: (string | undefined)[] = [];
      for (let i = 0; i < 4; i++) {
        const res = await request(limited.getHttpServer())
          .post('/graphql')
          .send({ query: '{ platformInfo { name } }' });
        codes.push((res.body as GqlBody).errors?.[0]?.extensions.code);
      }
      expect(codes).toEqual([undefined, undefined, undefined, 'RATE_LIMITED']);
      await request(limited.getHttpServer()).get('/health/live').expect(200);
    });
  });
});
