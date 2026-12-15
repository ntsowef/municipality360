/**
 * k6 Load Test — Municipal360 Phase 2 (M360 Research Dashboards)
 * Target: 100 concurrent dashboard users, p95 < 800 ms, error rate < 0.5% (docs/TEST_PLAN.md §6).
 *
 * Usage:
 *   k6 run -e API_URL=http://127.0.0.1:36400/graphql \
 *          -e AUTH_TOKEN="<oidc-jwt-with-mfa>" \
 *          -e TENANT_SLUG="demo-a" \
 *          tests/load/research-dashboards.k6.js
 */
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate, Trend } from 'k6/metrics';

const gqlErrorRate = new Rate('m360_graphql_errors');
const overviewDuration = new Trend('m360_research_overview_ms', true);
const profileDuration = new Trend('m360_research_profile_ms', true);
const benchmarkDuration = new Trend('m360_research_benchmark_ms', true);

const API_URL = __ENV.API_URL || 'http://127.0.0.1:36400/graphql';
const AUTH_TOKEN = __ENV.AUTH_TOKEN || '';
const TENANT_SLUG = __ENV.TENANT_SLUG || 'demo-a';
const TARGET_VUS = Number(__ENV.VUS || 100);
const METROS = ['JHB', 'CPT', 'ETH', 'TSH', 'EKU', 'NMA', 'BUF', 'MAN'];

export const options = {
  stages: [
    { duration: '20s', target: Math.min(25, TARGET_VUS) },
    { duration: '40s', target: TARGET_VUS },
    { duration: '60s', target: TARGET_VUS },
    { duration: '20s', target: 0 },
  ],
  thresholds: {
    http_req_duration: ['p(95)<800', 'p(99)<1500'],
    http_req_failed: ['rate<0.005'],
    m360_graphql_errors: ['rate<0.005'],
    m360_research_overview_ms: ['p(95)<800'],
    m360_research_profile_ms: ['p(95)<800'],
    m360_research_benchmark_ms: ['p(95)<800'],
  },
};

function postGraphql(operationName, query, variables) {
  const headers = {
    'content-type': 'application/json',
    'x-m360-tenant': TENANT_SLUG,
    'x-correlation-id': `k6-${__VU}-${__ITER}-${Date.now()}`,
  };
  if (AUTH_TOKEN) {
    headers.authorization = `Bearer ${AUTH_TOKEN}`;
  }
  const res = http.post(API_URL, JSON.stringify({ operationName, query, variables }), {
    headers,
    tags: { operation: operationName },
  });

  let hasGqlError = false;
  try {
    const parsed = res.json();
    hasGqlError = Array.isArray(parsed && parsed.errors) && parsed.errors.length > 0;
  } catch {
    hasGqlError = true;
  }

  gqlErrorRate.add(hasGqlError);
  check(res, {
    'HTTP 200': (r) => r.status === 200,
    'no GraphQL errors': () => !hasGqlError,
  });
  return res;
}

export default function () {
  const metro = METROS[(__VU + __ITER) % METROS.length];

  // 1. National Research Overview (Gold materialized view)
  const r1 = postGraphql(
    'ResearchNationalOverview',
    `query ResearchNationalOverview($fy: Int!) {
      researchNationalOverview(financialYearEnd: $fy) {
        financialYearEnd
        activeMetrosCount
        metrosWithFinancialData
        metros { demarcationCode operatingRevenueActual capitalAcquisitionTotal uifwTotal }
      }
    }`,
    { fy: 2023 },
  );
  overviewDuration.add(r1.timings.duration);

  // 2. Municipality Financial & Infrastructure Profile
  const r2 = postGraphql(
    'ResearchInfrastructureIntelligence',
    `query ResearchInfrastructureIntelligence($code: String!, $fy: Int!) {
      researchInfrastructureIntelligence(demarcationCode: $code, financialYearEnd: $fy) {
        demarcationCode
        capitalTotalActual
        renewalAndUpgradingSharePct
        repairsMaintenanceActual
      }
    }`,
    { code: metro, fy: 2023 },
  );
  profileDuration.add(r2.timings.duration);

  // 3. Peer Group Per-Capita Benchmark
  const r3 = postGraphql(
    'ResearchBenchmarks',
    `query ResearchBenchmarks($fy: Int!) {
      researchBenchmarks(
        metricCode: "finance.operating_revenue"
        financialYearEnd: $fy
        peerGroupCode: "A"
        metricBasis: per_capita
      ) {
        distribution { sampleSize medianValue p25Value p75Value }
        entries { demarcationCode value boundaryChangeFlag }
      }
    }`,
    { fy: 2023 },
  );
  benchmarkDuration.add(r3.timings.duration);

  sleep(0.5);
}
