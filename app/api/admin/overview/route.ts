import { NextResponse } from 'next/server';
import { requireAuthenticatedRequest } from '@/lib/app-auth';
import { getDb } from '@/lib/db';

export const runtime = 'nodejs';

export async function GET() {
  const { user, response } = await requireAuthenticatedRequest();
  if (response || !user) return response;
  if (user.role !== 'admin') return NextResponse.json({ error: 'غير مصرح.' }, { status: 403 });
  const db = getDb();
  const [users, totals, logs, recordStats, propertyTypes, cities] = await Promise.all([
    db.query(`select id, email, name, phone, role, is_active, referral_code, created_at, email_confirmed_at from app_users order by created_at desc limit 200`),
    db.query(`select count(*)::int as users, count(*) filter (where is_active)::int as active_users, count(*) filter (where role = 'admin')::int as admins from app_users`),
    db.query(`select l.id, l.action, l.details, l.created_at, a.name as admin_name, t.name as target_name from admin_audit_logs l left join app_users a on a.id = l.admin_user_id left join app_users t on t.id = l.target_user_id order by l.created_at desc limit 100`),
    db.query(`
      with records as (
        select record
        from workspace_snapshots
        cross join lateral jsonb_array_elements(coalesce(state->'records', '[]'::jsonb)) as record
      )
      select
        count(*)::int as total_records,
        count(*) filter (where coalesce(record->>'deletedAt', '') = '')::int as active_records,
        count(*) filter (where coalesce(record->>'deletedAt', '') <> '')::int as deleted_records,
        count(*) filter (where record->>'kind' = 'offer' and coalesce(record->>'deletedAt', '') = '')::int as active_offers,
        count(*) filter (where record->>'kind' = 'request' and coalesce(record->>'deletedAt', '') = '')::int as active_requests
      from records
    `),
    db.query(`
      with records as (
        select record
        from workspace_snapshots
        cross join lateral jsonb_array_elements(coalesce(state->'records', '[]'::jsonb)) as record
        where coalesce(record->>'deletedAt', '') = ''
      )
      select coalesce(nullif(record->>'propertyType', ''), 'غير محدد') as label, count(*)::int as count
      from records
      group by 1
      order by count desc, label asc
      limit 12
    `),
    db.query(`
      with records as (
        select record
        from workspace_snapshots
        cross join lateral jsonb_array_elements(coalesce(state->'records', '[]'::jsonb)) as record
        where coalesce(record->>'deletedAt', '') = ''
      )
      select coalesce(nullif(record->>'city', ''), 'غير محدد') as label, count(*)::int as count
      from records
      group by 1
      order by count desc, label asc
      limit 12
    `),
  ]);
  const workspace = await db.query(`select count(*)::int as workspaces, coalesce(sum(jsonb_array_length(coalesce(state->'records', '[]'::jsonb))), 0)::int as records from workspace_snapshots`);
  return NextResponse.json({
    users: users.rows,
    stats: { ...totals.rows[0], ...workspace.rows[0], ...recordStats.rows[0] },
    propertyTypes: propertyTypes.rows,
    cities: cities.rows,
    logs: logs.rows,
  });
}
