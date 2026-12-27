-- Backstop for the claim in placeOrder. Skipped if old rows already share an id, so a deploy cannot fail on it.
do $$
begin
  if not exists (select 1 from orders group by confirmation_id having count(*) > 1) then
    create unique index if not exists orders_confirmation_idx on orders (confirmation_id);
  end if;
end $$;
