-- ============================================================================
-- KELİMAT — SUPABASE AUTH, DATABASE & PRIVATE MEDIA STORAGE SCHEMA
-- Supabase Dashboard > SQL Editor içine yapıştırıp "Run" butonuna basın.
-- ============================================================================

-- 1. Kullanıcı kelime kayıtları tablosu
create table if not exists public.entries (
  id text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  word text not null,
  word_plain text not null default '',
  meaning text not null default '',
  nuance text not null default '',
  date_key text not null,
  created_at bigint not null,
  type_tags jsonb not null default '[]'::jsonb,
  morphology jsonb not null default '{"root":"","forms":"","preposition":""}'::jsonb,
  preposition_usages jsonb not null default '[]'::jsonb,
  synonyms jsonb not null default '[]'::jsonb,
  antonyms jsonb not null default '[]'::jsonb,
  contexts jsonb not null default '[]'::jsonb,
  youtube_clips jsonb not null default '[]'::jsonb,
  srs jsonb not null default '{"status":"new","nextReview":0,"interval":0,"easeFactor":2.5,"reps":0,"lapses":0}'::jsonb,
  image_url text,
  image_credit text,
  image_path text,
  audio_path text,
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

create index if not exists idx_entries_user_created
  on public.entries (user_id, created_at desc);

create index if not exists idx_entries_user_date
  on public.entries (user_id, date_key desc);

-- 2. Kullanıcı ayarları (özel basın kaynakları vb.)
create table if not exists public.user_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  custom_press_sources jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

-- 3. Row Level Security (RLS) — Her kullanıcı SADECE kendi verisine erişebilir
alter table public.entries enable row level security;
alter table public.user_settings enable row level security;

drop policy if exists "entries_select_own" on public.entries;
create policy "entries_select_own" on public.entries
  for select using (auth.uid() = user_id);

drop policy if exists "entries_insert_own" on public.entries;
create policy "entries_insert_own" on public.entries
  for insert with check (auth.uid() = user_id);

drop policy if exists "entries_update_own" on public.entries;
create policy "entries_update_own" on public.entries
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "entries_delete_own" on public.entries;
create policy "entries_delete_own" on public.entries
  for delete using (auth.uid() = user_id);

drop policy if exists "user_settings_select_own" on public.user_settings;
create policy "user_settings_select_own" on public.user_settings
  for select using (auth.uid() = user_id);

drop policy if exists "user_settings_insert_own" on public.user_settings;
create policy "user_settings_insert_own" on public.user_settings
  for insert with check (auth.uid() = user_id);

drop policy if exists "user_settings_update_own" on public.user_settings;
create policy "user_settings_update_own" on public.user_settings
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- 4. Özel medya deposu (kullanıcı ses kayıtları ve yüklenen fotoğraflar)
insert into storage.buckets (id, name, public)
values ('kelimat-media', 'kelimat-media', false)
on conflict (id) do nothing;

drop policy if exists "kelimat_media_select_own" on storage.objects;
create policy "kelimat_media_select_own" on storage.objects
  for select using (
    bucket_id = 'kelimat-media'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "kelimat_media_insert_own" on storage.objects;
create policy "kelimat_media_insert_own" on storage.objects
  for insert with check (
    bucket_id = 'kelimat-media'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "kelimat_media_update_own" on storage.objects;
create policy "kelimat_media_update_own" on storage.objects
  for update using (
    bucket_id = 'kelimat-media'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "kelimat_media_delete_own" on storage.objects;
create policy "kelimat_media_delete_own" on storage.objects
  for delete using (
    bucket_id = 'kelimat-media'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
