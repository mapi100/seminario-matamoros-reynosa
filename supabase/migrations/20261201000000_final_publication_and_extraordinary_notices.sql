-- Amplía los avisos de Actividad a la publicación de finales y los extraordinarios.
begin;

select pg_catalog.pg_advisory_xact_lock(72643219);

alter table public.control_activity_notices
    drop constraint control_activity_notices_kind_check,
    add constraint control_activity_notices_kind_check check (kind in (
        'personal_updated', 'final_published', 'final_corrected', 'final_pending',
        'extraordinary_published', 'extraordinary_corrected', 'extraordinary_removed'
    )),
    drop constraint control_activity_notices_check,
    add constraint control_activity_notices_check check (
        (kind = 'personal_updated' and subject_id is null and period_id is null)
        or (kind <> 'personal_updated' and subject_id is not null and period_id is not null)
    );

create or replace function public._record_control_grade_notice(p_enrollment uuid, p_kind text)
returns void
language sql set search_path = ''
as $$
    insert into public.control_activity_notices(kind, student_id, subject_id, period_id, actor_id)
    select p_kind, e.student_id, e.subject_id, e.period_id, p.id
    from public.enrollments e
    join public.profiles p on p.id = auth.uid() and p.active and p.role in ('professor', 'control_escolar')
    where e.id = p_enrollment
$$;

create or replace function public._control_notice_final_corrected()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
    notice_kind text;
begin
    if tg_op = 'INSERT' then
        if new.published then notice_kind := 'final_published'; end if;
    elsif old.published and not new.published then
        notice_kind := 'final_pending';
    elsif new.published and not old.published then
        notice_kind := 'final_published';
    elsif new.published and new.score is distinct from old.score then
        notice_kind := 'final_corrected';
    end if;

    if notice_kind is not null then
        perform public._record_control_grade_notice(new.enrollment_id, notice_kind);
    end if;
    return new;
end;
$$;

create or replace trigger control_notice_final_corrected
after insert or update of score, published on public.enrollment_grades
for each row execute function public._control_notice_final_corrected();

create or replace function public._control_notice_extraordinary_changed()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
    notice_kind text;
begin
    if tg_op = 'INSERT' then
        if new.extra_score is null then return new; end if;
        notice_kind := 'extraordinary_published';
    elsif new.extra_score is not distinct from old.extra_score then
        return new;
    elsif new.extra_score is null then
        notice_kind := 'extraordinary_removed';
    elsif old.extra_score is null then
        notice_kind := 'extraordinary_published';
    else
        notice_kind := 'extraordinary_corrected';
    end if;

    perform public._record_control_grade_notice(new.enrollment_id, notice_kind);
    return new;
end;
$$;

create or replace trigger control_notice_extraordinary_changed
after insert or update of extra_score on public.enrollment_final_details
for each row execute function public._control_notice_extraordinary_changed();

revoke all on function public._record_control_grade_notice(uuid, text),
    public._control_notice_final_corrected(), public._control_notice_extraordinary_changed()
from public, anon, authenticated;

commit;
