create policy "Users can read their saved items"
on public.saved_items
for select
to authenticated
using ((select auth.uid()) = user_id);

create policy "Users can create their saved items"
on public.saved_items
for insert
to authenticated
with check ((select auth.uid()) = user_id);
