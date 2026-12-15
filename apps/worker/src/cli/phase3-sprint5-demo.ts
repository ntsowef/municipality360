import { randomUUID } from 'node:crypto';

import {
  AuditRepository,
  DEMO_TENANTS,
  NotificationRepository,
  SlaCategory,
  SlaEscalationRepository,
  WorkflowEntityType,
  WorkflowRepository,
  WorkflowTransitionDeniedError,
} from '@m360/database';
import { addSlaMinutes, getSouthAfricanPublicHolidays, slaCalendarConfigSchema } from '@m360/workflow-engine';
import type { PinoLogger } from 'nestjs-pino';

import { loadWorkerConfig } from '../config/worker-config.js';
import { ConnectSlaMonitoringService } from '../services/connect-sla-monitoring.service.js';
import { WorkerDatabaseService } from '../services/worker-database.service.js';

function createConsoleLogger(): PinoLogger {
  const noop = () => undefined;
  return {
    setContext: noop,
    info: noop,
    warn: (...args: unknown[]) => {
      console.warn('[WARN]', ...args);
    },
    error: (...args: unknown[]) => {
      console.error('[ERROR]', ...args);
    },
    debug: noop,
    trace: noop,
  } as unknown as PinoLogger;
}

async function main(): Promise<void> {
  const config = loadWorkerConfig(process.env);
  const logger = createConsoleLogger();
  const workerDb = new WorkerDatabaseService(config);
  const wfRepo = new WorkflowRepository();
  const slaRepo = new SlaEscalationRepository();
  const notifRepo = new NotificationRepository();
  const auditRepo = new AuditRepository();
  const slaService = new ConnectSlaMonitoringService(workerDb, logger);

  const demoTenant = DEMO_TENANTS[0];
  const tenantB = DEMO_TENANTS[1];
  const correlationId = `demo-p3s5-${randomUUID().slice(0, 8)}`;

  console.log('=== Municipal360 Phase 3 — Sprint 5 (Workflow Engine, SLA & Escalations) Live Demo ===');
  console.log(`Tenant: ${demoTenant.slug} (${demoTenant.demarcationCode}, is_synthetic = true)`);
  console.log(`Correlation ID: ${correlationId}\n`);

  try {
    // 1. Verify seeded workflow definitions, 3 independent demonstration SLA policies & SA public holidays
    const holidays2026 = getSouthAfricanPublicHolidays(2026);
    const cal = slaCalendarConfigSchema.parse({});
    const friBeforeWomensDay = new Date('2026-08-07T13:30:00.000Z'); // Fri 15:30 SAST
    const dueAfterHoliday = addSlaMinutes(friBeforeWomensDay, 120, 'business_hours', cal);

    console.log(
      `1. South African Public Holidays 2026 (${holidays2026.length} statutory dates incl. observed Mon 2026-08-10):`,
    );
    console.log(
      `   - Business-hour clock crossing Women's Day (Sun Aug 9 -> Mon Aug 10 observed): Fri 15:30 SAST + 120m = ${dueAfterHoliday.toISOString()} (Tue 09:00 SAST)`,
    );

    const wfDemo = await workerDb.runInActiveTenant(demoTenant.id, async (tx) => {
      const defs = await wfRepo.listDefinitions(tx, { limit: 20 });
      const policies = await slaRepo.listSlaPolicies(tx, { limit: 20 });
      const escPolicies = await slaRepo.listEscalationPolicies(tx, { activeOnly: true });

      const excDef = defs.items.find((d) => d.code === 'exception-default');
      if (!excDef) {
        throw new Error(
          'Missing seeded exception-default workflow. Run db:seed with M360_SEED_DEMO_TENANTS=true.',
        );
      }

      const demoEntityId = randomUUID();
      const inst = await wfRepo.startInstance(tx, {
        workflowDefinitionId: excDef.id,
        entityType: WorkflowEntityType.exception,
        entityId: demoEntityId,
        entityRef: `EXC-DEMO-S5-${correlationId.slice(-6).toUpperCase()}`,
        startedBy: 'demo-s5-cli',
        isSynthetic: true,
      });

      await wfRepo.executeTransition(tx, {
        workflowInstanceId: inst.id,
        actionCode: 'assign',
        expectedVersion: 1,
        actorSubject: 'demo-s5-investigator',
        actorRoles: ['tenant_admin'],
        assigneeSubject: 'demo-s5-investigator',
      });
      await wfRepo.executeTransition(tx, {
        workflowInstanceId: inst.id,
        actionCode: 'start_investigation',
        expectedVersion: 2,
        actorSubject: 'demo-s5-investigator',
        actorRoles: ['analyst'],
        note: 'Investigating CRM-FSM discrepancy',
      });
      const pausedStep = await wfRepo.executeTransition(tx, {
        workflowInstanceId: inst.id,
        actionCode: 'request_action',
        expectedVersion: 3,
        actorSubject: 'demo-s5-investigator',
        actorRoles: ['analyst'],
        note: 'Paused SLA awaiting municipal depot feedback',
      });
      await wfRepo.executeTransition(tx, {
        workflowInstanceId: inst.id,
        actionCode: 'resolve_from_action',
        expectedVersion: 4,
        actorSubject: 'demo-s5-investigator',
        actorRoles: ['analyst'],
        evidenceRefs: ['EVD-S5-DEMO-01'],
        note: 'Depot confirmed manual dispatch log',
      });

      let sodBlocked = false;
      try {
        await wfRepo.executeTransition(tx, {
          workflowInstanceId: inst.id,
          actionCode: 'verify_resolution',
          expectedVersion: 5,
          actorSubject: 'demo-s5-investigator',
          actorRoles: ['tenant_admin'],
          approvalConfirmed: true,
          approvedBy: 'demo-s5-investigator',
          note: 'Self-verify must fail',
        });
      } catch (err) {
        sodBlocked = err instanceof WorkflowTransitionDeniedError && err.isAuthorisationOrSod;
      }

      await wfRepo.executeTransition(tx, {
        workflowInstanceId: inst.id,
        actionCode: 'verify_resolution',
        expectedVersion: 5,
        actorSubject: 'demo-s5-verifier',
        actorRoles: ['auditor'],
        approvalConfirmed: true,
        approvedBy: 'demo-s5-verifier',
        note: 'Independently verified evidence EVD-S5-DEMO-01',
      });
      const closed = await wfRepo.executeTransition(tx, {
        workflowInstanceId: inst.id,
        actionCode: 'close',
        expectedVersion: 6,
        actorSubject: 'demo-s5-verifier',
        actorRoles: ['auditor'],
      });

      return {
        workflowDefs: defs.items.length,
        slaPolicies: policies.items.length,
        allDemoTargets: policies.items.every((p) => p.isDemonstrationTarget),
        escPolicies: escPolicies.length,
        pinnedVersion: closed.instance.wfVersion.versionNumber,
        slaPausedOnActionReq: pausedStep.evaluation.slaShouldPause,
        sodBlocked,
        finalState: closed.instance.currentStateCode,
        historyCount: closed.instance.history.length,
      };
    });

    console.log(
      `\n2. Verified ${wfDemo.workflowDefs} workflows, ${wfDemo.slaPolicies} independent SLA policies (allDemoTargets=${wfDemo.allDemoTargets}), and ${wfDemo.escPolicies} escalation policies.`,
    );
    console.log(
      `   - Workflow instance pinned to v${wfDemo.pinnedVersion}: slaPausedOnActionRequired=${wfDemo.slaPausedOnActionReq}, SoD self-verify blocked=${wfDemo.sodBlocked}, finalState=${wfDemo.finalState}, historyEvents=${wfDemo.historyCount}`,
    );

    // 3. Demonstrate outage flood suppression + idempotent SLA evaluation replay
    console.log(
      '\n3. Simulating 6-connector outage cluster (threshold=5) to prove outage flood suppression & replay idempotency...',
    );
    const outageGroup = `source_system:SIM_OUTAGE_${correlationId.slice(-6)}`;
    const outageStart = new Date(Date.now() - 240 * 60_000);
    await workerDb.runInActiveTenant(demoTenant.id, async (tx) => {
      const policies = await slaRepo.listSlaPolicies(tx, {
        category: SlaCategory.integration_processing,
        limit: 5,
      });
      const intPolicy = policies.items[0];
      const intVer = intPolicy?.versions[0];
      const critTarget = intVer?.targets.find((t) => t.severityOrPriority === 'critical');
      if (!intPolicy || !intVer || !critTarget) {
        throw new Error('Missing seeded integration_processing SLA policy.');
      }
      for (let i = 1; i <= 6; i += 1) {
        await slaRepo.ensureSlaClock(tx, {
          slaPolicyId: intPolicy.id,
          slaPolicyVersionId: intVer.id,
          slaTargetId: critTarget.id,
          slaCategory: SlaCategory.integration_processing,
          entityType: 'connector',
          entityId: randomUUID(),
          entityRef: `DEMO_OUTAGE_CONN_${correlationId.slice(-4)}_${i}`,
          severityOrPriority: 'critical',
          outageGroupKey: outageGroup,
          startedAt: outageStart,
          responseDueAt: new Date(outageStart.getTime() + 30 * 60_000),
          resolutionDueAt: new Date(outageStart.getTime() + 120 * 60_000),
          isDemonstrationTarget: true,
          actorSubject: 'demo-s5-cli',
          isSynthetic: true,
        });
      }
    });

    const evalNow = new Date();
    const pass1 = await slaService.evaluateTenantSlas({
      tenantId: demoTenant.id,
      correlationId,
      triggeredBy: 'demo-s5-cli',
      evaluationTime: evalNow,
    });
    const pass2 = await slaService.evaluateTenantSlas({
      tenantId: demoTenant.id,
      correlationId: `${correlationId}-replay`,
      triggeredBy: 'demo-s5-replay',
      evaluationTime: new Date(evalNow.getTime() + 30_000),
    });

    console.log(
      `   - Pass 1: evaluated=${pass1.clocksEvaluated}, breached=${pass1.newlyBreached}, escalationsDispatched=${pass1.escalationsCreated}, floodSuppressed=${pass1.escalationsSuppressedFlood}, notificationsSent=${pass1.notificationsDispatched} (${pass1.durationMs}ms)`,
    );
    console.log(
      `   - Pass 2 (Replay): newlyBreached=${pass2.newlyBreached} (expected 0!), escalationsDispatched=${pass2.escalationsCreated} (expected 0!), notificationsSent=${pass2.notificationsDispatched} (expected 0!)`,
    );

    if (pass2.newlyBreached !== 0 || pass2.escalationsCreated !== 0 || pass1.escalationsSuppressedFlood < 5) {
      throw new Error('Sprint 5 flood suppression or replay idempotency invariant failed!');
    }

    // 4. Verify Phase 1 notification reuse, audit chain & cross-tenant isolation
    const check = await workerDb.runInActiveTenant(demoTenant.id, async (tx) => {
      const notifs = await notifRepo.listForRecipient(tx, {
        recipientSubject: 'group:INTEGRATION_OPS',
        first: 5,
      });
      const chain = await auditRepo.verifyChain(tx);
      return {
        latestNotification: notifs.items[0]?.title ?? 'none',
        auditValid: chain.valid,
        auditChecked: chain.checkedCount,
      };
    });

    const tenantBCount = await workerDb.runInActiveTenant(tenantB.id, async (tx) => {
      const escs = await slaRepo.listEscalations(tx, { outageGroupKey: outageGroup, limit: 10 });
      return escs.items.length;
    });

    console.log(`\n4. Phase 1 Notification & Audit Verification:`);
    console.log(`   - Dispatched consolidated alert: ${check.latestNotification}`);
    console.log(
      `   - SHA-256 Audit Chain: valid=${check.auditValid} (${check.auditChecked} events verified)`,
    );
    console.log(`\n5. Cross-Tenant RLS Isolation (demo-b):`);
    console.log(`   - Tenant ${tenantB.slug} sees ${tenantBCount} demo-a escalations (expected 0).`);

    if (!check.auditValid || tenantBCount !== 0) {
      throw new Error('Sprint 5 audit or cross-tenant isolation check failed!');
    }

    console.log('\n=== Phase 3 Sprint 5 Live Demo PASSED ===');
  } finally {
    await workerDb.onApplicationShutdown();
  }
}

void main().catch((err: unknown) => {
  console.error('Sprint 5 demo failed:', err);
  process.exit(1);
});
