import { NextResponse } from 'next/server';
import { requireAuthenticatedRequest } from '@/lib/app-auth';
import { getDb } from '@/lib/db';

export const runtime = 'nodejs';

/** Small read endpoint used by the open broker workspace for timely in-app notices. */
export async function GET() {
  const { user, response } = await requireAuthenticatedRequest();
  if (response || !user) return response;

  const result = await getDb().query(
    "select coalesce(state->'notifications', '[]'::jsonb) as notifications from workspace_snapshots where user_id = $1 limit 1",
    [user.id],
  );
  return NextResponse.json({ notifications: result.rows[0]?.notifications ?? [] });
}
