-- ALT FITNESS: biblioteca RepDB e metadados de prescrição. Migração aditiva.
create table if not exists public.exercise_catalog (
  id text primary key,
  name_pt text not null,
  name_en text not null,
  name_es text,
  description_pt text,
  instructions_pt jsonb not null default '[]'::jsonb,
  body_part text,
  body_part_pt text,
  primary_muscles jsonb not null default '[]'::jsonb,
  primary_muscles_pt jsonb not null default '[]'::jsonb,
  secondary_muscles jsonb not null default '[]'::jsonb,
  secondary_muscles_pt jsonb not null default '[]'::jsonb,
  equipment text,
  equipment_pt text,
  category text,
  difficulty text,
  image_start_url text,
  image_end_url text,
  source text not null default 'RepDB',
  source_license text not null default 'RepDB Free Tier License v1.0',
  attribution text not null default 'Exercise data by RepDB (repdb.co)',
  updated_at timestamptz not null default now()
);
create index if not exists exercise_catalog_name_pt_idx on public.exercise_catalog using gin (to_tsvector('simple', name_pt));
create index if not exists exercise_catalog_body_part_idx on public.exercise_catalog (body_part);
create index if not exists exercise_catalog_equipment_idx on public.exercise_catalog (equipment);
create index if not exists exercise_catalog_category_idx on public.exercise_catalog (category);
alter table public.exercise_catalog enable row level security;
grant select, insert, update, delete on public.exercise_catalog to authenticated;
drop policy if exists "exercise catalog read authenticated" on public.exercise_catalog;
create policy "exercise catalog read authenticated" on public.exercise_catalog for select to authenticated using (true);
drop policy if exists "exercise catalog manage treinos" on public.exercise_catalog;
create policy "exercise catalog manage treinos" on public.exercise_catalog for all to authenticated
  using (private.can_access('treinos')) with check (private.can_access('treinos'));
alter table public.workout_exercises
  add column if not exists catalog_exercise_id text references public.exercise_catalog(id) on delete set null,
  add column if not exists video_url text,
  add column if not exists technique text not null default 'normal',
  add column if not exists technique_group_id uuid,
  add column if not exists student_load text,
  add column if not exists completed_at timestamptz,
  add column if not exists image_url text;
create index if not exists workout_exercises_technique_group_idx on public.workout_exercises (technique_group_id) where technique_group_id is not null;
comment on table public.exercise_catalog is 'Biblioteca RepDB do ALT FITNESS; uso comercial in-app permitido com atribuição conforme licença free tier.';
comment on column public.workout_exercises.technique_group_id is 'Agrupa exercícios conjugados em Bi-Set, Tri-Set ou Super-Set.';
comment on column public.workout_exercises.student_load is 'Carga efetivamente usada pelo aluno, separada da carga prescrita.';
comment on column public.workout_exercises.completed_at is 'Conclusão do exercício pelo aluno, quando suportado pelo app.';
