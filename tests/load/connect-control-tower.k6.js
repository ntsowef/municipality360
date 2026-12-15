/**
 * k6 Load Test — Municipal360 Phase 3 (M360 Connect Integration Control Tower)
 * Target: 100 concurrent dashboard users, p95 < 750 ms, error rate < 0.5% (Phase 3 §31).
 *
 * Usage:
 *   k6 run -e API_URL=http://127.0.0.1:36400/graphql \
 *          -e AUTH_TOKEN="<oidc-jwt-with-mfa>" \
 *          -e TENANT_SLUG="demo-a" \
 *          tests/load/connect-control-tower.k6.js
 */
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate, Trend } from 'k6/metrics';

const gqlErrorRate = new Rate('m360_connect_graphql_errors');
const controlTowerDuration = new Trend('m360_connect_control_tower_ms', true);
const exceptionsDuration = new Trend('m360_connect_exceptions_ms', true);
const reconDuration = new Trend('m360_connect_reconciliation_ms', true);
const slaDuration = new Trend('m360_connect_sla_ms', true);

const API_URL = __ENV.API_URL || 'http://127.0.0.1:36400/graphql';
const AUTH_TOKEN = __ENV.AUTH_TOKEN || '';
const TENANT_SLUG = __ENV.TENANT_SLUG || 'demo-a';
const TARGET_VUS = Number(__ENV.VUS || 100);

export const options = {
  stages: [
    { duration: '20s', target: Math.min(25, TARGET_VUS) },
    { duration: '40s', target: TARGET_VUS },
    { duration: '60s', target: TARGET_VUS },
    { duration: '20s', target: 0 },
  ],
  thresholds: {
    http_req_duration: ['p(95)<750', 'p(99)<1500'],
    http_req_failed: ['rate<0.005'],
    m360_connect_graphql_errors: ['rate<0.005'],
    m360_connect_control_tower_ms: ['p(95)<750'],
    m360_connect_exceptions_ms: ['p(95)<750'],
    m360_connect_reconciliation_ms: ['p(95)<750'],
    m360_connect_sla_ms: ['p(95)<750'],
  },
};

function postGraphql(operationName, query, variables) {
  const headers = {
    'content-type': 'application/json',
    'x-m360-tenant': TENANT_SLUG,
    'x-correlation-id': `k6-connect-${__VU}-${__ITER}-${Date.now()}`,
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
  // 1. Unified Integration Control Tower KPI Dashboard (§25)
  const r1 = postGraphql(
    'ConnectIntegrationControlTower',
    `query ConnectIntegrationControlTower($filter: IntegrationControlTowerFilterInput) {
      integrationControlTower(filter: $filter) {
        registeredSourceSystems
        activeConnectors
        healthyConnectors
        degradedConnectors
        failedConnectors
        transactionsReceived
        transactionsProcessed
        rejectedRecords
        reconciliationRatePct
        openExceptions
        criticalExceptions
        overdueExceptions
        awaitingVerificationExceptions
        slaCompliancePct
        activeEscalations
        containsSyntheticData
      }
    }`,
    { filter: { dataOrigin: 'all' } },
  );
  controlTowerDuration.add(r1.timings.duration);

  // 2. Active Exceptions Register
  const r2 = postGraphql(
    'ConnectExceptions',
    `query ConnectExceptions {
      exceptions(first: 25) {
        edges { node { id exceptionRef severity status occurrenceCount } }
      }
    }`,
    {},
  );
  exceptionsDuration.add(r2.timings.duration);

  // 3. Reconciliation Runs Overview
  const r3 = postGraphql(
    'ConnectReconciliationRuns',
    `query ConnectReconciliationRuns {
      reconciliationRuns(first: 20) {
        edges { node { id status matchedCount unmatchedCount duplicateCount } }
      }
    }`,
    {},
  );
  reconDuration.add(r3.timings.duration);

  // 4. SLA Clocks & Breaches
  const r4 = postGraphql(
    'ConnectSlaClocks',
    `query ConnectSlaClocks {
      slaClocks(first: 25) {
        edges { node { id category status resolutionDueAt } }
      }
    }`,
    {},
  );
  slaDuration.add(r4.timings.duration);

  sleep(0.5);
}
