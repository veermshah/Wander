-- Everything Wander's server remembers. Sign-in details live with Neon Auth, not here.
create table homes (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null,
  name text not null check (length(name) between 1 and 80),
  status text not null default 'uploading' check (status in ('uploading', 'waiting', 'building', 'ready', 'failed')),
  usable boolean not null default false,
  progress real not null default 0,
  note text not null default '',
  device text not null default '',
  frames int not null default 0,
  builder uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index homes_owner on homes (owner, created_at desc);

create table files (
  home uuid not null references homes (id) on delete cascade,
  name text not null check (name ~ '^[a-z0-9][a-z0-9.-]{0,40}$'),
  kind text not null check (kind in ('scan', 'home')),
  bytes bigint not null check (bytes > 0),
  stored boolean not null default false,
  primary key (home, name)
);

create table machines (
  id uuid primary key default gen_random_uuid(),
  owner uuid,
  code text unique,
  secret bytea not null unique,
  name text not null,
  created_at timestamptz not null default now(),
  approved_at timestamptz,
  seen_at timestamptz
);
create index machines_owner on machines (owner);
