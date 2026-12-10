-- 001_init.sql   PostgreSQL 13+
create extension if not exists pgcrypto;

create type plan_t           as enum ('free','pro','founding');
create type project_status_t as enum ('survey','quoted','accepted','installing','commissioned','closed');
create type invoice_status_t as enum ('draft','issued','partial','paid','void');
create type payment_kind_t   as enum ('receipt','reversal');
create type payment_method_t as enum ('manual_transfer','payment_link','virtual_account','cash');
create type notice_status_t  as enum ('pending','accepted','rejected');
create type sender_t         as enum ('installer','customer','agent','system');
create type catalog_kind_t   as enum ('panel','inverter','battery','mounting','cable','protection','accessory','labour');

create table installers (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  password_hash text not null,                 -- scrypt$N$r$p$salt$hash (Appendix C)
  business_name text not null,
  registration_number text,                    -- business registration, used for the verified badge
  city text, state_code text,
  whatsapp_e164 text,                          -- digits only, e.g. 2348031234567
  plan plan_t not null default 'free',
  plan_started_at timestamptz,
  paid_through date,                           -- null until a payment is recorded
  founding_price_kobo bigint,                  -- locked price for 12 months after pilot
  founding_price_until date,
  provider_subaccount_id text,                 -- split settlement (section 6)
  email_verified_at timestamptz,
  phone_verified_at timestamptz,
  verified_at timestamptz,                     -- set by the verified-badge rule (section 7.5)
  data_use_consent boolean not null default false,
  referral_code text unique,
  slug text unique,                            -- public profile URL (section 7.6)
  show_public_profile boolean not null default false,
  rates jsonb not null default '{}',           -- installation rates in kobo: {callout:{cost,price}, perKwp:{...}, perKva:{...}, perKwh:{...}}
  margin_floor numeric(4,3),                   -- installer's own minimum margin, e.g. 0.150
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index installers_email_uq on installers (lower(email));

create table customers (
  id uuid primary key default gen_random_uuid(),
  installer_id uuid not null references installers(id),
  name text not null,
  phone_enc bytea, email_enc bytea, address_enc bytea,   -- AES-256-GCM (Appendix C)
  do_not_contact boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index customers_installer_idx on customers (installer_id);

create table projects (
  id uuid primary key default gen_random_uuid(),
  installer_id uuid not null references installers(id),
  customer_id uuid not null references customers(id),
  title text not null,
  status project_status_t not null default 'survey',
  state_code text, city text, building_type text,
  load_mode text not null default 'detailed' check (load_mode in ('detailed','aggregate')),
  backup_start smallint not null default 18 check (backup_start between 0 and 23),
  backup_end   smallint not null default 24 check (backup_end between 0 and 24),
  chemistry text not null default 'lifepo4' check (chemistry in ('lifepo4','agm','gel','tubular')),
  load_profile jsonb not null default '{"night":0.25,"day":0.5,"evening":0.25}',
  aggregate_daily_wh numeric, aggregate_running_w numeric, aggregate_surge_extra_w numeric default 0,
  off_grid boolean not null default false,
  psh_design numeric(4,2), psh_source text,               -- sun hours, with provenance (S4)
  cable_length_m numeric(5,1),
  lead_id uuid,                                           -- FK added in 002
  version int not null default 1,                         -- optimistic concurrency, per row
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  closed_at timestamptz
);
create index projects_installer_status_idx on projects (installer_id, status);

create table project_appliances (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  name text not null, category text,
  qty int not null check (qty >= 1),
  watts numeric not null check (watts >= 0),
  use_factor numeric not null default 1 check (use_factor between 0 and 1),
  duty_cycle numeric not null default 1 check (duty_cycle between 0 and 1),
  is_motor boolean not null default false,
  surge_mult numeric check (surge_mult is null or surge_mult >= 1),
  hours_per_day numeric not null check (hours_per_day between 0 and 24),
  hours_in_window numeric not null check (hours_in_window between 0 and 24),
  check (not is_motor or surge_mult is not null)
);
create index appliances_project_idx on project_appliances (project_id);

create table catalog_items (
  id uuid primary key default gen_random_uuid(),
  installer_id uuid not null references installers(id),
  kind catalog_kind_t not null,
  product_key text,                      -- normalised brand+model, used to compare prices across installers
  sku text, name text not null, brand text,
  cost_kobo bigint not null check (cost_kobo >= 0),
  price_kobo bigint not null check (price_kobo >= 0),
  warranty_months int,
  specs jsonb not null default '{}',     -- electrical fields, see 1.3
  active boolean not null default true,
  version int not null default 1,
  updated_at timestamptz not null default now()
);
create index catalog_installer_kind_idx on catalog_items (installer_id, kind) where active;
create index catalog_product_key_idx on catalog_items (product_key);

create table price_history (
  id bigserial primary key,
  catalog_item_id uuid not null references catalog_items(id),
  product_key text, region text,
  cost_kobo bigint not null, price_kobo bigint not null,
  source text not null check (source in ('installer','distributor_import','supplier_import')),
  recorded_at timestamptz not null default now()
);
create index price_history_key_time_idx on price_history (product_key, recorded_at);

-- Sizing results are immutable rows: input, output, sizing_version.
create table designs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id),
  sizing_version text not null,
  input jsonb not null, result jsonb not null,
  created_at timestamptz not null default now()
);

create table quotes (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id),
  installer_id uuid not null references installers(id),
  number text not null,
  created_at timestamptz not null default now(),
  unique (installer_id, number)
);

create table quote_versions (
  id uuid primary key default gen_random_uuid(),
  quote_id uuid not null references quotes(id),
  version int not null,
  supersedes_id uuid references quote_versions(id),   -- supersession is recorded on the NEW row; old rows never change
  design_id uuid references designs(id),
  sizing_version text not null,
  assumptions jsonb not null,                          -- full snapshot of every assumption used
  subtotal_kobo bigint not null check (subtotal_kobo >= 0),
  total_kobo bigint not null check (total_kobo >= 0),
  cost_total_kobo bigint not null check (cost_total_kobo >= 0),
  confirmations jsonb not null default '{}',           -- {surge, compatibility, cableBreaker} all true before send
  sent_at timestamptz,
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  unique (quote_id, version)
);

create table quote_lines (
  id uuid primary key default gen_random_uuid(),
  quote_version_id uuid not null references quote_versions(id),
  position smallint not null,
  catalog_item_id uuid references catalog_items(id),
  description text not null,
  qty numeric not null check (qty > 0),
  unit_cost_kobo bigint not null, unit_price_kobo bigint not null,
  line_total_kobo bigint generated always as ((round(qty * unit_price_kobo))::bigint) stored,
  unique (quote_version_id, position)
);

create table invoices (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id),
  installer_id uuid not null references installers(id),
  quote_version_id uuid not null unique references quote_versions(id),
  number text not null,
  status invoice_status_t not null default 'draft',
  total_kobo bigint not null check (total_kobo > 0),
  issued_at timestamptz,
  created_at timestamptz not null default now(),
  unique (installer_id, number)
);

create table invoice_stages (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references invoices(id),
  position smallint not null,
  label text not null,
  amount_kobo bigint not null check (amount_kobo > 0),
  due_date date not null,
  reference_code text not null unique,        -- printed on invoice, used for transfer matching
  unique (invoice_id, position)
);

-- Append-only ledger. Corrections are reversal rows. Balances are derived, never stored.
create table payments (
  id uuid primary key default gen_random_uuid(),
  stage_id uuid not null references invoice_stages(id),
  kind payment_kind_t not null,
  amount_kobo bigint not null check (amount_kobo > 0),
  reverses_id uuid references payments(id),
  method payment_method_t not null,
  reference text,
  provider text, provider_event_id text,
  provider_fee_kobo bigint not null default 0,
  sunwise_fee_kobo bigint not null default 0,
  confirmed_by uuid references installers(id),       -- null only when confirmed by a verified provider webhook
  note text,
  created_at timestamptz not null default now(),
  check ((kind = 'reversal') = (reverses_id is not null)),
  check (confirmed_by is not null or provider_event_id is not null)
);
create unique index payments_ref_uq on payments (stage_id, reference) where reference is not null;
create unique index payments_provider_event_uq on payments (provider, provider_event_id) where provider_event_id is not null;
create index payments_stage_idx on payments (stage_id);

create view stage_balances as
select s.id as stage_id, s.invoice_id, s.amount_kobo,
       coalesce(sum(case p.kind when 'receipt' then p.amount_kobo else -p.amount_kobo end), 0)::bigint as paid_kobo,
       (s.amount_kobo - coalesce(sum(case p.kind when 'receipt' then p.amount_kobo else -p.amount_kobo end), 0))::bigint as balance_kobo
from invoice_stages s left join payments p on p.stage_id = s.id
group by s.id;

-- Customer actions are inserts into their own tables: they never touch an installer row version (D4).
create table messages (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id),
  sender sender_t not null,
  body text not null check (length(body) <= 4000),
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index messages_project_idx on messages (project_id, created_at);

create table notices (               -- customer transfer notices: a claim, not a payment
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id),
  stage_id uuid references invoice_stages(id),
  amount_kobo bigint check (amount_kobo > 0),
  reference text, sender_name text,
  proof_file_key text,               -- object storage key, if uploaded
  status notice_status_t not null default 'pending',
  payment_id uuid references payments(id),
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);

create table customer_links (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id),
  token_hash bytea not null unique,    -- SHA-256 of the token; the lookup uses this index, never a scan
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create table sessions (
  id_hash bytea primary key,
  installer_id uuid not null references installers(id),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create table rate_limits (
  key text not null, window_start timestamptz not null, count int not null default 0,
  primary key (key, window_start)
);
create table login_attempts (
  account_hash bytea primary key, failures int not null default 0,
  last_failure_at timestamptz, locked_until timestamptz
);

create table audit_log (
  id bigserial primary key,
  installer_id uuid,
  actor text not null,                 -- 'installer:<id>' | 'customer:<link id>' | 'agent' | 'system' | 'provider:<name>'
  action text not null, entity text, entity_id text,
  args jsonb, created_at timestamptz not null default now()
);
create index audit_installer_time_idx on audit_log (installer_id, created_at);

create table command_log (            -- idempotency
  idempotency_key uuid primary key, installer_id uuid, command text not null,
  response jsonb, created_at timestamptz not null default now()
);

create table config (key text primary key, value jsonb not null, updated_at timestamptz not null default now());

create table events (                 -- product analytics (section 14)
  id bigserial primary key, installer_id uuid, name text not null,
  props jsonb not null default '{}', created_at timestamptz not null default now()
);
create index events_name_time_idx on events (name, created_at);
create index events_installer_time_idx on events (installer_id, created_at);

create table consents (
  id bigserial primary key, installer_id uuid not null references installers(id),
  kind text not null check (kind in ('terms','privacy','data_use')),
  version text not null, accepted_at timestamptz not null default now(), ip_hash bytea
);

create table jobs (
  id bigserial primary key, kind text not null, payload jsonb not null default '{}',
  state text not null default 'queued' check (state in ('queued','running','done','failed')),
  run_at timestamptz not null default now(),
  attempts int not null default 0, max_attempts int not null default 5,
  locked_at timestamptz, locked_by text, last_error text,
  dedupe_key text unique, created_at timestamptz not null default now()
);
create index jobs_ready_idx on jobs (run_at) where state = 'queued';

create table reminders_sent (
  stage_id uuid not null references invoice_stages(id), offset_days int not null,
  channel text not null check (channel in ('whatsapp_link','whatsapp_api')),
  created_at timestamptz not null default now(), primary key (stage_id, offset_days)
);

create table agent_drafts (
  id uuid primary key default gen_random_uuid(),
  installer_id uuid not null references installers(id),
  kind text not null check (kind in ('survey','quote','message','payment_match')),
  payload jsonb not null, source_refs jsonb not null default '[]',
  status text not null default 'draft' check (status in ('draft','confirmed','discarded')),
  created_at timestamptz not null default now(), confirmed_at timestamptz
);
create table ai_usage (
  id bigserial primary key, installer_id uuid not null, draft_id uuid,
  model text not null, input_tokens int not null, output_tokens int not null,
  cost_kobo bigint not null, created_at timestamptz not null default now()
);

-- ---------- Immutability and append-only rules, enforced by the database ----------
create function forbid_mutation() returns trigger language plpgsql as $$
begin raise exception '% on % is not allowed (append-only)', tg_op, tg_table_name; end $$;

create trigger payments_append_only  before update or delete on payments  for each row execute function forbid_mutation();
create trigger audit_append_only     before update or delete on audit_log for each row execute function forbid_mutation();
create trigger designs_append_only   before update or delete on designs   for each row execute function forbid_mutation();

create function quote_version_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'quote_versions are immutable'; end if;
  if old.accepted_at is not null then raise exception 'accepted quote version is immutable'; end if;
  if (new.quote_id, new.version, new.supersedes_id, new.design_id, new.sizing_version, new.assumptions,
      new.subtotal_kobo, new.total_kobo, new.cost_total_kobo)
     is distinct from
     (old.quote_id, old.version, old.supersedes_id, old.design_id, old.sizing_version, old.assumptions,
      old.subtotal_kobo, old.total_kobo, old.cost_total_kobo)
  then raise exception 'quote version content is immutable; create a new version'; end if;
  if old.sent_at is not null and new.sent_at is distinct from old.sent_at then raise exception 'sent_at is set once'; end if;
  return new;
end $$;
create trigger quote_versions_guard before update or delete on quote_versions for each row execute function quote_version_guard();

create function quote_lines_guard() returns trigger language plpgsql as $$
declare v quote_versions;
begin
  select * into v from quote_versions where id = coalesce(old.quote_version_id, new.quote_version_id);
  if v.sent_at is not null then raise exception 'lines of a sent quote version are immutable'; end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
create trigger quote_lines_guard before update or delete on quote_lines for each row execute function quote_lines_guard();
