create policy "Users can update their saved items"
on public.saved_items
for update
to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);

create policy "Users can delete their saved items"
on public.saved_items
for delete
to authenticated
using ((select auth.uid()) = user_id);
