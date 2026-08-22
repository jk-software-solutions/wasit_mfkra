import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuthenticatedRequest } from '@/lib/app-auth';
import { getDb } from '@/lib/db';

const schema = z.object({
  email: z.string().trim().email(),
  role: z.enum(['admin', 'support']),
  permissions: z.record(z.string(), z.boolean()).default({}),
});

export const runtime = 'nodejs';

export async function POST(request: Request) {
  const { user, response } = await requireAuthenticatedRequest();
  if (response || !user) return response;
  if (user.role !== 'admin') return NextResponse.json({ error: 'غير مصرح.' }, { status: 403 });

  const payload = schema.safeParse(await request.json().catch(() => null));
  if (!payload.success) return NextResponse.json({ error: 'بيانات المشرف غير صحيحة.' }, { status: 400 });

  const result = await getDb().query(
    `
      update app_users
      set role = $2, is_active = true, admin_permissions = $3
      where lower(email) = lower($1)
      returning id, email, name, phone, role, is_active, referral_code, admin_permissions, created_at, email_confirmed_at
    `,
    [payload.data.email, payload.data.role, JSON.stringify(payload.data.permissions)],
  );

  if (!result.rows[0]) {
    return NextResponse.json({ error: 'لم يتم العثور على حساب بهذا البريد. أنشئ الحساب أولاً ثم رقّه من هنا.' }, { status: 404 });
  }

  await getDb().query(
    `insert into admin_audit_logs (admin_user_id, action, target_user_id, details) values ($1, 'admin_added', $2, $3)`,
    [user.id, result.rows[0].id, payload.data],
  );

  return NextResponse.json({ user: result.rows[0] });
}
