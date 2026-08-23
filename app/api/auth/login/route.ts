import { NextResponse } from "next/server";
import { z } from "zod";
import { createSession, requireEmailConfirmation } from "@/lib/app-auth";
import { getDb } from "@/lib/db";
import { logAppEvent } from "@/lib/events";
import { verifyPassword } from "@/lib/passwords";

export const runtime = "nodejs";

const schema = z.object({
  identifier: z.string().trim().min(1),
  password: z.string().min(1),
});

function normalizePhone(value: string) {
  return value.replace(/[^\d]/g, "").replace(/^0/, "966");
}

export async function POST(request: Request) {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "أدخل البريد وكلمة المرور." }, { status: 400 });
  }

  const identifier = parsed.data.identifier.trim();
  const phone = normalizePhone(identifier);
  const result = await getDb().query(
    `
      select id, email, username, phone, name, role, timezone, fal_license, password_hash, email_confirmed_at, is_active, referral_code, badge_label, admin_permissions
      from app_users
      where lower(email) = lower($1)
        or lower(username) = lower($1)
        or phone = $2
      limit 1
    `,
    [identifier, phone],
  );
  const row = result.rows[0];
  if (!row || !(await verifyPassword(parsed.data.password, String(row.password_hash)))) {
    return NextResponse.json({ error: "تعذر تسجيل الدخول. تأكد من البريد وكلمة المرور." }, { status: 401 });
  }
  if (!row.is_active) return NextResponse.json({ error: 'الحساب معطل. راجع إدارة المنصة.' }, { status: 403 });

  if (requireEmailConfirmation() && !row.email_confirmed_at) {
    return NextResponse.json({ error: "أكد بريدك الإلكتروني أولاً ثم سجّل الدخول." }, { status: 403 });
  }

  await createSession(String(row.id));
  await logAppEvent({ userId: String(row.id), type: "user_login", entityType: "user", entityId: String(row.id) });
  return NextResponse.json({
    user: {
      id: String(row.id),
      email: String(row.email),
      username: String(row.username || row.phone || row.email),
      phone: String(row.phone || ""),
      name: String(row.name || "وسيط عقاري"),
      role: row.role === "admin" || row.role === "support" ? row.role : "broker",
      timezone: String(row.timezone || "Asia/Riyadh"),
      falLicense: String(row.fal_license || ""),
      emailConfirmed: Boolean(row.email_confirmed_at),
      referralCode: String(row.referral_code || ''),
      badgeLabel: String(row.badge_label || ''),
      adminPermissions: typeof row.admin_permissions === "object" && row.admin_permissions ? row.admin_permissions : {},
    },
    message: "تم تسجيل الدخول بنجاح.",
  });
}
