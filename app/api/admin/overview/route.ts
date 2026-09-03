import { NextResponse } from 'next/server';
import { requireAuthenticatedRequest } from '@/lib/app-auth';
import { getDb } from '@/lib/db';

export const runtime = 'nodejs';

const periodIntervals: Record<string, string> = {
  today: '1 day',
  '7d': '7 days',
  '30d': '30 days',
};

function percentChange(current: number, previous: number) {
  if (!previous && !current) return 0;
  if (!previous) return 100;
  return Math.round(((current - previous) / previous) * 100);
}

export async function GET(request: Request) {
  const { user, response } = await requireAuthenticatedRequest();
  if (response || !user) return response;
  if (user.role !== 'admin' && user.role !== 'support') return NextResponse.json({ error: 'غير مصرح.' }, { status: 403 });

  const period = new URL(request.url).searchParams.get('period') ?? '7d';
  const interval = periodIntervals[period] ?? periodIntervals['7d'];
  const db = getDb();

  const [
    stats,
    previousStats,
    daily,
    users,
    records,
    trash,
    shares,
    aiUsage,
    errors,
    auditLogs,
    propertyTypes,
    cities,
    funnel,
    retention,
    featureUsage,
    backupRuns,
    satisfaction,
    suggestions,
  ] = await Promise.all([
    db.query(
      `
        with bounds as (select now() - $1::interval as start_at, date_trunc('day', now()) as today_start),
        records as (
          select w.user_id, record.value as record
          from workspace_snapshots w
          cross join lateral jsonb_array_elements(coalesce(w.state->'records', '[]'::jsonb)) as record(value)
        )
        select
          (select count(distinct actor_user_id)::int from app_event_logs, bounds where actor_user_id is not null and created_at >= bounds.today_start) as active_today,
          (select count(distinct actor_user_id)::int from app_event_logs where actor_user_id is not null and created_at >= now() - interval '7 days') as active_7d,
          (select count(distinct actor_user_id)::int from app_event_logs where actor_user_id is not null and created_at >= now() - interval '30 days') as active_30d,
          (select count(*)::int from app_users, bounds where created_at >= bounds.start_at) as new_users,
          (select count(*)::int from records, bounds where record->>'kind' = 'offer' and nullif(record->>'createdAt', '')::timestamptz >= bounds.start_at) as properties_added,
          (select count(*)::int from records, bounds where record->>'kind' = 'request' and nullif(record->>'createdAt', '')::timestamptz >= bounds.start_at) as requests_added,
          (select count(distinct recent.actor_user_id)::int
            from app_event_logs recent, bounds
            where recent.actor_user_id is not null
              and recent.created_at >= bounds.start_at
              and exists (
                select 1 from app_event_logs old
                where old.actor_user_id = recent.actor_user_id and old.created_at < bounds.start_at
              )
          ) as returning_users,
          (select count(*)::int from share_snapshots, bounds where created_at >= bounds.start_at) as shares_created,
          (select count(*)::int from app_event_logs, bounds where event_type like 'ai_%' and created_at >= bounds.start_at) as ai_operations,
          (select count(*)::int from app_event_logs, bounds where event_type like '%failed%' and created_at >= bounds.start_at) as system_errors,
          (select count(*)::int from app_users) as total_users,
          (select count(*)::int from app_users where is_active) as enabled_users,
          (select count(*)::int from records) as total_records,
          (select count(*)::int from records where coalesce(record->>'deletedAt', '') = '') as active_records,
          (select count(*)::int from records where coalesce(record->>'deletedAt', '') <> '') as deleted_records,
          (select count(*)::int from share_snapshots where revoked_at is null and (expires_at is null or expires_at > now())) as active_shares
      `,
      [interval],
    ),
    db.query(
      `
        with bounds as (
          select now() - ($1::interval * 2) as start_at,
                 now() - $1::interval as end_at,
                 date_trunc('day', now()) - interval '1 day' as yesterday_start
        ),
        records as (
          select w.user_id, record.value as record
          from workspace_snapshots w
          cross join lateral jsonb_array_elements(coalesce(w.state->'records', '[]'::jsonb)) as record(value)
        )
        select
          (select count(distinct actor_user_id)::int from app_event_logs, bounds where actor_user_id is not null and created_at >= bounds.yesterday_start and created_at < bounds.yesterday_start + interval '1 day') as active_today,
          (select count(distinct actor_user_id)::int from app_event_logs where actor_user_id is not null and created_at >= now() - interval '14 days' and created_at < now() - interval '7 days') as active_7d,
          (select count(distinct actor_user_id)::int from app_event_logs where actor_user_id is not null and created_at >= now() - interval '60 days' and created_at < now() - interval '30 days') as active_30d,
          (select count(*)::int from app_users, bounds where created_at >= bounds.start_at and created_at < bounds.end_at) as new_users,
          (select count(*)::int from records, bounds where record->>'kind' = 'offer' and nullif(record->>'createdAt', '')::timestamptz >= bounds.start_at and nullif(record->>'createdAt', '')::timestamptz < bounds.end_at) as properties_added,
          (select count(*)::int from records, bounds where record->>'kind' = 'request' and nullif(record->>'createdAt', '')::timestamptz >= bounds.start_at and nullif(record->>'createdAt', '')::timestamptz < bounds.end_at) as requests_added,
          (select count(distinct recent.actor_user_id)::int
            from app_event_logs recent, bounds
            where recent.actor_user_id is not null
              and recent.created_at >= bounds.start_at and recent.created_at < bounds.end_at
              and exists (
                select 1 from app_event_logs old
                where old.actor_user_id = recent.actor_user_id and old.created_at < bounds.start_at
              )
          ) as returning_users,
          (select count(*)::int from share_snapshots, bounds where created_at >= bounds.start_at and created_at < bounds.end_at) as shares_created,
          (select count(*)::int from app_event_logs, bounds where event_type like 'ai_%' and created_at >= bounds.start_at and created_at < bounds.end_at) as ai_operations,
          (select count(*)::int from app_event_logs, bounds where event_type like '%failed%' and created_at >= bounds.start_at and created_at < bounds.end_at) as system_errors
      `,
      [interval],
    ),
    db.query(
      `
        with days as (
          select generate_series(date_trunc('day', now()) - interval '29 days', date_trunc('day', now()), interval '1 day') as day
        ),
        records as (
          select record.value as record
          from workspace_snapshots
          cross join lateral jsonb_array_elements(coalesce(state->'records', '[]'::jsonb)) as record(value)
        )
        select
          to_char(days.day, 'YYYY-MM-DD') as date,
          (select count(distinct actor_user_id)::int from app_event_logs where actor_user_id is not null and created_at >= days.day and created_at < days.day + interval '1 day') as active_users,
          (select count(*)::int from app_users where created_at >= days.day and created_at < days.day + interval '1 day') as new_users,
          (select count(*)::int from records where record->>'kind' = 'offer' and nullif(record->>'createdAt', '')::timestamptz >= days.day and nullif(record->>'createdAt', '')::timestamptz < days.day + interval '1 day') as properties,
          (select count(*)::int from records where record->>'kind' = 'request' and nullif(record->>'createdAt', '')::timestamptz >= days.day and nullif(record->>'createdAt', '')::timestamptz < days.day + interval '1 day') as requests,
          (select count(*)::int from share_snapshots where created_at >= days.day and created_at < days.day + interval '1 day') as shares,
          (select count(*)::int from app_event_logs where event_type like 'ai_%' and created_at >= days.day and created_at < days.day + interval '1 day') as ai,
          (select count(*)::int from app_event_logs where event_type like '%failed%' and created_at >= days.day and created_at < days.day + interval '1 day') as errors
        from days
        order by days.day
      `,
    ),
    db.query(
      `
        with record_counts as (
          select
            w.user_id,
            count(*)::int as record_count,
            count(*) filter (where record.value->>'kind' = 'offer')::int as offer_count,
            count(*) filter (where record.value->>'kind' = 'request')::int as request_count
          from workspace_snapshots w
          cross join lateral jsonb_array_elements(coalesce(w.state->'records', '[]'::jsonb)) as record(value)
          group by w.user_id
        ),
        last_activity as (
          select actor_user_id as user_id, max(created_at) as last_activity_at
          from app_event_logs
          group by actor_user_id
        )
        select u.id, u.email, u.name, u.phone, u.role, u.is_active, u.referral_code, u.referred_by, u.badge_label, u.admin_permissions, u.created_at, u.email_confirmed_at,
          last_activity.last_activity_at,
          coalesce(record_counts.record_count, 0)::int as record_count,
          coalesce(record_counts.offer_count, 0)::int as offer_count,
          coalesce(record_counts.request_count, 0)::int as request_count,
          (select count(*)::int from app_users referred where referred.referred_by = u.id) as referral_count
        from app_users u
        left join record_counts on record_counts.user_id = u.id
        left join last_activity on last_activity.user_id = u.id
        order by u.created_at desc
        limit 250
      `,
    ),
    db.query(
      `
        select u.name as owner_name, u.email as owner_email, w.user_id,
          record.value->>'id' as id,
          record.value->>'kind' as kind,
          record.value->>'title' as title,
          record.value->>'city' as city,
          record.value->>'district' as district,
          record.value->>'propertyType' as property_type,
          record.value->>'status' as status,
          nullif(record.value->>'createdAt', '')::timestamptz as created_at,
          nullif(record.value->>'deletedAt', '')::timestamptz as deleted_at
        from workspace_snapshots w
        join app_users u on u.id = w.user_id
        cross join lateral jsonb_array_elements(coalesce(w.state->'records', '[]'::jsonb)) as record(value)
        order by created_at desc nulls last
        limit 300
      `,
    ),
    db.query(
      `
        select u.name as owner_name, u.email as owner_email,
          record.value->>'id' as id,
          record.value->>'title' as title,
          record.value->>'kind' as kind,
          nullif(record.value->>'deletedAt', '')::timestamptz as deleted_at,
          greatest(0, 30 - floor(extract(epoch from (now() - nullif(record.value->>'deletedAt', '')::timestamptz)) / 86400))::int as days_remaining
        from workspace_snapshots w
        join app_users u on u.id = w.user_id
        cross join lateral jsonb_array_elements(coalesce(w.state->'records', '[]'::jsonb)) as record(value)
        where coalesce(record.value->>'deletedAt', '') <> ''
        order by deleted_at desc nulls last
        limit 200
      `,
    ),
    db.query(
      `
        select s.id, s.user_id as owner_user_id, s.record_id, s.title, s.expires_at, s.revoked_at, s.created_at,
          u.name as owner_name, u.email as owner_email,
          coalesce(v.views, 0)::int as views
        from share_snapshots s
        join app_users u on u.id = s.user_id
        left join (
          select entity_id, count(*)::int as views
          from app_event_logs
          where event_type = 'share_view'
          group by entity_id
        ) v on v.entity_id = s.id::text
        order by s.created_at desc
        limit 250
      `,
    ),
    db.query(
      `
        select event_type as label, count(*)::int as count, count(distinct actor_user_id)::int as users
        from app_event_logs
        where event_type like 'ai_%'
        group by event_type
        order by count desc
      `,
    ),
    db.query(
      `
        select id, event_type, entity_type, entity_id, metadata, created_at
        from app_event_logs
        where event_type like '%failed%'
        order by created_at desc
        limit 100
      `,
    ),
    db.query(
      `
        select l.id, l.action, l.details, l.created_at, l.admin_user_id, l.target_user_id, a.name as admin_name, t.name as target_name
        from admin_audit_logs l
        left join app_users a on a.id = l.admin_user_id
        left join app_users t on t.id = l.target_user_id
        order by l.created_at desc
        limit 150
      `,
    ),
    db.query(
      `
        with records as (
          select record.value as record
          from workspace_snapshots
          cross join lateral jsonb_array_elements(coalesce(state->'records', '[]'::jsonb)) as record(value)
          where coalesce(record.value->>'deletedAt', '') = ''
        )
        select coalesce(nullif(record->>'propertyType', ''), 'غير محدد') as label, count(*)::int as count
        from records
        group by 1
        order by count desc, label asc
        limit 12
      `,
    ),
    db.query(
      `
        with records as (
          select record.value as record
          from workspace_snapshots
          cross join lateral jsonb_array_elements(coalesce(state->'records', '[]'::jsonb)) as record(value)
          where coalesce(record.value->>'deletedAt', '') = ''
        )
        select case
          when regexp_replace(lower(coalesce(record->>'city', '')), '[ًٌٍَُِْـ[:space:]]', '', 'g') in (
            'الرياض', 'االرياض', 'منطقةالرياض', 'riyadh', 'riyadhcity', 'riyadhmunicipality', 'riyadhregion', 'riyadhprovince', 'الدرعية', 'الدرعيه', 'diriyah', 'addiriyah', 'بلديةالمعذر', 'المعذر', 'بلديةالشمال', 'الشمال'
          ) then 'الرياض'
          else coalesce(nullif(record->>'city', ''), 'غير محدد')
        end as label, count(*)::int as count
        from records
        group by 1
        order by count desc, label asc
        limit 12
      `,
    ),
    db.query(
      `
        select
          (select count(*)::int from app_users) as registered,
          (select count(distinct actor_user_id)::int from app_event_logs where event_type = 'property_created') as first_property,
          (select count(distinct actor_user_id)::int from app_event_logs where event_type = 'request_created') as first_request,
          (select count(distinct actor_user_id)::int from app_event_logs where event_type like 'ai_%success') as used_ai,
          (select count(distinct actor_user_id)::int from app_event_logs where event_type = 'share_created') as created_share
      `,
    ),
    db.query(
      `
        select
          (select count(*)::int from app_users where created_at >= now() - interval '7 days') as registered_7d,
          (select count(distinct u.id)::int from app_users u join app_event_logs e on e.actor_user_id = u.id where u.created_at < now() - interval '7 days' and e.created_at >= u.created_at + interval '7 days') as returned_after_7d,
          (select count(*)::int from app_users where created_at >= now() - interval '30 days') as registered_30d,
          (select count(distinct u.id)::int from app_users u join app_event_logs e on e.actor_user_id = u.id where u.created_at < now() - interval '30 days' and e.created_at >= u.created_at + interval '30 days') as returned_after_30d
      `,
    ),
    db.query(
      `
        select label, count(distinct actor_user_id)::int as users, count(*)::int as uses
        from (
          select actor_user_id,
            case
              when event_type in ('property_created', 'record_updated', 'record_deleted', 'record_restored') then 'العقارات'
              when event_type = 'request_created' then 'الطلبات'
              when event_type like 'ai_%' then 'AI'
              when event_type like 'share_%' then 'المشاركة'
              when event_type = 'user_login' then 'تسجيل الدخول'
              else 'أخرى'
            end as label
          from app_event_logs
        ) grouped
        group by label
        order by uses desc
      `,
    ),
    db.query(
      `
        select id, provider, storage_region, status, started_at, finished_at, artifact_path, size_bytes, details
        from admin_backup_runs
        order by started_at desc
        limit 20
      `,
    ),
    db.query(
      `
        select count(*)::int as responses, round(avg(rating)::numeric, 2)::float as average
        from trial_feedback
        where kind = 'satisfaction' and rating is not null
      `,
    ),
    db.query(
      `
        select id, coalesce(nullif(message, ''), 'اقتراح بدون نص') as title, status, created_at
        from trial_feedback
        where kind = 'suggestion'
        order by created_at desc
        limit 50
      `,
    ),
  ]);

  const currentStats = stats.rows[0] ?? {};
  const previous = previousStats.rows[0] ?? {};
  const trendKeys = ['active_today', 'active_7d', 'new_users', 'properties_added', 'requests_added', 'returning_users', 'shares_created', 'ai_operations', 'system_errors'];
  const trends = Object.fromEntries(trendKeys.map((key) => [key, percentChange(Number(currentStats[key] ?? 0), Number(previous[key] ?? 0))]));

  return NextResponse.json({
    period,
    generatedAt: new Date().toISOString(),
    stats: currentStats,
    trends,
    daily: daily.rows,
    users: users.rows,
    records: records.rows,
    trash: trash.rows,
    shares: shares.rows,
    aiUsage: aiUsage.rows,
    errors: errors.rows,
    logs: auditLogs.rows,
    propertyTypes: propertyTypes.rows,
    cities: cities.rows,
    funnel: funnel.rows[0],
    retention: retention.rows[0],
    featureUsage: featureUsage.rows,
    backup: (() => {
      const lastRun = backupRuns.rows[0];
      if (lastRun?.status === 'success') return { status: 'success', label: 'آخر نسخة احتياطية ناجحة', message: `تم تسجيل آخر نسخة في ${new Intl.DateTimeFormat('ar-SA', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(lastRun.finished_at ?? lastRun.started_at))}.`, runs: backupRuns.rows };
      if (lastRun?.status === 'failed') return { status: 'failed', label: 'آخر نسخة احتياطية فاشلة', message: 'آخر محاولة نسخ احتياطي فشلت. راجع تفاصيل السجل وشغّل مهمة النسخ مرة أخرى.', runs: backupRuns.rows };
      return {
        status: 'needs_configuration',
        label: 'لم تُسجل نسخة احتياطية بعد',
        message: 'جدول النسخ الاحتياطية موجود، لكن لم تُسجل عملية ناجحة بعد. شغّل npm run backup على السيرفر ثم حدّث اللوحة.',
        runs: backupRuns.rows,
      };
    })(),
    satisfaction: satisfaction.rows[0] ?? { responses: 0, average: null },
    suggestions: suggestions.rows,
  });
}
