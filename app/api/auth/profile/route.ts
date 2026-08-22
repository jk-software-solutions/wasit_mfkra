import { NextResponse } from "next/server";
import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { clearSession, requireAuthenticatedRequest } from "@/lib/app-auth";
import { getDb } from "@/lib/db";

export const runtime = "nodejs";

const schema = z.object({
  name: z.string().trim().min(1).max(120),
  phone: z.string().trim().max(30).optional().or(z.literal("")),
  falLicense: z.string().trim().max(80).optional().or(z.literal("")),
  timezone: z.string().trim().min(1).max(80).default("Asia/Riyadh"),
});

function imageRoot() {
  return process.env.PROPERTY_IMAGE_DIR || join(process.cwd(), ".data", "property-images");
}

export async function PUT(request: Request) {
  const { user, response } = await requireAuthenticatedRequest();
  if (response || !user) {
    return response;
  }

  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "بيانات الملف الشخصي غير صحيحة." }, { status: 400 });
  }

  const result = await getDb().query(
    `
      update app_users
      set name = $2, phone = $3, fal_license = $4, timezone = $5
      where id = $1
      returning id, email, username, phone, name, role, timezone, fal_license, email_confirmed_at
    `,
    [user.id, parsed.data.name, parsed.data.phone || "", parsed.data.falLicense || "", parsed.data.timezone],
  );

  const row = result.rows[0];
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
    },
    message: "تم حفظ بيانات الملف الشخصي.",
  });
}

export async function DELETE() {
  const { user, response } = await requireAuthenticatedRequest();
  if (response || !user) {
    return response;
  }

  const files = await readdir(imageRoot()).catch(() => []);
  await Promise.allSettled(
    files
      .filter((file) => file.startsWith(`${user.id}_`))
      .map((file) => rm(join(imageRoot(), file), { force: true })),
  );

  await getDb().query("delete from app_users where id = $1", [user.id]);
  await clearSession();

  return NextResponse.json({ ok: true });
}
