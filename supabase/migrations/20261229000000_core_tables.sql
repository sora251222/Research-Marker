-- 論文・マーカー・メモを保存する、最初の6つの表と、ファイルの保管庫を作る。
-- 設計の説明は docs/spec.md 第6章。実行は1回だけ（2回目は「すでにある」と断られ、何も変わらない）。
--
-- 守っていること
--   ・本人だけが読み書きできる（RLS）。未ログインの人には何も許可しない
--   ・アプリからは行を消せない（delete を許可しない）。削除は deleted_at に日時を入れるだけ
--   ・原本のファイルと、マーカーした原文は書き換えられない（update を許可しない）
--   ・他人の論文に、自分のページやマーカーをつなげられない（論文IDと持ち主IDの組で確認する）

begin;

-- ========== 表 ==========

-- 利用者の表示名と設定（色の意味、参考文献の書式、画面の好みなど）
create table public.profiles (
  id uuid primary key default auth.uid() references auth.users (id),
  display_name text,
  settings jsonb not null default '{}' check (jsonb_typeof(settings) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 論文そのものの事実（書誌情報）。分からない項目は空（null）のままにする
create table public.papers (
  id uuid primary key,
  owner_id uuid not null default auth.uid() references auth.users (id),
  source_kind text not null check (source_kind in ('pdf', 'images')),
  display_name text not null, -- タイトルが未入力のときに表示する、元のファイル名
  language text check (language in ('ja', 'en')),
  title text,
  title_en text,
  authors jsonb not null default '[]' check (jsonb_typeof(authors) = 'array'),
  authors_en jsonb not null default '[]' check (jsonb_typeof(authors_en) = 'array'),
  journal text,
  journal_abbr text,
  journal_abbr_nlm text,
  year text,
  volume text,
  issue text,
  page_start text,
  page_end text,
  article_number text,
  doi text,
  pmid text,
  field_sources jsonb not null default '{}' check (jsonb_typeof(field_sources) = 'object'), -- 項目ごとの取得元と日時
  bibliography_lookup jsonb, -- 自動取得を試した結果
  bibliography_confirmed_at timestamptz, -- 利用者が書誌情報を確認した日時（空なら未確認）
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (id, owner_id)
);

-- 同じ人が、同じ DOI・PMID の論文を二重に登録できないようにする（削除済みは除く）
create unique index papers_doi_key on public.papers (owner_id, lower(doi)) where deleted_at is null;
create unique index papers_pmid_key on public.papers (owner_id, pmid) where deleted_at is null;

-- 元ファイル（PDF・画像）の情報。中身は保管庫の storage_path に置く
create table public.source_files (
  id uuid primary key,
  owner_id uuid not null default auth.uid(),
  paper_id uuid not null,
  mime_type text not null check (mime_type in ('application/pdf', 'image/jpeg', 'image/png')),
  original_name text not null,
  size_bytes bigint not null check (
    size_bytes > 0
    and size_bytes <= case when mime_type = 'application/pdf' then 30 else 20 end * 1024 * 1024
  ),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'), -- 中身が同じかを見分ける値
  width integer,
  height integer,
  order_index integer not null default 0 check (order_index >= 0),
  storage_path text not null generated always as (owner_id::text || '/' || id::text) stored,
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  foreign key (paper_id, owner_id) references public.papers (id, owner_id),
  unique (id, paper_id)
);

create unique index source_files_sha256_key on public.source_files (owner_id, sha256) where deleted_at is null;
create index source_files_paper_id_idx on public.source_files (paper_id);

-- ページ（表示・マーカー・OCRの単位）
create table public.pages (
  id uuid primary key,
  owner_id uuid not null default auth.uid(),
  paper_id uuid not null,
  source_file_id uuid not null,
  source_index integer not null default 1 check (source_index >= 1), -- 元ファイルの何ページ目か
  order_index integer not null check (order_index >= 0), -- 論文の中での順番（0から）
  text_status text not null check (text_status in ('has-text', 'no-text', 'image')),
  width double precision not null check (width > 0),
  height double precision not null check (height > 0),
  page_label text, -- 雑誌に印刷されたページ番号（確実に分かる場合だけ）
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  foreign key (paper_id, owner_id) references public.papers (id, owner_id),
  foreign key (source_file_id, paper_id) references public.source_files (id, paper_id),
  unique (id, paper_id)
);

create index pages_paper_id_idx on public.pages (paper_id, order_index);
create index pages_source_file_id_idx on public.pages (source_file_id);

-- マーカーとメモ。quote_text（原文）と memo（自分の考え）を分けて持つ
create table public.highlights (
  id uuid primary key,
  owner_id uuid not null default auth.uid(),
  paper_id uuid not null,
  page_id uuid not null,
  kind text not null default 'text' check (kind in ('text', 'region')), -- 文章／図表の範囲
  color text not null check (color <> ''),
  quads jsonb not null check (jsonb_typeof(quads) = 'array' and jsonb_array_length(quads) > 0), -- 位置（0〜1の座標）
  text_source text check (text_source in ('pdf-text', 'ocr')),
  quote_text text,
  quote_normalized text, -- 検索用に表記をそろえた文字
  prefix text,
  suffix text,
  memo text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  foreign key (paper_id, owner_id) references public.papers (id, owner_id),
  foreign key (page_id, paper_id) references public.pages (id, paper_id),
  -- 文章のマーカーには、必ず原文と、文字の出どころを残す
  check (kind = 'region' or (coalesce(quote_text, '') <> '' and text_source is not null))
);

create index highlights_paper_id_idx on public.highlights (paper_id);
create index highlights_page_id_idx on public.highlights (page_id);

-- 論文の「自分の使い方」（読書状態・論文全体のメモ・前回の位置）。論文1件につき1行
create table public.paper_states (
  paper_id uuid primary key,
  owner_id uuid not null default auth.uid(),
  read_status text not null default 'unread' check (read_status in ('unread', 'reading', 'done')),
  is_favorite boolean not null default false,
  note text not null default '',
  last_page_id uuid,
  last_scroll double precision check (last_scroll between 0 and 1), -- ページ内の位置（上0・下1）
  last_zoom double precision check (last_zoom > 0),
  last_opened_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(), -- 読書状態・お気に入り・メモを変えた日時
  foreign key (paper_id, owner_id) references public.papers (id, owner_id),
  foreign key (last_page_id, paper_id) references public.pages (id, paper_id)
);

create index paper_states_owner_id_idx on public.paper_states (owner_id);

-- ========== 自動で行う処理 ==========

-- 更新した日時を、端末の時計ではなくデータベースの時計で記録する（同時編集の検出に使う）
create function public.set_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := clock_timestamp();
  return new;
end;
$$;

create trigger profiles_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();
create trigger papers_updated_at before update on public.papers
  for each row execute function public.set_updated_at();
create trigger highlights_updated_at before update on public.highlights
  for each row execute function public.set_updated_at();
-- ページをめくっただけでは変えない（メモの編集とぶつからないようにするため）
create trigger paper_states_updated_at before update of read_status, is_favorite, note on public.paper_states
  for each row execute function public.set_updated_at();

-- 論文を削除済みにする・元に戻すときに、元ファイルの印もそろえる
-- （削除した論文と同じファイルを、もう一度登録できるようにするため）
create function public.sync_source_files_deleted_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  update public.source_files
    set deleted_at = new.deleted_at
    where paper_id = new.id and deleted_at is not distinct from old.deleted_at;
  return null;
end;
$$;

create trigger papers_sync_deleted_at after update of deleted_at on public.papers
  for each row when (old.deleted_at is distinct from new.deleted_at)
  execute function public.sync_source_files_deleted_at();

revoke execute on function public.set_updated_at(), public.sync_source_files_deleted_at()
  from public, anon, authenticated;

-- ========== 誰に何を許可するか ==========

alter table public.profiles enable row level security;
alter table public.papers enable row level security;
alter table public.source_files enable row level security;
alter table public.pages enable row level security;
alter table public.highlights enable row level security;
alter table public.paper_states enable row level security;

-- いったん全部取り消し、必要なものだけを許可する（delete は誰にも許可しない）
revoke all on public.profiles, public.papers, public.source_files, public.pages,
  public.highlights, public.paper_states from public, anon, authenticated;

grant select, insert on public.profiles, public.papers, public.source_files, public.pages,
  public.highlights, public.paper_states to authenticated;

-- 書き換えてよい列だけを許可する（id・持ち主・原文・位置・SHA-256 などは書き換えられない）
grant update (display_name, settings) on public.profiles to authenticated;
grant update (
  display_name, language, title, title_en, authors, authors_en, journal, journal_abbr, journal_abbr_nlm,
  year, volume, issue, page_start, page_end, article_number, doi, pmid,
  field_sources, bibliography_lookup, bibliography_confirmed_at, deleted_at
) on public.papers to authenticated;
grant update (order_index, deleted_at) on public.source_files to authenticated;
grant update (order_index, text_status, page_label, deleted_at) on public.pages to authenticated;
grant update (color, memo, deleted_at) on public.highlights to authenticated;
grant update (
  read_status, is_favorite, note, last_page_id, last_scroll, last_zoom, last_opened_at
) on public.paper_states to authenticated;

-- 本人の行だけを、読む（select）・追加する（insert）・書き換える（update）
create policy "本人だけが読む" on public.profiles for select to authenticated using ((select auth.uid()) = id);
create policy "本人だけが追加する" on public.profiles for insert to authenticated with check ((select auth.uid()) = id);
create policy "本人だけが書き換える" on public.profiles for update to authenticated
  using ((select auth.uid()) = id) with check ((select auth.uid()) = id);

create policy "本人だけが読む" on public.papers for select to authenticated using ((select auth.uid()) = owner_id);
create policy "本人だけが追加する" on public.papers for insert to authenticated with check ((select auth.uid()) = owner_id);
create policy "本人だけが書き換える" on public.papers for update to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);

create policy "本人だけが読む" on public.source_files for select to authenticated using ((select auth.uid()) = owner_id);
create policy "本人だけが追加する" on public.source_files for insert to authenticated with check ((select auth.uid()) = owner_id);
create policy "本人だけが書き換える" on public.source_files for update to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);

create policy "本人だけが読む" on public.pages for select to authenticated using ((select auth.uid()) = owner_id);
create policy "本人だけが追加する" on public.pages for insert to authenticated with check ((select auth.uid()) = owner_id);
create policy "本人だけが書き換える" on public.pages for update to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);

create policy "本人だけが読む" on public.highlights for select to authenticated using ((select auth.uid()) = owner_id);
create policy "本人だけが追加する" on public.highlights for insert to authenticated with check ((select auth.uid()) = owner_id);
create policy "本人だけが書き換える" on public.highlights for update to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);

create policy "本人だけが読む" on public.paper_states for select to authenticated using ((select auth.uid()) = owner_id);
create policy "本人だけが追加する" on public.paper_states for insert to authenticated with check ((select auth.uid()) = owner_id);
create policy "本人だけが書き換える" on public.paper_states for update to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);

-- ========== ファイルの保管庫（非公開） ==========

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('paper-files', 'paper-files', false, 30 * 1024 * 1024, array['application/pdf', 'image/jpeg', 'image/png']);

-- 自分のIDの名前が付いたフォルダにだけ、追加と読み取りを許可する。
-- 上書き（update）と削除（delete）の規則は作らない＝誰にも許可しない
create policy "paper-files：本人だけが読む" on storage.objects for select to authenticated
  using (bucket_id = 'paper-files' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "paper-files：本人だけが追加する" on storage.objects for insert to authenticated
  with check (bucket_id = 'paper-files' and (storage.foldername(name))[1] = (select auth.uid())::text);

commit;
