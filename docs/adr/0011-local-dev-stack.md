# ADR-0011: Local development stack and versions

- **Status:** Superseded by ADR-0013 (TypeScript platform baseline). The backing-service image versions below are still current; the application stack and RabbitMQ are not. · **Date:** 2026-12-12

## Context
The brief asks for stable, compatible versions and S3-compatible storage. Versions were checked against registries on 2026-12-12. `minio/minio:latest` is no longer available on Docker Hub (MinIO stopped publishing community images).

## Decision
Docker Compose with: PostGIS `17-3.6`, RabbitMQ `4.3-management`, Valkey `9.0`, SeaweedFS `4.57` (S3 API), Keycloak `26.8.2`, Mailpit `v1.35`, and an optional observability profile with Prometheus `v3.16.0` and Grafana `13.3.3`. Application: Python 3.13, Django 5.2 LTS, DRF 3.18, Celery 5.7, Polars 2.2, Node 24 LTS. All ports bound to loopback.

The application talks to object storage only through the S3 API (boto3), so production can use any S3-compatible service (cloud object storage in a South African region, or Ceph RGW/SeaweedFS/Garage in a private cloud).

## Consequences
- Fully open-source, licence-free local stack that mirrors production topology (control/reference/tenant databases).
- SeaweedFS runs without S3 authentication locally; production must enable authentication and TLS.
- Versions are pinned and updated monthly via Renovate; Django moves to 6.2 LTS after its release and a compatibility check.

## Alternatives considered
- *MinIO:* community images discontinued; source-only builds add maintenance.
- *Garage:* lightweight, but AGPL; acceptable for local use, reviewed if used in distributed artefacts.
- *LocalStack:* broader AWS emulation not needed.
