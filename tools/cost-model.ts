// Municipal360 infrastructure cost model (docs/COST_MODEL.md).
//
// Prints the tables used in docs/COST_MODEL.md. Change the unit rates below, or pass --fx to change the
// exchange-rate assumption, and re-run:
//
//     node tools/cost-model.ts > cost.md          (Node 24+ runs TypeScript directly)
//     node tools/cost-model.ts --fx 19.8
//
// All figures are indicative planning estimates in ZAR, excluding VAT. They are NOT quotes. Replace unit rates
// with written provider quotes before any budget is committed (dependency D-04). Uses erasable TypeScript only.

// ---------------------------------------------------------------------------------------------------------------
// Unit-rate assumptions (ZAR per month, excl. VAT, on-demand, South African region). Derived from USD list prices
// of SA-region cloud services at R18.00/USD, rounded. Basis of each rate: docs/COST_MODEL.md §2.
// ---------------------------------------------------------------------------------------------------------------
const BASE_FX = 18.0;
const RATES = {
  vcpuGeneral: 600, // per vCPU-month, 4 GB RAM per vCPU
  vcpuMemory: 800, // per vCPU-month, 8 GB RAM per vCPU
  ssdGb: 2.0, // block SSD per GB-month
  objectGb: 0.5, // object storage per GB-month
  backupGb: 1.0, // backup / immutable backup storage per GB-month
  egressGb: 2.8, // internet egress per GB
};
const CONTINGENCY = 0.15; // IPs, DNS, KMS calls, log volume, growth
const COMMITMENT_DISCOUNT = 0.25; // 1-year reserved / savings plan / local provider annual contract, on compute

// Annual cost to company per FTE (ZAR, 2026 planning assumption).
const SALARY = {
  devopsSre: 1_000_000,
  dba: 950_000,
  dataEngineer: 950_000,
  supportAnalyst: 550_000,
  securityEngineer: 1_200_000,
};
type Role = keyof typeof SALARY;

interface Profile {
  name: string;
  generalVcpu: number;
  memoryVcpu: number;
  ssdGb: number;
  objectGb: number;
  backupGb: number;
  egressGb: number;
  fixedMonthly: number; // load balancer / WAF / VPN gateways, or SaaS seats for local development
  drFraction: number; // warm standby as a fraction of the production subtotal
  staffing: Partial<Record<Role, number>>;
  oneOff: number; // set-up, hardening, IaC, onboarding (excl. connector builds)
  annualSecurity: number; // independent penetration test and security tooling
  notes: string;
}

const PROFILES: Profile[] = [
  {
    name: '1. Local development',
    generalVcpu: 0,
    memoryVcpu: 0,
    ssdGb: 0,
    objectGb: 0,
    backupGb: 0,
    egressGb: 0,
    fixedMonthly: 500, // GitHub Team seats (~5 users) and CI minutes overage allowance
    drFraction: 0,
    staffing: {},
    oneOff: 0,
    annualSecurity: 0,
    notes: 'Developer laptops (not costed); GitHub seats and CI allowance only.',
  },
  {
    name: '2. National demonstration',
    generalVcpu: 8,
    memoryVcpu: 0,
    ssdGb: 200,
    objectGb: 200,
    backupGb: 300,
    egressGb: 100,
    fixedMonthly: 200,
    drFraction: 0,
    staffing: { devopsSre: 0.1 },
    oneOff: 50_000,
    annualSecurity: 0,
    notes: '1 VM (8 vCPU/32 GB) running every process type in Compose. Public + synthetic data only.',
  },
  {
    name: '3. Single municipal pilot',
    // app 4 + workers 8 + ops 2 general; db 4 memory-optimised
    generalVcpu: 14,
    memoryVcpu: 4,
    ssdGb: 800,
    objectGb: 2_000,
    backupGb: 2_000,
    egressGb: 300,
    fixedMonthly: 1_200,
    drFraction: 0,
    staffing: { devopsSre: 0.3, dba: 0.2, supportAnalyst: 0.5 },
    oneOff: 150_000,
    annualSecurity: 200_000,
    notes: 'app, workers, db and ops VMs; single PostgreSQL primary with WAL archiving.',
  },
  {
    name: '4. Dedicated metropolitan',
    // app 2x8, workers 3x8, keycloak 2x2, valkey (primary+replica+sentinel) 3x2, ops 4, bastion 1 = 55 general
    // analytics 16 + db primary 16 + db standby 16 = 48 memory-optimised
    generalVcpu: 55,
    memoryVcpu: 48,
    ssdGb: 5_000,
    objectGb: 20_000,
    backupGb: 15_000,
    egressGb: 1_000,
    fixedMonthly: 3_000,
    drFraction: 0.3,
    staffing: { devopsSre: 1.0, dba: 0.5, dataEngineer: 1.0, supportAnalyst: 1.0, securityEngineer: 0.2 },
    oneOff: 500_000,
    annualSecurity: 250_000,
    notes:
      'HA app tier, Patroni PostgreSQL pair, Valkey with Sentinel, warm standby in a second SA location.',
  },
  {
    name: '5. Multi-municipality (15 tenants)',
    // app 3x8, workers 6x8, valkey 3x4, keycloak 2x4, ops 8, bastion 1 = 101 general
    // analytics 2x16 + 4 DB nodes x16 = 96 memory-optimised
    generalVcpu: 101,
    memoryVcpu: 96,
    ssdGb: 14_000,
    objectGb: 60_000,
    backupGb: 40_000,
    egressGb: 3_000,
    fixedMonthly: 6_000,
    drFraction: 0.3,
    staffing: { devopsSre: 2.0, dba: 1.0, dataEngineer: 2.0, supportAnalyst: 3.0, securityEngineer: 0.5 },
    oneOff: 800_000,
    annualSecurity: 400_000,
    notes: 'Shared SaaS: pooled tenant DB with RLS for smaller municipalities, dedicated DBs for metros.',
  },
];

type Line = [string, number];

function lines(p: Profile, rates: typeof RATES): Line[] {
  const items: Line[] = [
    ['Compute (general)', p.generalVcpu * rates.vcpuGeneral],
    ['Compute (memory-optimised)', p.memoryVcpu * rates.vcpuMemory],
    ['Block storage (SSD)', p.ssdGb * rates.ssdGb],
    ['Object storage', p.objectGb * rates.objectGb],
    ['Backups', p.backupGb * rates.backupGb],
    ['Egress', p.egressGb * rates.egressGb],
    ['Network services / seats', p.fixedMonthly],
  ];
  const sum = (xs: Line[]) => xs.reduce((a, [, v]) => a + v, 0);
  if (p.drFraction > 0) items.push(['Disaster recovery (warm standby)', sum(items) * p.drFraction]);
  items.push([`Contingency (${CONTINGENCY * 100}%)`, sum(items) * CONTINGENCY]);
  return items;
}

const monthly = (p: Profile, rates: typeof RATES) => lines(p, rates).reduce((a, [, v]) => a + v, 0);

function monthlyCommitted(p: Profile, rates: typeof RATES): number {
  const compute = p.generalVcpu * rates.vcpuGeneral + p.memoryVcpu * rates.vcpuMemory;
  return monthly(p, rates) - compute * COMMITMENT_DISCOUNT * (1 + p.drFraction) * (1 + CONTINGENCY);
}

const staffingAnnual = (p: Profile) =>
  Object.entries(p.staffing).reduce((a, [role, fte]) => a + SALARY[role as Role] * (fte ?? 0), 0);

const tco3 = (p: Profile, monthlyCost: number) =>
  monthlyCost * 36 + staffingAnnual(p) * 3 + p.annualSecurity * 3 + p.oneOff;

const zar = (x: number) => `R ${Math.round(x).toLocaleString('en-US').replace(/,/g, ' ')}`;

function main(): void {
  const fxIndex = process.argv.indexOf('--fx');
  const fx = fxIndex > -1 ? Number(process.argv[fxIndex + 1]) : BASE_FX;
  if (!Number.isFinite(fx) || fx <= 0) throw new Error('--fx must be a positive number (ZAR per USD)');
  const scale = fx / BASE_FX;
  const rates = Object.fromEntries(Object.entries(RATES).map(([k, v]) => [k, v * scale])) as typeof RATES;

  const out: string[] = [];
  out.push(`Exchange rate assumption: R${fx.toFixed(2)}/USD. All amounts ZAR excl. VAT.\n`);
  out.push('## Summary\n');
  out.push(
    '| Profile | Monthly (on-demand) | Monthly (1-yr commitment) | Annual (on-demand) | Ops staffing / yr | 3-yr TCO (on-demand) | 3-yr TCO (committed) |',
  );
  out.push('|---|---:|---:|---:|---:|---:|---:|');
  for (const p of PROFILES) {
    const m = monthly(p, rates);
    const mc = monthlyCommitted(p, rates);
    out.push(
      `| ${p.name} | ${zar(m)} | ${zar(mc)} | ${zar(m * 12)} | ${zar(staffingAnnual(p))} | ${zar(tco3(p, m))} | ${zar(tco3(p, mc))} |`,
    );
  }
  for (const p of PROFILES) {
    out.push(`\n### ${p.name}: monthly breakdown\n`);
    out.push(`${p.notes}\n`);
    out.push('| Item | ZAR / month |\n|---|---:|');
    for (const [label, value] of lines(p, rates)) if (value > 0) out.push(`| ${label} | ${zar(value)} |`);
    out.push(`| **Total** | **${zar(monthly(p, rates))}** |`);
    const staff =
      Object.entries(p.staffing)
        .map(([r, f]) => `${r} ${f}`)
        .join(', ') || 'none';
    out.push(
      `\nStaffing (FTE): ${staff} → ${zar(staffingAnnual(p))}/yr. One-off set-up ${zar(p.oneOff)}. Security testing ${zar(p.annualSecurity)}/yr.`,
    );
  }
  console.log(out.join('\n'));
}

main();
