-- The record of work and the pictures in notes and questions are part of the
-- cloud copy. Remarks about a lesson stay on the device, and so does a picture
-- in a text that names a student. Run it once in the SQL editor, after the
-- files before it.
alter table public.workspace_items drop constraint workspace_items_kind_check;
alter table public.workspace_items add constraint workspace_items_kind_check
  check (kind in ('programmes', 'classes', 'units', 'notes', 'references', 'papers', 'formats', 'bank', 'lessons', 'plans', 'taught', 'pictures', 'settings'));
