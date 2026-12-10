-- уже применено вручную; фиксируем в миграциях
create table if not exists public.ai_public_usage (bucket text not null, day date not null default current_date, n integer not null default 0, primary key (bucket, day));
alter table public.ai_public_usage enable row level security;
revoke all on public.ai_public_usage from anon, authenticated;
create or replace function public.ai_public_hit(_bucket text, _limit integer) returns boolean
language plpgsql security definer set search_path = public as $$
declare v integer;
begin
  insert into public.ai_public_usage(bucket, day, n) values (_bucket, current_date, 1)
  on conflict (bucket, day) do update set n = public.ai_public_usage.n + 1
  returning n into v;
  return v <= _limit;
end $$;
revoke execute on function public.ai_public_hit(text, integer) from public, anon, authenticated;
grant execute on function public.ai_public_hit(text, integer) to service_role;
revoke execute on function public.search_vault_by_embedding(uuid, vector, integer) from public, anon, authenticated;
grant execute on function public.search_vault_by_embedding(uuid, vector, integer) to service_role;

-- новое: лечебные планы — собственные планы только у персонала (admin/surgeon); политика администратора не меняется
drop policy if exists "Doctors insert own plans" on public.treatment_plans;
create policy "Doctors insert own plans" on public.treatment_plans for insert to authenticated
  with check (created_by = auth.uid() and (public.has_role(auth.uid(),'admin') or public.has_role(auth.uid(),'surgeon')));
drop policy if exists "Doctors update own plans" on public.treatment_plans;
create policy "Doctors update own plans" on public.treatment_plans for update to authenticated
  using (created_by = auth.uid() and (public.has_role(auth.uid(),'admin') or public.has_role(auth.uid(),'surgeon')))
  with check (created_by = auth.uid() and (public.has_role(auth.uid(),'admin') or public.has_role(auth.uid(),'surgeon')));
drop policy if exists "Doctors manage own plan items" on public.treatment_plan_items;
create policy "Doctors manage own plan items" on public.treatment_plan_items for all to authenticated
  using (exists (select 1 from public.treatment_plans p where p.id = treatment_plan_items.plan_id and p.created_by = auth.uid())
         and (public.has_role(auth.uid(),'admin') or public.has_role(auth.uid(),'surgeon')))
  with check (exists (select 1 from public.treatment_plans p where p.id = treatment_plan_items.plan_id and p.created_by = auth.uid())
         and (public.has_role(auth.uid(),'admin') or public.has_role(auth.uid(),'surgeon')));

-- комментарии: автор не может сам пометить комментарий одобренным
drop policy if exists "Authenticated users can insert comments" on public.research_article_comments;
create policy "Authenticated users can insert comments" on public.research_article_comments for insert to authenticated
  with check (auth.uid() = user_id and (is_approved = false or public.has_role(auth.uid(),'admin')));
drop policy if exists "Authenticated users can insert comments" on public.blog_comments;
create policy "Authenticated users can insert comments" on public.blog_comments for insert to authenticated
  with check (auth.uid() = user_id and (is_approved = false or public.has_role(auth.uid(),'admin')));

-- программы физической активности меняет только администратор, чтение персоналу как было
drop policy if exists "Admins manage PA programs" on public.physical_activity_programs;
drop policy if exists "Admins insert PA programs" on public.physical_activity_programs;
drop policy if exists "Admins update PA programs" on public.physical_activity_programs;
drop policy if exists "Admins delete PA programs" on public.physical_activity_programs;
create policy "Admins insert PA programs" on public.physical_activity_programs for insert to authenticated with check (public.has_role(auth.uid(),'admin'));
create policy "Admins update PA programs" on public.physical_activity_programs for update to authenticated using (public.has_role(auth.uid(),'admin')) with check (public.has_role(auth.uid(),'admin'));
create policy "Admins delete PA programs" on public.physical_activity_programs for delete to authenticated using (public.has_role(auth.uid(),'admin'));