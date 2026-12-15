# Deployment

**Version:** 0.2 (Phase 0) · Related: [INFRASTRUCTURE](INFRASTRUCTURE.md), [DISASTER_RECOVERY](DISASTER_RECOVERY.md), [SECURITY §7](SECURITY.md)

> No environment beyond local development exists yet. **No paid resource is provisioned and no production deployment is made without recorded approval** (AGENTS.md C11).

## 1. Artefacts

| Artefact | Built from | Contents |
|---|---|---|
| `m360-api` image | `infrastructure/docker/node-app.Dockerfile`, target `app`, `APP=api` | Compiled API + production dependencies, `node` user, `node:26.15.0-trixie-slim` |
| `m360-worker` image | same, `APP=worker` | Compiled worker + production dependencies |
| `m360-migrator` image | same, target `migrator` | Prisma CLI, migrations, compiled seed; runs `migrate deploy` then the reference seed, then exits |
| `m360-control-tower` image | Sprint 1 | Next.js standalone output |
| `schema.gql`, OpenAPI | `apps/api` | API contracts, versioned with the code |
| Offline bundle | `docker save` + checksums + signatures | For municipal private clouds without registry access |

Images are tagged with the Git SHA and the release version (`1.4.0`, `1.4.0-<sha>`). `latest` is never deployed.

## 2. Pipeline

```mermaid
flowchart LR
  PR["Pull request"] --> CI["CI: policy, types, lint, unit, integration (PostGIS, Valkey), schema + migration drift, audit, image build + Trivy"]
  CI -->|"merge to main"| MAIN["main"]
  MAIN --> PUB["Build, scan, SBOM, sign, push to registry (Sprint 3)"]
  PUB --> DEMO["Deploy demo (automatic, after approval of the demo environment)"]
  PUB --> TAG["Release tag vX.Y.Z"]
  TAG --> APPROVE{"Change approval (Splitz + municipality for its environment)"}
  APPROVE --> PILOT["Deploy pilot / metro (manual trigger, GitHub environment protection)"]
```

- **Every pull request:** the jobs in `.github/workflows/ci.yml` (implemented).
- **Staging/demo:** automatic on `main` once the demo environment is approved (D-04). Synthetic and public data only.
- **Production-like environments (pilot, metro, shared):** tagged releases only, deployed through a GitHub Environment with required reviewers, recorded change ticket, and the municipality's change-window rules. Deployment credentials are scoped to that environment.

## 3. Release procedure (pilot and above)

1. Create release notes ([CHANGELOG](CHANGELOG.md)) including migrations and any configuration pack changes.
2. Review every migration: classify as additive or destructive. Destructive changes require a rollback note and are deployed only in an expand/contract sequence (never in one step).
3. Take a fresh backup and confirm the last restore test passed ([DISASTER_RECOVERY §4](DISASTER_RECOVERY.md)).
4. Run the `migrator` job (idempotent, resumable). For tenant databases it records status per database in the control plane.
5. Roll out `api` and `worker` with a rolling update (one replica at a time behind the load balancer; workers drain on SIGTERM: stop taking jobs, finish current ones, close connections).
6. Smoke test: `/health/ready`, a GraphQL `platformInfo` query, one synthetic end-to-end job, and the cross-tenant smoke subset.
7. Monitor error rate, latency and queue age for 30 minutes before closing the change.

## 4. Rollback

| Situation | Action |
|---|---|
| Application defect, migrations additive | Redeploy the previous image tag (old code runs against the expanded schema) |
| Migration failed midway | The migration transaction rolls back (Prisma applies each migration in a transaction where PostgreSQL allows). Fix forward or restore if a non-transactional step ran |
| Data corruption by a release | Stop workers; point-in-time restore to just before the release (pgBackRest PITR); replay Bronze for the gap |
| Configuration pack defect | Retire the faulty configuration version and re-activate the previous one (versions are never edited in place) |

Destructive schema changes are never applied automatically (brief §30).

## 5. Environment configuration

- All configuration via environment variables validated at start-up (Zod). A process with invalid configuration refuses to start and names the variables, not their values.
- Secrets are injected from OpenBao or the cloud secrets manager at deploy time. They are never baked into images or Compose files in Git.
- Per-environment settings: `M360_ENVIRONMENT`, `LOG_LEVEL`, rate limits, GraphQL limits, worker concurrency per queue, pool sizes.

## 6. Dependency upgrade procedure

1. Renovate (Sprint 2) opens grouped pull requests; nothing newer than **3 days** is installable (pnpm `minimumReleaseAge`).
2. Read the release notes for majors; check peer-dependency ranges (as in ADR-0013: `@nestjs/graphql` limits TypeScript; `@nestjs/apollo` limits Apollo Server).
3. CI must pass in full, including integration tests and image scans.
4. Majors of the core stack (Node, TypeScript, NestJS, Apollo, Prisma, PostgreSQL, PostGIS, Valkey, BullMQ) need an ADR update and a run on the demo profile before pilot environments.
5. Scheduled upgrades: Apollo Server 5 → 6 **before 2027-06-10** (end of life, R23); Prisma 7 → 8 after 8.0 is stable (R24); TypeScript 6 → 7 when Nest and typescript-eslint support it (R25); Node 26 stays until Node 28 LTS (Oct 2028).

## 7. Municipal private cloud

Ansible roles install Docker, hardening, PostgreSQL/Patroni, Valkey, Nginx and the application Compose bundles on municipal VMs. Images arrive as signed offline bundles. Connectors run inside the municipal network, so no inbound internet path is required. Updates follow the municipality's change process. Splitz access is through the municipality's remote-access arrangements only.
