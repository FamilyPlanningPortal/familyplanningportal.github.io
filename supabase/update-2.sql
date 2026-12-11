-- =====================================================================
-- Update 2: Delete Report, Delete Account, Reset Password.
-- Run once in Supabase › SQL Editor (already included in schema.sql).
-- =====================================================================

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
