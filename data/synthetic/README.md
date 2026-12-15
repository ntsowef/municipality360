# Synthetic demonstration data

**Specifications only. No generated data is committed.** The generator (`m360.synthetic`, Phase 3) reads these YAML files.

Every scenario is a *research-based hypothesis* for demonstration, not a confirmed municipal requirement, and all data produced from these specifications is synthetic. See [docs/SYNTHETIC_DATA.md](../../docs/SYNTHETIC_DATA.md).

| File | Tenant | Scenario |
|---|---|---|
| `scenarios/jhb.yaml` | demo-jhb | Stale and duplicate work orders (CRM ↔ field service) |
| `scenarios/eku.yaml` | demo-eku | Prolonged estimated meter readings and billing exposure |
| `scenarios/tsh.yaml` | demo-tsh | System availability, missing transactions, service recovery |
| `scenarios/buf.yaml` | demo-buf | Critical infrastructure maintenance and capital project exceptions |
| `scenarios/nma.yaml` | demo-nma | Water balance: physical vs commercial losses |
| `scenarios/cpt.yaml` | demo-cpt | High-volume smart meter validation |
| `scenarios/eth.yaml` | demo-eth | Water tanker operations and fleet utilisation |
| `scenarios/man.yaml` | demo-man | Unsupported estimated billing and incomplete revenue records |

Common fields: `scenario`, `tenant`, `hypothesis`, `seed`, `period`, `volume_profiles`, `source_systems`, `datasets`, `anomalies`, `expected_findings`, `disclosure`.
