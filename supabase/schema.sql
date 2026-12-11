-- =====================================================================
-- Family Planning Portal — Babak Super Health Center
-- Supabase schema: run this whole file once in Supabase › SQL Editor.
-- =====================================================================

-- ---------- Tables ----------------------------------------------------

create table if not exists public.settings (
  id int primary key default 1 check (id = 1),
  region text not null default 'Davao Region',
  province text not null default 'Davao del Norte',
  facility_name text not null default 'Babak Super Health Center',
  noted_by_name text not null default '',
  noted_by_contact text not null default '',
  noted_by_email text not null default '',
  updated_at timestamptz not null default now()
);
insert into public.settings (id) values (1) on conflict (id) do nothing;

create table if not exists public.barangays (
  id bigint generated always as identity primary key,
  name text not null unique,
  facility_name text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  full_name text not null default '',
  role text not null default 'pending' check (role in ('pending', 'admin', 'barangay')),
  barangay_id bigint references public.barangays (id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.commodities (
  id bigint generated always as identity primary key,
  name text not null unique,
  unit text not null,
  sort_order int not null default 0,
  reorder_level int check (reorder_level is null or reorder_level >= 0),
  active boolean not null default true
);
insert into public.commodities (name, unit, sort_order) values
  ('Pills (COC)', 'cycle', 1),
  ('Pills (POP)', 'cycle', 2),
  ('DMPA', 'vial', 3),
  ('I.U.D.', 'pc', 4),
  ('Implant', 'pc', 5),
  ('Male Condoms', 'pc', 6),
  ('SDM Beads', 'cycle beads', 7)
on conflict (name) do nothing;

create table if not exists public.supply_batches (
  id bigint generated always as identity primary key,
  commodity_id bigint not null references public.commodities (id),
  brand_name text not null,
  batch_no text not null default '',
  lot_no text not null default '',
  expiry_date date not null,
  quantity int not null check (quantity > 0),
  source text not null default 'DOH Central' check (source in ('DOH Central', 'Others')),
  date_received date not null default current_date,
  notes text not null default '',
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.distributions (
  id bigint generated always as identity primary key,
  batch_id bigint not null references public.supply_batches (id) on delete restrict,
  barangay_id bigint not null references public.barangays (id) on delete restrict,
  quantity int not null check (quantity > 0),
  date_sent date not null default current_date,
  status text not null default 'pending' check (status in ('pending', 'received')),
  received_at timestamptz,
  received_by uuid references auth.users (id) on delete set null,
  notes text not null default '',
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists distributions_batch_idx on public.distributions (batch_id);
create index if not exists distributions_brgy_idx on public.distributions (barangay_id, status);

create table if not exists public.monthly_reports (
  id bigint generated always as identity primary key,
  barangay_id bigint not null references public.barangays (id) on delete cascade,
  year int not null check (year between 2000 and 2100),
  month int not null check (month between 1 and 12),
  date_accomplished date,
  status text not null default 'draft' check (status in ('draft', 'submitted', 'approved', 'returned')),
  admin_note text not null default '',
  prepared_by_name text not null default '',
  prepared_by_contact text not null default '',
  prepared_by_email text not null default '',
  submitted_at timestamptz,
  reviewed_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (barangay_id, year, month)
);

create table if not exists public.report_lines (
  id bigint generated always as identity primary key,
  report_id bigint not null references public.monthly_reports (id) on delete cascade,
  commodity_id bigint not null references public.commodities (id),
  beginning int not null default 0 check (beginning >= 0),
  received_doh int not null default 0 check (received_doh >= 0),
  received_others int not null default 0 check (received_others >= 0),
  adj_plus int not null default 0 check (adj_plus >= 0),
  adj_minus int not null default 0 check (adj_minus >= 0),
  issuance int not null default 0 check (issuance >= 0),
  remarks text not null default '',
  unique (report_id, commodity_id)
);

-- ---------- Helper functions -----------------------------------------

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role = 'admin');
$$;

create or replace function public.is_approved() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role in ('admin', 'barangay'));
$$;

create or replace function public.my_barangay() returns bigint
language sql stable security definer set search_path = public as $$
  select barangay_id from profiles where id = auth.uid() and role = 'barangay';
$$;

-- New sign-ups get a 'pending' profile until Admin approves them.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, email, full_name)
  values (new.id, new.email, coalesce(new.raw_user_meta_data ->> 'full_name', ''))
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- A distribution can never take more than a batch has left, and expired
-- batches cannot be sent out.
create or replace function public.check_distribution() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_qty int;
  v_exp date;
  v_used int;
begin
  select quantity, expiry_date into v_qty, v_exp
  from supply_batches where id = new.batch_id for update;

  if v_qty is null then
    raise exception 'Batch not found.';
  end if;
  if tg_op = 'INSERT' and v_exp < current_date then
    raise exception 'This batch expired on %. Choose another batch.', v_exp;
  end if;

  select coalesce(sum(quantity), 0) into v_used
  from distributions where batch_id = new.batch_id and id <> new.id;

  if v_used + new.quantity > v_qty then
    raise exception 'Not enough stock in this batch. Remaining: %', v_qty - v_used;
  end if;
  return new;
end $$;

drop trigger if exists trg_check_distribution on public.distributions;
create trigger trg_check_distribution
  before insert or update of quantity, batch_id on public.distributions
  for each row execute function public.check_distribution();

-- A batch's quantity cannot be lowered below what was already distributed.
create or replace function public.check_batch_quantity() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_used int;
begin
  select coalesce(sum(quantity), 0) into v_used from distributions where batch_id = new.id;
  if new.quantity < v_used then
    raise exception 'Quantity cannot be lower than the % already distributed.', v_used;
  end if;
  return new;
end $$;

drop trigger if exists trg_check_batch_quantity on public.supply_batches;
create trigger trg_check_batch_quantity
  before update of quantity on public.supply_batches
  for each row execute function public.check_batch_quantity();

create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

drop trigger if exists trg_reports_touch on public.monthly_reports;
create trigger trg_reports_touch before update on public.monthly_reports
  for each row execute function public.touch_updated_at();

-- Barangay staff may only change their own report's working fields; the
-- review fields (admin_note, reviewed_at) belong to Admin.
create or replace function public.guard_report_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then
    new.admin_note := old.admin_note;
    new.reviewed_at := old.reviewed_at;
    new.barangay_id := old.barangay_id;
    new.year := old.year;
    new.month := old.month;
  end if;
  return new;
end $$;

drop trigger if exists trg_guard_report on public.monthly_reports;
create trigger trg_guard_report before update on public.monthly_reports
  for each row execute function public.guard_report_update();

-- Barangay confirms that a delivery from Admin has arrived.
create or replace function public.confirm_distribution(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  update distributions
     set status = 'received', received_at = now(), received_by = auth.uid()
   where id = p_id and barangay_id = my_barangay() and status = 'pending';
  if not found then
    raise exception 'Delivery not found or already confirmed.';
  end if;
end $$;

-- ---------- Stock view -----------------------------------------------

create or replace view public.batch_stock with (security_invoker = true) as
select b.*,
       c.name as commodity_name,
       c.unit,
       c.sort_order,
       coalesce(d.used, 0)::int as distributed,
       (b.quantity - coalesce(d.used, 0))::int as remaining
from supply_batches b
join commodities c on c.id = b.commodity_id
left join (
  select batch_id, sum(quantity) as used from distributions group by batch_id
) d on d.batch_id = b.id;

-- ---------- Row Level Security ---------------------------------------

alter table public.settings        enable row level security;
alter table public.barangays       enable row level security;
alter table public.profiles        enable row level security;
alter table public.commodities     enable row level security;
alter table public.supply_batches  enable row level security;
alter table public.distributions   enable row level security;
alter table public.monthly_reports enable row level security;
alter table public.report_lines    enable row level security;

-- settings / barangays / commodities: everyone approved reads, Admin writes
drop policy if exists settings_read on public.settings;
create policy settings_read on public.settings for select to authenticated using (is_approved());
drop policy if exists settings_admin on public.settings;
create policy settings_admin on public.settings for update to authenticated using (is_admin()) with check (is_admin());

drop policy if exists barangays_read on public.barangays;
create policy barangays_read on public.barangays for select to authenticated using (is_approved());
drop policy if exists barangays_admin on public.barangays;
create policy barangays_admin on public.barangays for all to authenticated using (is_admin()) with check (is_admin());

drop policy if exists commodities_read on public.commodities;
create policy commodities_read on public.commodities for select to authenticated using (is_approved());
drop policy if exists commodities_admin on public.commodities;
create policy commodities_admin on public.commodities for all to authenticated using (is_admin()) with check (is_admin());

-- profiles: you see your own; Admin sees and edits everyone
drop policy if exists profiles_read on public.profiles;
create policy profiles_read on public.profiles for select to authenticated using (id = auth.uid() or is_admin());
drop policy if exists profiles_admin on public.profiles;
create policy profiles_admin on public.profiles for update to authenticated using (is_admin()) with check (is_admin());

-- supply batches: Admin manages; barangays may read batch details
drop policy if exists batches_read on public.supply_batches;
create policy batches_read on public.supply_batches for select to authenticated using (is_approved());
drop policy if exists batches_admin on public.supply_batches;
create policy batches_admin on public.supply_batches for all to authenticated using (is_admin()) with check (is_admin());

-- distributions: Admin manages; a barangay reads its own (confirms via function)
drop policy if exists dist_read on public.distributions;
create policy dist_read on public.distributions for select to authenticated
  using (is_admin() or barangay_id = my_barangay());
drop policy if exists dist_admin on public.distributions;
create policy dist_admin on public.distributions for all to authenticated using (is_admin()) with check (is_admin());

-- monthly reports
drop policy if exists reports_read on public.monthly_reports;
create policy reports_read on public.monthly_reports for select to authenticated
  using (is_admin() or barangay_id = my_barangay());
drop policy if exists reports_admin on public.monthly_reports;
create policy reports_admin on public.monthly_reports for all to authenticated using (is_admin()) with check (is_admin());
drop policy if exists reports_brgy_insert on public.monthly_reports;
create policy reports_brgy_insert on public.monthly_reports for insert to authenticated
  with check (barangay_id = my_barangay() and status in ('draft', 'submitted'));
drop policy if exists reports_brgy_update on public.monthly_reports;
create policy reports_brgy_update on public.monthly_reports for update to authenticated
  using (barangay_id = my_barangay() and status in ('draft', 'returned'))
  with check (barangay_id = my_barangay() and status in ('draft', 'submitted'));

-- report lines follow their report
drop policy if exists lines_read on public.report_lines;
create policy lines_read on public.report_lines for select to authenticated
  using (is_admin() or exists (
    select 1 from monthly_reports r where r.id = report_id and r.barangay_id = my_barangay()));
drop policy if exists lines_admin on public.report_lines;
create policy lines_admin on public.report_lines for all to authenticated using (is_admin()) with check (is_admin());
drop policy if exists lines_brgy_write on public.report_lines;
create policy lines_brgy_write on public.report_lines for all to authenticated
  using (exists (select 1 from monthly_reports r
                 where r.id = report_id and r.barangay_id = my_barangay() and r.status in ('draft', 'returned')))
  with check (exists (select 1 from monthly_reports r
                 where r.id = report_id and r.barangay_id = my_barangay() and r.status in ('draft', 'returned')));

-- ---------- Grants ---------------------------------------------------

-- Newer Supabase projects don't grant table access automatically.
-- Row Level Security above still decides which rows each user sees.
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant select on public.batch_stock to authenticated;
grant execute on function public.confirm_distribution(bigint) to authenticated;
grant execute on function public.is_admin(), public.is_approved(), public.my_barangay() to authenticated;

-- ---------- Delete / reset (Admin) ----------------------------------

-- Barangays may delete their own report while it is a draft or returned.
drop policy if exists reports_brgy_delete on public.monthly_reports;
create policy reports_brgy_delete on public.monthly_reports for delete to authenticated
  using (barangay_id = my_barangay() and status in ('draft', 'returned'));

-- Admin deletes a user account (never their own).
create or replace function public.admin_delete_user(p_id uuid) returns void
language plpgsql security definer set search_path = public, auth as $$
begin
  if not is_admin() then raise exception 'Only Admin can delete accounts.'; end if;
  if p_id = auth.uid() then raise exception 'You cannot delete your own account.'; end if;
  delete from auth.users where id = p_id;
end $$;

-- Admin sets a new password for a user.
create or replace function public.admin_set_password(p_id uuid, p_password text) returns void
language plpgsql security definer set search_path = public, auth, extensions as $$
begin
  if not is_admin() then raise exception 'Only Admin can reset passwords.'; end if;
  if length(coalesce(p_password, '')) < 6 then raise exception 'Password must be at least 6 characters.'; end if;
  update auth.users
     set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')),
         updated_at = now()
   where id = p_id;
  if not found then raise exception 'Account not found.'; end if;
end $$;

revoke execute on function public.admin_delete_user(uuid) from public, anon;
revoke execute on function public.admin_set_password(uuid, text) from public, anon;
grant execute on function public.admin_delete_user(uuid) to authenticated;
grant execute on function public.admin_set_password(uuid, text) to authenticated;

-- =====================================================================
-- AFTER you sign up your own account in the portal, make it Admin:
--   update public.profiles set role = 'admin'
--   where email = 'your-email@example.com';
-- =====================================================================
