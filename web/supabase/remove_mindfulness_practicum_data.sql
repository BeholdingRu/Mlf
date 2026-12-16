-- Удаляет все личные данные практикума осознанности,
-- включая заметки, созданные из подвкладки С.Ш.
-- Таблицы задач и отметок С.Ш. (tasks/task_completions) не затрагиваются.
begin;

delete from public.mindfulness_notes;
delete from public.mindfulness_categories;

commit;
