import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { EpayPayment, EpayRuntimeConfig } from "../../src/lib/epay-core";

/**
 * Infra-estrutura de testes isolados (PGlite em memória + cliente Supabase
 * falso sobre o Postgres real). Nenhum dado de produção é usado.
 */

export const TEST_CONFIG: EpayRuntimeConfig = {
  apiUrl: "https://epay.test/api/v1",
  secretKey: "sk_test_contacerta_unit_secret",
  webhookSecret: "whsec_contacerta_unit_webhook",
  expectedLivemode: false,
  timeoutMs: 2_000,
};

export const FIXED = {
  adminUser: "a0000000-0000-4000-8000-000000000001",
  employeeUser: "a0000000-0000-4000-8000-000000000002",
  platformAdmin: "a0000000-0000-4000-8000-000000000003",
};

/** Features do snapshot de produção (aprovado) + marcador para provar preservação. */
export const PRE_MIGRATION_PLANS = [
  {
    slug: "gratis",
    name: "Grátis",
    description: "descrição original do Grátis",
    monthly_price: 0,
    yearly_price: 0,
    currency: "MZN",
    active: true,
    display_order: 1,
    limits: { users: 1, clients: -1, products: 5, storage_mb: 100, sales_per_month: 30, invoices_per_month: 30, marker: "gratis" },
    features: [
      "Vendas, stock, dívidas e clientes",
      "Funciona mesmo sem internet",
      "Recibos por WhatsApp e em PDF",
      "Relatório do mês em Excel e PDF",
      "MARCADOR-PROPRIO-GRATIS",
    ],
    grace_period_days: 0,
  },
  {
    slug: "basico",
    name: "Básico",
    description: "descrição original do Básico",
    monthly_price: 99,
    yearly_price: 990,
    currency: "MZN",
    active: true,
    display_order: 2,
    limits: { users: 2, clients: 300, products: 300, storage_mb: 500, sales_per_month: 300, invoices_per_month: 300, marker: "basico" },
    features: [
      "Tudo do plano Grátis",
      "Gestão de stock",
      "Gestão de despesas",
      "Relatórios avançados",
      "Exportação de dados",
      "Faturação",
      "Dashboard completo",
      "MARCADOR-PROPRIO-BASICO",
    ],
    grace_period_days: 3,
  },
  {
    slug: "profissional",
    name: "Profissional",
    description: "descrição original do Profissional",
    monthly_price: 249,
    yearly_price: 2490,
    currency: "MZN",
    active: true,
    display_order: 3,
    limits: { users: 5, clients: -1, products: -1, storage_mb: 2000, sales_per_month: -1, invoices_per_month: -1, marker: "profissional" },
    features: [
      "Tudo do Grátis, sem limites",
      "Faturas numeradas com o NUIT",
      "Equipa: você + 4 funcionários",
      "Avisos diários no telemóvel",
      "MARCADOR-PROPRIO-PROFISSIONAL",
    ],
    grace_period_days: 7,
  },
  {
    slug: "empresarial",
    name: "Empresarial",
    description: "descrição original do Empresarial",
    monthly_price: 499,
    yearly_price: 4990,
    currency: "MZN",
    active: true,
    display_order: 4,
    limits: { users: 15, clients: -1, products: -1, storage_mb: 10000, sales_per_month: -1, invoices_per_month: -1, marker: "empresarial" },
    features: [
      "Tudo do Profissional",
      "Equipa: você + 14 funcionários",
      "Suporte prioritário",
      "MARCADOR-PROPRIO-EMPRESARIAL",
    ],
    grace_period_days: 14,
  },
  {
    slug: "trial-18-dias",
    name: "Teste 18 dias",
    description: "plano de teste interno",
    monthly_price: 0,
    yearly_price: 0,
    currency: "MZN",
    active: false,
    display_order: 99,
    limits: { users: 1, marker: "trial" },
    features: ["MARCADOR-PROPRIO-TRIAL"],
    grace_period_days: 0,
  },
] as const;

export const EXPECTED_PRICES: Record<string, { monthly: number; yearly: number }> = {
  gratis: { monthly: 0, yearly: 0 },
  basico: { monthly: 99, yearly: 990 },
  profissional: { monthly: 159, yearly: 1590 },
  empresarial: { monthly: 250, yearly: 2500 },
  "trial-18-dias": { monthly: 0, yearly: 0 },
};

const BASE_SCHEMA_SQL = `
create role anon nologin;
create role authenticated nologin;
create role service_role nologin;

create schema if not exists auth;
create table auth.users (
  id uuid primary key
);

create or replace function auth.uid() returns uuid
language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;

create or replace function auth.role() returns text
language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), current_user)
$$;

create table public.businesses (
  id uuid primary key default gen_random_uuid(),
  name text not null
);

create table public.business_users (
  business_id uuid not null references public.businesses(id),
  user_id uuid not null references auth.users(id),
  role text not null,
  primary key (business_id, user_id)
);

create table public.platform_admins (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid not null unique references auth.users(id),
  email text not null,
  active boolean not null default true
);

create table public.plans (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  description text,
  monthly_price numeric(12,2) not null default 0 check (monthly_price >= 0),
  yearly_price numeric(12,2) not null default 0 check (yearly_price >= 0),
  currency text not null default 'MZN',
  active boolean not null default true,
  display_order integer not null default 0,
  limits jsonb not null default '{}'::jsonb,
  features jsonb not null default '[]'::jsonb,
  grace_period_days integer not null default 0 check (grace_period_days >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  plan_id uuid not null references public.plans(id),
  billing_cycle text not null check (billing_cycle in ('monthly', 'yearly')),
  status text not null default 'pending' check (status in ('pending', 'active', 'past_due', 'expired', 'cancelled', 'suspended')),
  start_date timestamptz,
  current_period_start timestamptz,
  current_period_end timestamptz,
  auto_renew boolean not null default false,
  cancelled_at timestamptz,
  cancellation_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index subscriptions_one_current_per_business
  on public.subscriptions (business_id)
  where status in ('pending', 'active', 'past_due', 'suspended');

create table public.subscription_payments (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  subscription_id uuid not null references public.subscriptions(id),
  plan_id uuid not null references public.plans(id),
  amount numeric(12,2) not null check (amount >= 0),
  currency text not null default 'MZN',
  billing_cycle text not null check (billing_cycle in ('monthly', 'yearly')),
  payment_method text not null check (payment_method in ('mpesa', 'emola', 'mkesh', 'bank_transfer', 'cash', 'other')),
  status text not null default 'pending' check (status in ('pending', 'confirmed', 'rejected', 'cancelled', 'refunded')),
  reference text not null unique,
  transaction_id text unique,
  notes text,
  paid_at timestamptz,
  confirmed_at timestamptz,
  confirmed_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.subscription_audit_logs (
  id uuid primary key default gen_random_uuid(),
  business_id uuid references public.businesses(id) on delete set null,
  actor_id uuid references auth.users(id),
  action text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create or replace function public.is_platform_admin() returns boolean
language sql security definer stable set search_path = public as $$
  select exists (
    select 1 from public.platform_admins
    where auth_user_id = auth.uid() and active
  )
$$;

create or replace function public.current_user_role(p_business_id uuid) returns text
language sql security definer stable set search_path = public as $$
  select role from public.business_users
  where business_id = p_business_id and user_id = auth.uid()
  limit 1
$$;
`;

const PRODUCTION_LIKE_0023_SQL = `
alter table public.subscription_payments add column if not exists provider text;
alter table public.subscription_payments add column if not exists provider_payment_id text;
alter table public.subscription_payments add column if not exists provider_checkout_url text;

create unique index if not exists subscription_payments_provider_payment_id_key
  on public.subscription_payments (provider, provider_payment_id)
  where provider_payment_id is not null;
`;

export const MIGRATION_0026_SQL = readFileSync(
  path.join(process.cwd(), "supabase", "migrations", "0026_epay_planos_precos.sql"),
  "utf8"
);

export async function createBaseDb(): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(BASE_SCHEMA_SQL);
  return db;
}

export async function seedPreMigration(db: PGlite): Promise<void> {
  for (const plan of PRE_MIGRATION_PLANS) {
    await db.query(
      `insert into public.plans
        (name, slug, description, monthly_price, yearly_price, currency, active, display_order, limits, features, grace_period_days)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb, $11)`,
      [
        plan.name,
        plan.slug,
        plan.description,
        plan.monthly_price,
        plan.yearly_price,
        plan.currency,
        plan.active,
        plan.display_order,
        JSON.stringify(plan.limits),
        JSON.stringify(plan.features),
        plan.grace_period_days,
      ]
    );
  }
  await db.query("insert into auth.users (id) values ($1), ($2), ($3)", [
    FIXED.adminUser,
    FIXED.employeeUser,
    FIXED.platformAdmin,
  ]);
  await db.query(
    "insert into public.platform_admins (auth_user_id, email) values ($1, $2)",
    [FIXED.platformAdmin, "admin@teste.invalid"]
  );
}

export type SetupOptions = {
  withProductionLike0023?: boolean;
  applyMigration?: boolean;
  seed?: boolean;
  migrationSql?: string;
};

export async function setupDb(options: SetupOptions = {}): Promise<PGlite> {
  const db = await createBaseDb();
  if (options.seed !== false) {
    await seedPreMigration(db);
  }
  if (options.withProductionLike0023 !== false) {
    await db.exec(PRODUCTION_LIKE_0023_SQL);
  }
  if (options.applyMigration !== false) {
    await db.exec(options.migrationSql ?? MIGRATION_0026_SQL);
  }
  return db;
}

/**
 * Base "antes da 0026": esquema base + planos antigos (Profissional 249,
 * Empresarial 499) + colunas da 0023, ainda sem a nova migração.
 */
export async function setupPreMigrationDb(): Promise<PGlite> {
  return setupDb({ applyMigration: false });
}

export async function queryRows<T extends Record<string, unknown>>(
  db: PGlite,
  sql: string,
  params: unknown[] = []
): Promise<T[]> {
  const result = await db.query<T>(sql, params as never[]);
  return result.rows;
}

export async function getPlan(db: PGlite, slug: string): Promise<Record<string, unknown>> {
  const rows = await queryRows(db, "select * from public.plans where slug = $1", [slug]);
  const row = rows[0];
  if (!row) throw new Error(`plano inexistente no teste: ${slug}`);
  return row;
}

export type FakeResult = { data: unknown; error: { message: string } | null };

type Filter = { kind: "eq" | "is"; column: string; value: unknown };

/**
 * Cliente Supabase falso mínimo (apenas o subconjunto usado pela liquidação
 * ePay: from().select/update().eq()/is().maybeSingle() e rpc()).
 */
export class FakeAdmin {
  auth: { sub: string | null; role: string } = { sub: null, role: "service_role" };
  rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  updateCalls: Array<{ table: string; values: Record<string, unknown>; filters: Filter[] }> = [];
  failNextRpcError: string | null = null;
  failNextUpdateError: string | null = null;
  rpcHook: ((fn: string, args: Record<string, unknown>) => Promise<FakeResult | null>) | null = null;

  constructor(readonly db: PGlite) {}

  asServiceRole(): this {
    this.auth = { sub: null, role: "service_role" };
    return this;
  }

  asUser(userId: string): this {
    this.auth = { sub: userId, role: "authenticated" };
    return this;
  }

  asPlatformAdmin(): this {
    this.auth = { sub: FIXED.platformAdmin, role: "authenticated" };
    return this;
  }

  asSupabase(): SupabaseClient {
    return this as unknown as SupabaseClient;
  }

  async applyAuth(): Promise<void> {
    await this.db.query(
      "select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claim.role', $2, false)",
      [this.auth.sub ?? "", this.auth.role]
    );
  }

  from(table: string): FakeQuery {
    return new FakeQuery(this, table);
  }

  async rpc(fn: string, args: Record<string, unknown> = {}): Promise<FakeResult> {
    if (this.rpcHook) {
      const hooked = await this.rpcHook(fn, args);
      if (hooked) return hooked;
    }
    return this.callRpcDirect(fn, args);
  }

  async callRpcDirect(fn: string, args: Record<string, unknown>): Promise<FakeResult> {
    this.rpcCalls.push({ fn, args: { ...args } });
    if (this.failNextRpcError) {
      const message = this.failNextRpcError;
      this.failNextRpcError = null;
      return { data: null, error: { message } };
    }
    await this.applyAuth();
    const casts: Record<string, string> = {
      p_business_id: "::uuid",
      p_payment_id: "::uuid",
      p_plan_id: "::uuid",
      p_confirm: "::boolean",
      p_billing_cycle: "::text",
      p_payment_method: "::text",
      p_transaction_id: "::text",
      p_notes: "::text",
    };
    const entries = Object.entries(args).filter(([, value]) => value !== undefined);
    const sql = `select * from public.${fn}(${entries
      .map(([key], index) => `${key} => $${index + 1}${casts[key] ?? ""}`)
      .join(", ")})`;
    try {
      const result = await this.db.query(sql, entries.map(([, value]) => value) as never[]);
      return { data: result.rows[0] ?? null, error: null };
    } catch (error) {
      return { data: null, error: { message: (error as Error).message } };
    }
  }

  async rows<T extends Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    return queryRows<T>(this.db, sql, params);
  }
}

export class FakeQuery implements PromiseLike<FakeResult> {
  private action: "select" | "update" = "select";
  private columns = "*";
  private updates: Record<string, unknown> | null = null;
  private filters: Filter[] = [];

  constructor(private readonly admin: FakeAdmin, private readonly table: string) {}

  select(columns: string): this {
    this.columns = columns;
    return this;
  }

  update(values: Record<string, unknown>): this {
    this.action = "update";
    this.updates = values;
    return this;
  }

  eq(column: string, value: unknown): this {
    this.filters.push({ kind: "eq", column, value });
    return this;
  }

  is(column: string, value: unknown): this {
    this.filters.push({ kind: "is", column, value });
    return this;
  }

  maybeSingle(): Promise<FakeResult> {
    return this.execute(true);
  }

  then<TResult1 = FakeResult, TResult2 = never>(
    onfulfilled?: ((value: FakeResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
  ): Promise<TResult1 | TResult2> {
    return this.execute(false).then(onfulfilled, onrejected);
  }

  private buildWhere(params: unknown[]): string {
    if (this.filters.length === 0) return "";
    const parts = this.filters.map((filter) => {
      if (filter.kind === "is" && filter.value === null) {
        return `${filter.column} is null`;
      }
      params.push(filter.value);
      return `${filter.column} = $${params.length}`;
    });
    return ` where ${parts.join(" and ")}`;
  }

  private async execute(single: boolean): Promise<FakeResult> {
    try {
      if (this.action === "update") {
        if (this.admin.failNextUpdateError) {
          const message = this.admin.failNextUpdateError;
          this.admin.failNextUpdateError = null;
          return { data: null, error: { message } };
        }
        const values = this.updates ?? {};
        this.admin.updateCalls.push({ table: this.table, values, filters: [...this.filters] });
        const keys = Object.keys(values).filter((key) => values[key] !== undefined);
        if (keys.length === 0) return { data: null, error: null };
        const params: unknown[] = keys.map((key) => values[key]);
        const setSql = keys.map((key, index) => `${key} = $${index + 1}`).join(", ");
        const where = this.buildWhere(params);
        const returning = this.columns === "*" ? " *" : ` ${this.columns}`;
        const sql = `update public.${this.table} set ${setSql}${where} returning${returning}`;
        const result = await this.admin.db.query(sql, params as never[]);
        if (single) {
          if (result.rows.length > 1) {
            return { data: null, error: { message: "multiple rows returned" } };
          }
          return { data: result.rows[0] ?? null, error: null };
        }
        return { data: result.rows, error: null };
      }

      const params: unknown[] = [];
      const where = this.buildWhere(params);
      const limit = single ? " limit 1" : "";
      const result = await this.admin.db.query(
        `select ${this.columns} from public.${this.table}${where}${limit}`,
        params as never[]
      );
      if (single) {
        if (result.rows.length > 1) {
          return { data: null, error: { message: "multiple rows returned" } };
        }
        return { data: result.rows[0] ?? null, error: null };
      }
      return { data: result.rows, error: null };
    } catch (error) {
      return { data: null, error: { message: (error as Error).message } };
    }
  }
}

export type BusinessFixture = {
  businessId: string;
  adminUserId: string;
  employeeUserId: string;
};

export async function createBusiness(db: PGlite, name = "Negócio Fictício"): Promise<BusinessFixture> {
  const businessId = randomUUID();
  const adminUserId = randomUUID();
  const employeeUserId = randomUUID();
  await db.query("insert into auth.users (id) values ($1), ($2)", [adminUserId, employeeUserId]);
  await db.query("insert into public.businesses (id, name) values ($1, $2)", [businessId, name]);
  await db.query(
    "insert into public.business_users (business_id, user_id, role) values ($1, $2, 'admin'), ($1, $3, 'employee')",
    [businessId, adminUserId, employeeUserId]
  );
  return { businessId, adminUserId, employeeUserId };
}

export async function createPaymentViaRpc(
  db: PGlite,
  admin: FakeAdmin,
  business: BusinessFixture,
  planSlug: string,
  cycle: "monthly" | "yearly"
): Promise<Record<string, unknown>> {
  const plan = await getPlan(db, planSlug);
  admin.asUser(business.adminUserId);
  const result = await admin.rpc("create_subscription_payment", {
    p_plan_id: plan.id,
    p_billing_cycle: cycle,
    p_payment_method: "other",
    p_notes: "Pagamento automático EPay",
  });
  if (result.error || !result.data) {
    throw new Error(`falha ao criar pagamento no teste: ${result.error?.message ?? "sem dados"}`);
  }
  admin.asServiceRole();
  return result.data as Record<string, unknown>;
}

export async function claimEpay(
  db: PGlite,
  paymentId: string,
  providerPaymentId: string | null
): Promise<void> {
  await db.query(
    "update public.subscription_payments set provider = 'epay', provider_payment_id = $2, provider_livemode = false where id = $1",
    [paymentId, providerPaymentId]
  );
}

export async function readPayment(db: PGlite, id: string): Promise<Record<string, unknown>> {
  const rows = await queryRows(db, "select * from public.subscription_payments where id = $1", [id]);
  const row = rows[0];
  if (!row) throw new Error("pagamento não encontrado");
  return row;
}

export async function readSubscription(db: PGlite, businessId: string): Promise<Record<string, unknown>> {
  const rows = await queryRows(
    db,
    "select * from public.subscriptions where business_id = $1 order by created_at desc limit 1",
    [businessId]
  );
  const row = rows[0];
  if (!row) throw new Error("assinatura não encontrada");
  return row;
}

export async function readAuditLogs(db: PGlite, businessId: string): Promise<Record<string, unknown>[]> {
  return queryRows(
    db,
    "select * from public.subscription_audit_logs where business_id = $1 order by created_at asc",
    [businessId]
  );
}

export type RemotePaymentOverrides = Partial<EpayPayment> & {
  local?: { id: string; reference: string; amount: number | string };
};

export function makeRemotePayment(overrides: RemotePaymentOverrides = {}): EpayPayment {
  const id = overrides.id ?? `pay_${randomUUID().replace(/-/g, "")}`;
  const local = overrides.local;
  const amountSource = overrides.amount ?? local?.amount ?? 159;
  const amount =
    typeof amountSource === "number" ? amountSource.toFixed(2) : String(amountSource);
  const reference = overrides.external_reference ?? local?.reference ?? "CC-TESTE-000001";
  const metadata: Record<string, unknown> = { ...(overrides.metadata ?? {}) };
  if (local && metadata.payment_id === undefined) metadata.payment_id = local.id;
  return {
    id,
    status: "paid",
    amount,
    fee: "15.90",
    net_amount: "143.10",
    currency: "MZN",
    description: "ContaCerta Profissional · Mensalidade",
    external_reference: reference,
    payment_type: "mpesa",
    payment_url: `https://checkout.epay.co.mz/p/${id}`,
    created_at: "2026-12-27T10:00:00+02:00",
    paid_at: "2026-12-27T10:00:05+02:00",
    origin: "api",
    livemode: false,
    product_url: null,
    merchant_name: null,
    failure_code: null,
    failure_cause: null,
    failure_message: null,
    ...overrides,
    metadata,
  };
}

export function remoteForLocal(
  local: Record<string, unknown>,
  overrides: RemotePaymentOverrides = {}
): EpayPayment {
  return makeRemotePayment({
    local: {
      id: String(local.id),
      reference: String(local.reference),
      amount: local.amount as number | string,
    },
    ...overrides,
  });
}

export function fakeEpayFetch(
  payments: EpayPayment[],
  calls: string[] = []
): typeof fetch {
  const byId = new Map(payments.map((payment) => [payment.id, payment]));
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = init?.method ?? "GET";
    calls.push(`${method} ${url}`);
    const id = url.startsWith(`${TEST_CONFIG.apiUrl}/payments/`)
      ? decodeURIComponent(url.slice(`${TEST_CONFIG.apiUrl}/payments/`.length).split("?")[0] ?? "")
      : null;
    if ((method === "GET" || method === "POST") && id) {
      const payment = byId.get(id);
      if (payment) {
        return new Response(JSON.stringify(payment), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ message: "Pagamento não encontrado" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(JSON.stringify({ message: "rota não simulada" }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  };
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
