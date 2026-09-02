import { readFile, stat } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { NextResponse } from 'next/server';
import { hashToken } from '@/lib/app-auth';
import { getDb } from '@/lib/db';
import type { PublicShareSnapshot } from '@/lib/share-snapshots';

const contentTypes: Record<string, string> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };
function imageRoot() { return process.env.PROPERTY_IMAGE_DIR || join(process.cwd(), '.data', 'property-images'); }

export async function GET(_request: Request, context: { params: Promise<{ token: string }> }) {
  const { token } = await context.params;
  const result = await getDb().query(
    `
      select s.user_id, s.snapshot
      from share_snapshots s
      join workspace_snapshots w on w.user_id = s.user_id
      where s.token_hash = $1
        and s.revoked_at is null
        and (s.expires_at is null or s.expires_at > now())
        and exists (
          select 1
          from jsonb_array_elements(coalesce(w.state->'records', '[]'::jsonb)) as record(value)
          where record.value->>'id' = s.record_id
            and coalesce(record.value->>'deletedAt', '') = ''
            and coalesce(record.value->>'archivedAt', '') = ''
            and coalesce(record.value->>'status', '') not in ('closed', 'sold_or_rented', 'fulfilled', 'archived')
        )
      limit 1
    `,
    [hashToken(token)],
  );
  if (!result.rows[0]) return NextResponse.json({ error: 'الصورة غير متاحة.' }, { status: 404 });
  const snapshot = result.rows[0].snapshot as PublicShareSnapshot;
  const imageId = snapshot.imageId;
  if (!imageId || !/^[a-zA-Z0-9_-]+_[a-f0-9]{32}\.(jpg|jpeg|png|webp)$/i.test(imageId) || !imageId.startsWith(`${result.rows[0].user_id}_`)) return NextResponse.json({ error: 'الصورة غير متاحة.' }, { status: 404 });
  const filePath = join(imageRoot(), imageId);
  const fileStat = await stat(filePath).catch(() => null);
  if (!fileStat?.isFile()) return NextResponse.json({ error: 'الصورة غير موجودة.' }, { status: 404 });
  return new Response(await readFile(filePath), { headers: { 'Content-Type': contentTypes[extname(imageId).toLowerCase()] ?? 'application/octet-stream', 'Cache-Control': 'public, max-age=3600' } });
}
