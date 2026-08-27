import { NextResponse } from "next/server";
import { z } from "zod";
import { createToken, hashToken, publicAppUrl, requireAuthenticatedRequest } from "@/lib/app-auth";
import { getDb } from "@/lib/db";
import { logAppEvent } from "@/lib/events";
import { buildPublicShareSnapshot } from "@/lib/share-snapshots";

export const runtime = "nodejs";

const recordSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(["offer", "request"]),
  title: z.string().min(1),
  status: z.string().min(1),
  city: z.string().default(""),
  district: z.string().default(""),
  propertyType: z.string().default(""),
  transaction: z.string().default(""),
  price: z.number().nullable(),
  askingPrice: z.number().nullable().default(null),
  budget: z.number().nullable(),
  area: z.number().nullable(),
  contact: z.string().default(""),
  notes: z.string().default(""),
  lat: z.number().nullable(),
  lng: z.number().nullable(),
  imageId: z.string().nullable().default(null),
});

const shareSchema = z.object({
  record: recordSchema,
  options: z.object({
    includePrice: z.boolean().default(true),
    includeAskingPrice: z.boolean().default(true),
    includeArea: z.boolean().default(true),
    includeContact: z.boolean().default(false),
    includeNotes: z.boolean().default(false),
    includeMap: z.boolean().default(true),
    includeImage: z.boolean().default(false),
    expiresInDays: z.number().int().min(1).max(365).nullable().default(30),
  }),
});

export async function GET(request: Request) {
  const { user, response } = await requireAuthenticatedRequest();
  if (response || !user) {
    return response;
  }

  const result = await getDb().query(
    `
      select s.id, s.record_id, s.title, s.public_token, s.expires_at, s.revoked_at, s.created_at,
        coalesce(v.views, 0)::int as views
      from share_snapshots s
      left join (
        select entity_id, count(*)::int as views
        from app_event_logs
        where event_type = 'share_view'
        group by entity_id
      ) v on v.entity_id = s.id::text
      where s.user_id = $1
      order by s.created_at desc
      limit 50
    `,
    [user.id],
  );

  return NextResponse.json({ shares: result.rows.map((share) => ({ ...share, url: share.public_token ? `${publicAppUrl(request)}/s/${share.public_token}` : null })) });
}

export async function POST(request: Request) {
  const { user, response } = await requireAuthenticatedRequest();
  if (response || !user) {
    return response;
  }

  const parsed = shareSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "بيانات المشاركة غير صحيحة." }, { status: 400 });
  }

  const token = createToken();
  const snapshot = buildPublicShareSnapshot(parsed.data.record, parsed.data.options);
  const expiresAt = parsed.data.options.expiresInDays
    ? new Date(Date.now() + parsed.data.options.expiresInDays * 24 * 60 * 60 * 1000)
    : null;

  const result = await getDb().query(
    `
      insert into share_snapshots (user_id, record_id, token_hash, public_token, title, snapshot, expires_at)
      values ($1, $2, $3, $4, $5, $6, $7)
      returning id, record_id, title, public_token, expires_at, revoked_at, created_at
    `,
    [user.id, parsed.data.record.id, hashToken(token), token, parsed.data.record.title, snapshot, expiresAt],
  );

  await logAppEvent({
    userId: user.id,
    type: "share_created",
    entityType: "share",
    entityId: String(result.rows[0].id),
    metadata: { recordId: parsed.data.record.id, recordKind: parsed.data.record.kind },
  });

  return NextResponse.json({
    share: result.rows[0],
    url: `${publicAppUrl(request)}/s/${token}`,
  });
}

export async function DELETE(request: Request) {
  const { user, response } = await requireAuthenticatedRequest();
  if (response || !user) {
    return response;
  }

  const recordId = new URL(request.url).searchParams.get("recordId")?.trim();
  if (!recordId) {
    return NextResponse.json({ error: "recordId مطلوب لإلغاء روابط السجل." }, { status: 400 });
  }

  const result = await getDb().query(
    `
      update share_snapshots
      set revoked_at = coalesce(revoked_at, now())
      where user_id = $1 and record_id = $2
      returning id
    `,
    [user.id, recordId],
  );

  if ((result.rowCount ?? 0) > 0) {
    await logAppEvent({ userId: user.id, type: "share_revoked", entityType: "record", entityId: recordId, metadata: { revoked: result.rowCount ?? 0 } });
  }

  return NextResponse.json({ revoked: result.rowCount ?? 0 });
}
