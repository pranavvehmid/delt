alter table emails add column if not exists starred boolean not null default false;
create index if not exists emails_user_starred_idx on emails (user_email, received_at desc, id) where starred;
