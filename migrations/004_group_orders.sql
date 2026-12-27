-- A group order fills the host's cart. Each line remembers who added it.
create table if not exists group_orders (
  id text primary key,
  code text not null unique,
  host_id text not null references users(id),
  status text not null default 'open',
  created_at timestamptz not null default now()
);

create table if not exists group_members (
  group_id text not null references group_orders(id),
  user_id text not null references users(id),
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);

alter table carts add column if not exists group_id text references group_orders(id);
alter table cart_items add column if not exists added_by text references users(id);

create index if not exists group_orders_host_idx on group_orders (host_id, created_at desc);
