-- =====================================================================
-- Spanish versions of registration-form questions (optional per question).
-- Employees who use TeamBox in Spanish see these; blank = English shown.
-- Choice answers are always saved as the English option, so answers stay
-- comparable whatever language someone used.
--
-- How to apply: SQL Editor -> New query -> paste this whole file -> Run.
-- =====================================================================

alter table public.form_questions
  add column label_es   text check (char_length(label_es) <= 200),
  add column help_es    text check (char_length(help_es) <= 500),
  add column options_es text[] not null default '{}';
