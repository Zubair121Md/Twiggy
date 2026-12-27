create table if not exists users (
  id text primary key,
  email text not null unique,
  password_hash text not null,
  name text not null,
  diet text not null,
  allergens jsonb not null default '[]'::jsonb,
  city text not null,
  budget integer not null default 500,
  address_line text not null,
  lat double precision not null,
  lng double precision not null,
  created_at timestamptz not null default now()
);

create table if not exists sessions (
  token_hash text primary key,
  user_id text not null references users(id),
  kind text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create table if not exists restaurants (
  id text primary key,
  name text not null,
  city text not null,
  cuisine text not null,
  description text not null,
  lat double precision not null,
  lng double precision not null,
  rating double precision not null,
  open_hours text not null,
  is_open boolean not null,
  price_band integer not null
);

create table if not exists dishes (
  id text primary key,
  restaurant_id text not null references restaurants(id),
  name text not null,
  veg_type text not null,
  jain_friendly boolean not null,
  spice_level integer not null,
  allergens jsonb not null default '[]'::jsonb,
  price integer not null,
  prep_minutes integer not null,
  rating double precision not null
);

create table if not exists carts (
  user_id text primary key references users(id),
  restaurant_id text references restaurants(id),
  updated_at timestamptz not null default now()
);

create table if not exists cart_items (
  user_id text not null references users(id),
  dish_id text not null references dishes(id),
  quantity integer not null,
  primary key (user_id, dish_id)
);

create table if not exists confirmations (
  id text primary key,
  user_id text not null references users(id),
  cart_hash text not null,
  total integer not null,
  high_value_required boolean not null,
  high_value_acked boolean not null,
  snapshot jsonb not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists orders (
  id text primary key,
  user_id text not null references users(id),
  restaurant_id text not null references restaurants(id),
  status text not null,
  total integer not null,
  eta_minutes integer not null,
  address_line text not null,
  confirmation_id text not null,
  placed_at timestamptz not null default now(),
  cancelled_at timestamptz
);

create table if not exists order_items (
  order_id text not null references orders(id),
  dish_id text not null,
  name text not null,
  quantity integer not null,
  price integer not null,
  veg_type text not null,
  allergens jsonb not null,
  primary key (order_id, dish_id)
);

create table if not exists chat_state (
  user_id text primary key references users(id),
  pending text not null default 'none',
  confirmation_id text,
  high_value_asked boolean not null default false,
  last_order_id text,
  memory jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists chat_messages (
  id text primary key,
  user_id text not null references users(id),
  role text not null,
  content text not null,
  tool_trace jsonb,
  created_at timestamptz not null default now()
);

create index if not exists dishes_restaurant_idx on dishes (restaurant_id);
create index if not exists restaurants_city_idx on restaurants (city);
create index if not exists orders_user_idx on orders (user_id, placed_at desc);
create index if not exists sessions_user_idx on sessions (user_id);
