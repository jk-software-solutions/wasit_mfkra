import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuthenticatedRequest } from '@/lib/app-auth';
import { getDb } from '@/lib/db';
import { logAppEvent } from '@/lib/events';

const schema = z.object({
  title: z.string().trim().min(2).max(120),
  body: z.string().trim().min(2).max(600),
  level: z.enum(['info', 'success', 'warning']).default('info'),
});

export const runtime = 'nodejs';

export async function POST(request: Request) {
  const { user, response } = await requireAuthenticatedRequest();
  if (response || !user) return response;
  if (user.role !== 'admin' && !(user.role === 'support' && user.adminPermissions?.notifications !== false)) return NextResponse.json({ error: 'غير مصرح بإرسال الإشعارات لهذا الدور.' }, { status: 403 });

  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'بيانات الإشعار غير صحيحة.' }, { status: 400 });

  const notification = {
    id: `admin-${Date.now().toString(36)}`,
    title: parsed.data.title,
    body: parsed.data.body,
    level: parsed.data.level,
    createdAt: new Date().toISOString(),
    read: false,
  };

  const result = await getDb().query(
    `
      update workspace_snapshots
      set state = jsonb_set(
        state,
        '{notifications}',
        to_jsonb($1::jsonb || coalesce(state->'notifications', '[]'::jsonb)),
        true
      )
      where user_id in (select id from app_users where is_active = true and role = 'broker')
      returning user_id
    `,
    [JSON.stringify([notification])],
  );

  await logAppEvent({ userId: user.id, type: 'admin_broadcast_sent', entityType: 'notification', metadata: { recipients: result.rowCount ?? 0 } });
  await getDb().query(
    `insert into admin_audit_logs (admin_user_id, action, details) values ($1, 'broadcast_sent', $2)`,
    [user.id, { ...parsed.data, recipients: result.rowCount ?? 0 }],
  );

  return NextResponse.json({ sent: result.rowCount ?? 0 });
}
