-- ============================================================================
-- Invoice Maker — Supabase PostgreSQL Schema, RBAC & Realtime Presence Setup
-- Run this entire script once in your Supabase Dashboard -> SQL Editor.
-- ============================================================================

-- 1. Workspace Owner Preferences
create table if not exists public.workspace_users (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null default 'Workspace Owner' check (char_length(name) between 1 and 120),
  email text not null default '',
  mobile_number text not null default '',
  default_currency text not null default 'BDT' check (default_currency in ('BDT', 'USD', 'EUR', 'GBP')),
  default_template text not null default 'classic' check (default_template in ('classic', 'modern', 'executive')),
  invoice_prefix text not null default 'INV-',
  default_tax_rate numeric not null default 0 check (default_tax_rate >= 0 and default_tax_rate <= 100),
  whatsapp_message_template text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. Staff Invitations & Workspace Access Lookup
create table if not exists public.staff_members (
  id text primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  owner_name text not null default 'Workspace Owner',
  name text not null check (char_length(name) between 2 and 120),
  email text not null check (char_length(email) between 3 and 160),
  mobile_number text not null default '',
  role text not null default 'staff' check (role in ('manager', 'staff')),
  data_scope text not null default 'all' check (data_scope in ('all', 'own')),
  status text not null default 'active' check (status in ('active', 'disabled')),
  staff_uid uuid null references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_staff_members_owner on public.staff_members(owner_id);
create index if not exists idx_staff_members_email on public.staff_members(lower(email));

create table if not exists public.workspace_access (
  staff_uid uuid primary key references auth.users(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  staff_id text not null,
  email text not null,
  role text not null default 'staff' check (role in ('manager', 'staff')),
  data_scope text not null default 'all' check (data_scope in ('all', 'own')),
  status text not null default 'active' check (status in ('active', 'disabled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_workspace_access_owner on public.workspace_access(owner_id);

-- 3. Business Profiles
create table if not exists public.profiles (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 140),
  address text not null default '',
  phone_number text not null default '',
  email text not null default '',
  tax_id text not null default '',
  payment_notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_profiles_user on public.profiles(user_id);
create index if not exists idx_profiles_user_created on public.profiles(user_id, created_at desc);

-- 4. Clients
create table if not exists public.clients (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 140),
  address text not null default '',
  phone_number text not null default '',
  email text not null default '',
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_clients_user on public.clients(user_id);
create index if not exists idx_clients_user_created on public.clients(user_id, created_at desc);

-- 5. Catalog Items & Inventory
create table if not exists public.items (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 160),
  description text not null default '',
  unit_price numeric not null default 0 check (unit_price >= 0),
  unit_label text not null default 'Unit',
  sku text not null default '',
  category text not null default '',
  cost_price numeric not null default 0 check (cost_price >= 0),
  stock_qty numeric not null default 0,
  low_stock_alert numeric not null default 5 check (low_stock_alert >= 0),
  track_stock boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_items_user on public.items(user_id);
create index if not exists idx_items_user_created on public.items(user_id, created_at desc);

-- 6. Invoices & Line Items
create table if not exists public.invoices (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  invoice_number text not null check (char_length(invoice_number) between 1 and 60),
  doc_type text not null default 'invoice' check (doc_type in ('invoice', 'estimate')),
  client_id text not null,
  client_name text not null,
  profile_id text not null,
  profile_name text not null,
  issue_date text not null,
  due_date text not null,
  currency text not null default 'BDT' check (currency in ('BDT', 'USD', 'EUR', 'GBP')),
  status text not null default 'unpaid' check (status in ('paid', 'partial', 'unpaid', 'draft')),
  template_id text not null default 'classic' check (template_id in ('classic', 'modern', 'executive')),
  subtotal numeric not null default 0 check (subtotal >= 0),
  tax_rate numeric not null default 0 check (tax_rate >= 0 and tax_rate <= 100),
  tax_amount numeric not null default 0 check (tax_amount >= 0),
  discount_amount numeric not null default 0 check (discount_amount >= 0),
  total_amount numeric not null default 0 check (total_amount >= 0),
  paid_amount numeric not null default 0 check (paid_amount >= 0),
  notes text not null default '',
  share_token text not null default '',
  created_by_uid uuid null,
  created_by_email text not null default '',
  created_by_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_invoices_user on public.invoices(user_id);
create index if not exists idx_invoices_user_date on public.invoices(user_id, issue_date desc, created_at desc);
create index if not exists idx_invoices_share_token on public.invoices(share_token);
create index if not exists idx_invoices_creator_email on public.invoices(user_id, lower(created_by_email));

create table if not exists public.invoice_line_items (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  invoice_id text not null references public.invoices(id) on delete cascade,
  item_id text null,
  name text not null,
  description text not null default '',
  quantity numeric not null default 1 check (quantity > 0),
  unit_price numeric not null default 0 check (unit_price >= 0),
  line_total numeric not null default 0 check (line_total >= 0),
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_invoice_lines_invoice on public.invoice_line_items(invoice_id);
create index if not exists idx_invoice_lines_invoice_sort on public.invoice_line_items(invoice_id, sort_order asc);
create index if not exists idx_invoice_lines_user on public.invoice_line_items(user_id);
create index if not exists idx_invoice_lines_user_sort on public.invoice_line_items(user_id, sort_order asc);

create table if not exists public.invoice_payments (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  invoice_id text not null references public.invoices(id) on delete cascade,
  client_id text not null default '',
  receipt_number text not null,
  amount numeric not null default 0 check (amount > 0),
  payment_date text not null,
  method text not null default 'cash',
  reference text not null default '',
  note text not null default '',
  created_by_uid uuid null,
  created_by_name text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_invoice_payments_invoice on public.invoice_payments(invoice_id);
create index if not exists idx_invoice_payments_invoice_date on public.invoice_payments(invoice_id, payment_date desc, created_at desc);
create index if not exists idx_invoice_payments_user on public.invoice_payments(user_id);
create index if not exists idx_invoice_payments_user_date on public.invoice_payments(user_id, payment_date desc, created_at desc);

-- 6b. Inventory Stock Movements
create table if not exists public.inventory_movements (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  item_id text not null,
  item_name text not null default '',
  movement_type text not null default 'adjustment' check (movement_type in ('purchase', 'sale', 'adjustment', 'return')),
  quantity_delta numeric not null default 0,
  unit_cost numeric not null default 0 check (unit_cost >= 0),
  total_cost numeric not null default 0 check (total_cost >= 0),
  balance_after numeric not null default 0,
  reference_type text not null default 'manual' check (reference_type in ('manual', 'invoice', 'expense')),
  reference_id text not null default '',
  reference_label text not null default '',
  note text not null default '',
  movement_date text not null,
  created_by_uid uuid null,
  created_by_name text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_inventory_movements_user_date on public.inventory_movements(user_id, movement_date desc, created_at desc);
create index if not exists idx_inventory_movements_item on public.inventory_movements(user_id, item_id, created_at desc);
create index if not exists idx_inventory_movements_ref on public.inventory_movements(user_id, reference_type, reference_id);

-- 6c. Accounting Cashbook / Ledger Entries
create table if not exists public.accounting_entries (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  entry_type text not null default 'expense' check (entry_type in ('expense', 'income', 'capital', 'drawing')),
  category text not null default 'General',
  title text not null check (char_length(title) between 1 and 200),
  amount numeric not null default 0 check (amount >= 0),
  currency text not null default 'BDT' check (currency in ('BDT', 'USD', 'EUR', 'GBP')),
  payment_method text not null default 'cash' check (payment_method in ('cash', 'bkash', 'nagad', 'bank', 'card', 'other')),
  entry_date text not null,
  reference text not null default '',
  party_name text not null default '',
  note text not null default '',
  linked_item_id text not null default '',
  linked_movement_id text not null default '',
  created_by_uid uuid null,
  created_by_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_accounting_entries_user_date on public.accounting_entries(user_id, entry_date desc, created_at desc);
create index if not exists idx_accounting_entries_type on public.accounting_entries(user_id, entry_type, entry_date desc);

-- Preserve immutable invoice creator fields across updates
create or replace function public.preserve_invoice_creator()
returns trigger
language plpgsql
as $$
begin
  new.created_by_uid := old.created_by_uid;
  new.created_by_email := old.created_by_email;
  new.created_by_name := case
    when coalesce(old.created_by_name, '') <> '' then old.created_by_name
    else coalesce(new.created_by_name, '')
  end;
  return new;
end;
$$;

drop trigger if exists trg_preserve_invoice_creator on public.invoices;
create trigger trg_preserve_invoice_creator
before update on public.invoices
for each row
execute function public.preserve_invoice_creator();

-- 7. Live Workspace Online Presence
create table if not exists public.workspace_presence (
  member_uid uuid primary key references auth.users(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  role text not null default 'owner' check (role in ('owner', 'manager', 'staff')),
  online boolean not null default true,
  last_active_at timestamptz not null default now()
);

create index if not exists idx_workspace_presence_owner_online
  on public.workspace_presence(owner_id, online);

-- ============================================================================
-- Helper RBAC Functions (SECURITY DEFINER)
-- ============================================================================

create or replace function public.current_user_email()
returns text
language sql
stable
as $$
  select lower(coalesce(auth.jwt() ->> 'email', ''));
$$;

create or replace function public.is_workspace_owner(target_owner_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null and auth.uid() = target_owner_id;
$$;

create or replace function public.is_active_workspace_member(target_owner_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null and (
    auth.uid() = target_owner_id
    or exists (
      select 1
      from public.workspace_access wa
      where wa.staff_uid = auth.uid()
        and wa.owner_id = target_owner_id
        and wa.status = 'active'
    )
  );
$$;

create or replace function public.is_active_workspace_manager(target_owner_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null and (
    auth.uid() = target_owner_id
    or exists (
      select 1
      from public.workspace_access wa
      where wa.staff_uid = auth.uid()
        and wa.owner_id = target_owner_id
        and wa.status = 'active'
        and wa.role = 'manager'
    )
  );
$$;

create or replace function public.can_access_invoice(target_owner_id uuid, creator_email text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null and (
    auth.uid() = target_owner_id
    or exists (
      select 1
      from public.workspace_access wa
      where wa.staff_uid = auth.uid()
        and wa.owner_id = target_owner_id
        and wa.status = 'active'
        and (
          wa.data_scope = 'all'
          or lower(coalesce(creator_email, '')) = public.current_user_email()
        )
    )
  );
$$;

-- ============================================================================
-- Enable Row Level Security (RLS) & Policies
-- ============================================================================

alter table public.workspace_users enable row level security;
alter table public.staff_members enable row level security;
alter table public.workspace_access enable row level security;
alter table public.profiles enable row level security;
alter table public.clients enable row level security;
alter table public.items enable row level security;
alter table public.invoices enable row level security;
alter table public.invoice_line_items enable row level security;
alter table public.invoice_payments enable row level security;
alter table public.inventory_movements enable row level security;
alter table public.accounting_entries enable row level security;
alter table public.workspace_presence enable row level security;

-- workspace_users (single-owner: first registered user claims the workspace owner row)
create or replace function public.has_workspace_owner()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.workspace_users);
$$;

drop policy if exists "workspace_users_select" on public.workspace_users;
create policy "workspace_users_select" on public.workspace_users
  for select using (auth.uid() = id);

drop policy if exists "workspace_users_insert" on public.workspace_users;
create policy "workspace_users_insert" on public.workspace_users
  for insert with check (auth.uid() = id and not public.has_workspace_owner());

drop policy if exists "workspace_users_update" on public.workspace_users;
create policy "workspace_users_update" on public.workspace_users
  for update using (auth.uid() = id) with check (auth.uid() = id);

-- staff_members
drop policy if exists "staff_members_select" on public.staff_members;
create policy "staff_members_select" on public.staff_members
  for select using (
    public.is_workspace_owner(owner_id)
    or (lower(email) = public.current_user_email() and public.current_user_email() <> '')
  );

drop policy if exists "staff_members_insert" on public.staff_members;
create policy "staff_members_insert" on public.staff_members
  for insert with check (public.is_workspace_owner(owner_id));

drop policy if exists "staff_members_update" on public.staff_members;
create policy "staff_members_update" on public.staff_members
  for update using (
    public.is_workspace_owner(owner_id)
    or (lower(email) = public.current_user_email() and public.current_user_email() <> '')
  )
  with check (
    public.is_workspace_owner(owner_id)
    or (
      lower(email) = public.current_user_email()
      and staff_uid = auth.uid()
    )
  );

drop policy if exists "staff_members_delete" on public.staff_members;
create policy "staff_members_delete" on public.staff_members
  for delete using (public.is_workspace_owner(owner_id));

-- workspace_access
drop policy if exists "workspace_access_select" on public.workspace_access;
create policy "workspace_access_select" on public.workspace_access
  for select using (auth.uid() = staff_uid or public.is_workspace_owner(owner_id));

drop policy if exists "workspace_access_insert" on public.workspace_access;
create policy "workspace_access_insert" on public.workspace_access
  for insert with check (
    public.is_workspace_owner(owner_id)
    or (
      auth.uid() = staff_uid
      and exists (
        select 1
        from public.staff_members sm
        where sm.id = staff_id
          and sm.owner_id = owner_id
          and sm.status = 'active'
          and lower(sm.email) = public.current_user_email()
      )
    )
  );

drop policy if exists "workspace_access_update" on public.workspace_access;
create policy "workspace_access_update" on public.workspace_access
  for update using (public.is_workspace_owner(owner_id) or auth.uid() = staff_uid)
  with check (
    public.is_workspace_owner(owner_id)
    or (
      auth.uid() = staff_uid
      and exists (
        select 1
        from public.staff_members sm
        where sm.id = staff_id
          and sm.owner_id = owner_id
          and sm.status = 'active'
          and lower(sm.email) = public.current_user_email()
      )
    )
  );

drop policy if exists "workspace_access_delete" on public.workspace_access;
create policy "workspace_access_delete" on public.workspace_access
  for delete using (public.is_workspace_owner(owner_id) or auth.uid() = staff_uid);

-- profiles
drop policy if exists "profiles_select" on public.profiles;
create policy "profiles_select" on public.profiles
  for select using (public.is_active_workspace_member(user_id));

drop policy if exists "profiles_insert" on public.profiles;
create policy "profiles_insert" on public.profiles
  for insert with check (public.is_active_workspace_manager(user_id));

drop policy if exists "profiles_update" on public.profiles;
create policy "profiles_update" on public.profiles
  for update using (public.is_active_workspace_manager(user_id))
  with check (public.is_active_workspace_manager(user_id));

drop policy if exists "profiles_delete" on public.profiles;
create policy "profiles_delete" on public.profiles
  for delete using (public.is_active_workspace_manager(user_id));

-- clients
drop policy if exists "clients_select" on public.clients;
create policy "clients_select" on public.clients
  for select using (public.is_active_workspace_member(user_id));

drop policy if exists "clients_insert" on public.clients;
create policy "clients_insert" on public.clients
  for insert with check (public.is_active_workspace_member(user_id));

drop policy if exists "clients_update" on public.clients;
create policy "clients_update" on public.clients
  for update using (public.is_active_workspace_member(user_id))
  with check (public.is_active_workspace_member(user_id));

drop policy if exists "clients_delete" on public.clients;
create policy "clients_delete" on public.clients
  for delete using (public.is_active_workspace_manager(user_id));

-- items
drop policy if exists "items_select" on public.items;
create policy "items_select" on public.items
  for select using (public.is_active_workspace_member(user_id));

drop policy if exists "items_insert" on public.items;
create policy "items_insert" on public.items
  for insert with check (public.is_active_workspace_member(user_id));

drop policy if exists "items_update" on public.items;
create policy "items_update" on public.items
  for update using (public.is_active_workspace_member(user_id))
  with check (public.is_active_workspace_member(user_id));

drop policy if exists "items_delete" on public.items;
create policy "items_delete" on public.items
  for delete using (public.is_active_workspace_manager(user_id));

-- invoices
drop policy if exists "invoices_select" on public.invoices;
create policy "invoices_select" on public.invoices
  for select using (public.can_access_invoice(user_id, created_by_email));

drop policy if exists "invoices_insert" on public.invoices;
create policy "invoices_insert" on public.invoices
  for insert with check (
    public.is_active_workspace_member(user_id)
    and (
      public.is_workspace_owner(user_id)
      or (
        created_by_uid = auth.uid()
        and lower(created_by_email) = public.current_user_email()
      )
    )
  );

drop policy if exists "invoices_update" on public.invoices;
create policy "invoices_update" on public.invoices
  for update using (public.can_access_invoice(user_id, created_by_email))
  with check (public.can_access_invoice(user_id, created_by_email));

drop policy if exists "invoices_delete" on public.invoices;
create policy "invoices_delete" on public.invoices
  for delete using (
    public.is_active_workspace_manager(user_id)
    and public.can_access_invoice(user_id, created_by_email)
  );

-- invoice_line_items
drop policy if exists "invoice_lines_select" on public.invoice_line_items;
create policy "invoice_lines_select" on public.invoice_line_items
  for select using (public.is_active_workspace_member(user_id));

drop policy if exists "invoice_lines_insert" on public.invoice_line_items;
create policy "invoice_lines_insert" on public.invoice_line_items
  for insert with check (public.is_active_workspace_member(user_id));

drop policy if exists "invoice_lines_update" on public.invoice_line_items;
create policy "invoice_lines_update" on public.invoice_line_items
  for update using (public.is_active_workspace_member(user_id))
  with check (public.is_active_workspace_member(user_id));

drop policy if exists "invoice_lines_delete" on public.invoice_line_items;
create policy "invoice_lines_delete" on public.invoice_line_items
  for delete using (public.is_active_workspace_member(user_id));

-- invoice_payments
drop policy if exists "invoice_payments_select" on public.invoice_payments;
create policy "invoice_payments_select" on public.invoice_payments
  for select using (public.is_active_workspace_member(user_id));

drop policy if exists "invoice_payments_insert" on public.invoice_payments;
create policy "invoice_payments_insert" on public.invoice_payments
  for insert with check (public.is_active_workspace_member(user_id));

drop policy if exists "invoice_payments_update" on public.invoice_payments;
create policy "invoice_payments_update" on public.invoice_payments
  for update using (public.is_active_workspace_member(user_id))
  with check (public.is_active_workspace_member(user_id));

drop policy if exists "invoice_payments_delete" on public.invoice_payments;
create policy "invoice_payments_delete" on public.invoice_payments
  for delete using (public.is_active_workspace_manager(user_id));

-- inventory_movements
drop policy if exists "inventory_movements_select" on public.inventory_movements;
create policy "inventory_movements_select" on public.inventory_movements
  for select using (public.is_active_workspace_member(user_id));

drop policy if exists "inventory_movements_insert" on public.inventory_movements;
create policy "inventory_movements_insert" on public.inventory_movements
  for insert with check (
    public.is_active_workspace_manager(user_id)
    or (public.is_active_workspace_member(user_id) and reference_type = 'invoice')
  );

drop policy if exists "inventory_movements_update" on public.inventory_movements;
create policy "inventory_movements_update" on public.inventory_movements
  for update using (public.is_active_workspace_manager(user_id))
  with check (public.is_active_workspace_manager(user_id));

drop policy if exists "inventory_movements_delete" on public.inventory_movements;
create policy "inventory_movements_delete" on public.inventory_movements
  for delete using (
    public.is_active_workspace_manager(user_id)
    or (public.is_active_workspace_member(user_id) and reference_type = 'invoice')
  );

-- accounting_entries (Owner & Manager only)
drop policy if exists "accounting_entries_select" on public.accounting_entries;
create policy "accounting_entries_select" on public.accounting_entries
  for select using (public.is_active_workspace_manager(user_id));

drop policy if exists "accounting_entries_insert" on public.accounting_entries;
create policy "accounting_entries_insert" on public.accounting_entries
  for insert with check (public.is_active_workspace_manager(user_id));

drop policy if exists "accounting_entries_update" on public.accounting_entries;
create policy "accounting_entries_update" on public.accounting_entries
  for update using (public.is_active_workspace_manager(user_id))
  with check (public.is_active_workspace_manager(user_id));

drop policy if exists "accounting_entries_delete" on public.accounting_entries;
create policy "accounting_entries_delete" on public.accounting_entries
  for delete using (public.is_active_workspace_manager(user_id));

-- workspace_presence
drop policy if exists "workspace_presence_select" on public.workspace_presence;
create policy "workspace_presence_select" on public.workspace_presence
  for select using (public.is_active_workspace_member(owner_id));

drop policy if exists "workspace_presence_insert" on public.workspace_presence;
create policy "workspace_presence_insert" on public.workspace_presence
  for insert with check (
    auth.uid() = member_uid
    and public.is_active_workspace_member(owner_id)
  );

drop policy if exists "workspace_presence_update" on public.workspace_presence;
create policy "workspace_presence_update" on public.workspace_presence
  for update using (auth.uid() = member_uid)
  with check (
    auth.uid() = member_uid
    and public.is_active_workspace_member(owner_id)
  );

drop policy if exists "workspace_presence_delete" on public.workspace_presence;
create policy "workspace_presence_delete" on public.workspace_presence
  for delete using (auth.uid() = member_uid or public.is_workspace_owner(owner_id));

-- Enable Supabase Realtime for workspace_presence
do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'workspace_presence'
  ) then
    alter publication supabase_realtime add table public.workspace_presence;
  end if;
end $$;

-- Single-owner setup complete: the first registered user in workspace_users becomes the sole Admin/Owner.


