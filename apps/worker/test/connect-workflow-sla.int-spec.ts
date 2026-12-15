import { randomUUID } from 'node:crypto';

import {
  AuditRepository,
  DEMO_TENANTS,
  EscalationStatus,
  NotificationRepository,
  SlaCategory,
  SlaEscalationRepository,
  WorkflowEntityType,
  WorkflowRepository,
  WorkflowTransitionDeniedError,
} from '@m360/database';
import { startPlatformTestDatabase, type PlatformTestDatabase } from '@m360/database/testing';
import type { PinoLogger } from 'nestjs-pino';

import { ConnectSlaMonitoringService } from '../src/services/connect-sla-monitoring.service';
import { WorkerDatabaseService } from '../src/services/worker-database.service';

function makeSilentLogger(): PinoLogger {
  const noop = () => undefined;
  return {
    setContext: noop,
    info: noop,
    warn: noop,
    error: noop,
    debug: noop,
    trace: noop,
  } as unknown as PinoLogger;
}

describe('Phase 3 Sprint 5 — Workflow Engine, 3-Category SLA & Outage Flood-Suppressed Escalation Worker (integration)', () => {
  let db: PlatformTestDatabase | undefined;
  let workerDb: WorkerDatabaseService | undefined;

  beforeAll(async () => {
    db = await startPlatformTestDatabase({ seedDemo: true });
    process.env['TENANT_POOL_DATABASE_URL'] = db.tenantAppUrl;
    workerDb = new WorkerDatabaseService({
      environment: 'local',
      logLevel: 'silent',
      concurrency: 2,
      metricsPort: 0,
      database: {
        platformUrl: db.appUrl,
        poolMax: 4,
      },
      valkey: { host: '127.0.0.1', port: 6379, password: '' },
      s3: {
        endpoint: 'http://127.0.0.1:8333',
        bucket: 'test',
        bronzeBucket: 'test-bronze',
        accessKeyId: 'test',
        secretAccessKey: 'test',
        region: 'af-south-1',
      },
      mfa: { baseUrl: 'https://municipaldata.treasury.gov.za/api', maxConcurrency: 2, userAgent: 'test' },
      outbox: { pollIntervalMs: 0, batchSize: 10 },
      smtp: { enabled: false, host: '127.0.0.1', port: 1025, from: 'no-reply@m360.test' },
    });
  }, 180_000);

  afterAll(async () => {
    await workerDb?.onApplicationShutdown();
    await db?.stop();
  });

  it('enforces workflow version pinning/SoD, SA holiday SLA pauses, outage flood suppression, replay idempotency, and RLS isolation', async () => {
    const tenantA = DEMO_TENANTS[0];
    const tenantB = DEMO_TENANTS[1];
    const wfRepo = new WorkflowRepository();
    const slaRepo = new SlaEscalationRepository();
    const notifRepo = new NotificationRepository();
    const auditRepo = new AuditRepository();
    const slaService = new ConnectSlaMonitoringService(workerDb!, makeSilentLogger());

    // 1. Seed 6 clustered critical integration outage clocks on SIMULATED_CRM (> threshold 5) + 1 paused exception clock
    const outageStart = new Date('2026-08-07T08:00:00.000Z'); // Fri 10:00 SAST
    // Eval time: Tue 2026-08-11T10:00:00Z (12:00 SAST) — crosses Sat, Sun Women's Day (Aug 9), Observed Mon Holiday (Aug 10)!
    const evalTime = new Date('2026-08-11T10:00:00.000Z');

    const setup = await workerDb!.runInActiveTenant(tenantA.id, async (tx) => {
      const policies = await slaRepo.listSlaPolicies(tx, { isActive: true, limit: 20 });
      const intPolicy = policies.items.find((p) => p.category === SlaCategory.integration_processing)!;
      const excPolicy = policies.items.find((p) => p.category === SlaCategory.exception_resolution)!;
      const intVer = intPolicy.versions[0]!;
      const excVer = excPolicy.versions[0]!;
      const intCritTarget = intVer.targets.find((t) => t.severityOrPriority === 'critical')!;
      const excHighTarget = excVer.targets.find((t) => t.severityOrPriority === 'high')!;

      // Create 6 integration clocks on the same outageGroupKey -> triggers flood suppression!
      for (let i = 1; i <= 6; i += 1) {
        await slaRepo.ensureSlaClock(tx, {
          slaPolicyId: intPolicy.id,
          slaPolicyVersionId: intVer.id,
          slaTargetId: intCritTarget.id,
          slaCategory: SlaCategory.integration_processing,
          entityType: 'connector',
          entityId: randomUUID(),
          entityRef: `SIM_CRM_OUTAGE_${i}`,
          severityOrPriority: 'critical',
          outageGroupKey: 'source_system:SIMULATED_CRM',
          startedAt: outageStart,
          responseDueAt: new Date(outageStart.getTime() + 30 * 60_000),
          resolutionDueAt: new Date(outageStart.getTime() + 120 * 60_000),
          isDemonstrationTarget: true,
          actorSubject: 's5-int-test',
          isSynthetic: true,
        });
      }

      // Create 1 exception clock starting Fri 2026-08-07 15:30 SAST (13:30 UTC), paused on Tue morning -> stays paused!
      const excEntityId = randomUUID();
      const { clock: excClock } = await slaRepo.ensureSlaClock(tx, {
        slaPolicyId: excPolicy.id,
        slaPolicyVersionId: excVer.id,
        slaTargetId: excHighTarget.id,
        slaCategory: SlaCategory.exception_resolution,
        entityType: 'exception',
        entityId: excEntityId,
        entityRef: 'EXC-2026-S5-HOLIDAY',
        severityOrPriority: 'high',
        outageGroupKey: 'rule:M360-R002',
        startedAt: new Date('2026-08-07T13:30:00.000Z'), // Fri 15:30 SAST
        responseDueAt: new Date('2026-08-11T09:00:00.000Z'),
        resolutionDueAt: new Date('2026-08-13T07:00:00.000Z'),
        isDemonstrationTarget: true,
        actorSubject: 's5-int-test',
        isSynthetic: true,
      });

      // Verify workflow version pinning & SoD at repository level
      const def = (await wfRepo.findActiveDefinitionByCode(tx, 'exception-default'))!;
      const inst = await wfRepo.startInstance(tx, {
        workflowDefinitionId: def.id,
        entityType: WorkflowEntityType.exception,
        entityId: excEntityId,
        entityRef: 'EXC-2026-S5-HOLIDAY',
        startedBy: 's5-int-starter',
        isSynthetic: true,
      });
      await wfRepo.executeTransition(tx, {
        workflowInstanceId: inst.id,
        actionCode: 'assign',
        expectedVersion: 1,
        actorSubject: 's5-investigator',
        actorRoles: ['tenant_admin'],
        assigneeSubject: 's5-investigator',
      });
      await wfRepo.executeTransition(tx, {
        workflowInstanceId: inst.id,
        actionCode: 'start_investigation',
        expectedVersion: 2,
        actorSubject: 's5-investigator',
        actorRoles: ['analyst'],
        note: 'Started investigation',
      });
      await wfRepo.executeTransition(tx, {
        workflowInstanceId: inst.id,
        actionCode: 'resolve',
        expectedVersion: 3,
        actorSubject: 's5-investigator',
        actorRoles: ['analyst'],
        evidenceRefs: ['EVD-HOL-01'],
        note: 'Resolved with evidence',
      });

      // Self-verify MUST throw WorkflowTransitionDeniedError with isAuthorisationOrSod = true
      let sodRejected = false;
      try {
        await wfRepo.executeTransition(tx, {
          workflowInstanceId: inst.id,
          actionCode: 'verify_resolution',
          expectedVersion: 4,
          actorSubject: 's5-investigator',
          actorRoles: ['tenant_admin'],
          approvalConfirmed: true,
          approvedBy: 's5-investigator',
          note: 'Self verify must fail',
        });
      } catch (err) {
        sodRejected = err instanceof WorkflowTransitionDeniedError && err.isAuthorisationOrSod;
      }

      // Pause the exception clock to prove paused clocks do NOT breach during SLA pass
      await slaRepo.pauseClock(tx, {
        clockId: excClock.id,
        actorSubject: 's5-investigator',
        reason: 'Awaiting departmental evidence',
        now: new Date('2026-08-07T14:00:00.000Z'),
      });

      return { excClockId: excClock.id, sodRejected };
    });

    expect(setup.sodRejected).toBe(true);

    // 2. Pass 1: Evaluate SLAs & Escalations -> 6 breached integration clocks trigger 1 consolidated notification + 5 flood-suppressed escalations!
    const pass1 = await slaService.evaluateTenantSlas({
      tenantId: tenantA.id,
      correlationId: 's5-int-pass-1',
      triggeredBy: 's5-int-worker',
      evaluationTime: evalTime,
    });

    expect(pass1.newlyBreached).toBe(6);
    expect(pass1.escalationsCreated).toBe(1); // Only 1 consolidated escalation dispatched!
    expect(pass1.escalationsSuppressedFlood).toBe(5); // Remaining 5 suppressed by outage flood guard!
    expect(pass1.notificationsDispatched).toBe(1); // Only 1 Phase 1 notification created (zero flooding)!

    // 3. Pass 2 (Idempotent Replay): ZERO new breaches, ZERO new escalations, ZERO duplicate notifications!
    const pass2 = await slaService.evaluateTenantSlas({
      tenantId: tenantA.id,
      correlationId: 's5-int-pass-2',
      triggeredBy: 's5-int-replay',
      evaluationTime: new Date(evalTime.getTime() + 60_000),
    });

    expect(pass2.newlyBreached).toBe(0);
    expect(pass2.escalationsCreated).toBe(0);
    expect(pass2.escalationsSuppressedFlood).toBe(0);
    expect(pass2.notificationsDispatched).toBe(0);

    // 4. Verify Phase 1 Notification persisted, paused clock stayed paused, audit chain intact, and demo-b isolated
    const verifyA = await workerDb!.runInActiveTenant(tenantA.id, async (tx) => {
      const pausedClock = await slaRepo.findClockById(tx, setup.excClockId);
      const suppressedList = await slaRepo.listEscalations(tx, {
        status: EscalationStatus.suppressed_outage_flood,
        limit: 20,
      });
      const notifs = await notifRepo.listForRecipient(tx, {
        recipientSubject: 'group:INTEGRATION_OPS',
        first: 10,
      });
      const chain = await auditRepo.verifyChain(tx);
      return {
        pausedClockStatus: pausedClock?.status,
        suppressedCount: suppressedList.items.length,
        notifCount: notifs.items.length,
        notifTitle: notifs.items[0]?.title ?? '',
        auditValid: chain.valid,
      };
    });

    expect(verifyA.pausedClockStatus).toBe('paused');
    expect(verifyA.suppressedCount).toBe(5);
    expect(verifyA.notifCount).toBe(1);
    expect(verifyA.notifTitle).toContain('Aggregated Outage');
    expect(verifyA.auditValid).toBe(true);

    // 5. Cross-tenant RLS isolation: demo-b sees ZERO demo-a escalations or SLA clocks
    const verifyB = await workerDb!.runInActiveTenant(tenantB.id, async (tx) => {
      const clocks = await slaRepo.listClocks(tx, { limit: 50 });
      const escs = await slaRepo.listEscalations(tx, { limit: 50 });
      return { clocks: clocks.items.length, escs: escs.items.length };
    });
    expect(verifyB).toEqual({ clocks: 0, escs: 0 });
  });
});
