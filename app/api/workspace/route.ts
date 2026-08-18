import { NextResponse } from "next/server";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { requireAuthenticatedRequest } from "@/lib/app-auth";
import { getDb } from "@/lib/db";
import { logAppEvent } from "@/lib/events";

export const runtime = "nodejs";

const trashRetentionMs = 30 * 24 * 60 * 60 * 1000;

type WorkspaceCleanup = {
  state: unknown;
  changed: boolean;
  removedRecordIds: string[];
  removedImageIds: string[];
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function imageRoot() {
  return process.env.PROPERTY_IMAGE_DIR || join(process.cwd(), ".data", "property-images");
}

function collectImageIds(record: Record<string, unknown>) {
  const images = Array.isArray(record.images) ? record.images : [];
  return images
    .map((image) => asRecord(image).id)
    .filter((id): id is string => typeof id === "string" && id.length > 0);
}

function recordsById(value: unknown) {
  const state = asRecord(value);
  const records = Array.isArray(state.records) ? state.records : [];
  const map = new Map<string, Record<string, unknown>>();
  for (const item of records) {
    const record = asRecord(item);
    const id = typeof record.id === "string" ? record.id : "";
    if (id) map.set(id, record);
  }
  return map;
}

function recordKind(record: Record<string, unknown>) {
  return record.kind === "request" ? "request" : "offer";
}

function summarizeWorkspaceEvents(previousState: unknown, nextState: unknown) {
  const previous = recordsById(previousState);
  const next = recordsById(nextState);
  const events: { type: string; entityId: string; metadata: Record<string, unknown> }[] = [];

  for (const [id, record] of next) {
    const old = previous.get(id);
    const kind = recordKind(record);
    const deletedAt = typeof record.deletedAt === "string" ? record.deletedAt : "";
    const oldDeletedAt = old && typeof old.deletedAt === "string" ? old.deletedAt : "";

    if (!old) {
      events.push({ type: kind === "request" ? "request_created" : "property_created", entityId: id, metadata: { kind, title: record.title ?? "" } });
    } else if (!oldDeletedAt && deletedAt) {
      events.push({ type: "record_deleted", entityId: id, metadata: { kind, title: record.title ?? "" } });
    } else if (oldDeletedAt && !deletedAt) {
      events.push({ type: "record_restored", entityId: id, metadata: { kind, title: record.title ?? "" } });
    } else if (old.updatedAt !== record.updatedAt) {
      events.push({ type: "record_updated", entityId: id, metadata: { kind, title: record.title ?? "" } });
    }
  }

  return events;
}

function cleanupWorkspaceState(value: unknown, nowMs = Date.now()): WorkspaceCleanup {
  const state = asRecord(value);
  const records = Array.isArray(state.records) ? state.records : [];
  const cutoff = nowMs - trashRetentionMs;
  const removedRecordIds: string[] = [];
  const removedImageIds: string[] = [];
  const keptRecords = records.filter((item) => {
    const record = asRecord(item);
    const deletedAt = typeof record.deletedAt === "string" ? Date.parse(record.deletedAt) : NaN;
    if (!Number.isFinite(deletedAt) || deletedAt > cutoff) return true;
    const recordId = typeof record.id === "string" ? record.id : "";
    if (recordId) removedRecordIds.push(recordId);
    removedImageIds.push(...collectImageIds(record));
    return false;
  });

  return {
    state: removedRecordIds.length ? { ...state, records: keptRecords } : value,
    changed: removedRecordIds.length > 0,
    removedRecordIds,
    removedImageIds,
  };
}

async function finalizeRemovedRecords(userId: string, cleanup: WorkspaceCleanup) {
  if (cleanup.removedRecordIds.length) {
    await getDb().query(
      `
        update share_snapshots
        set revoked_at = coalesce(revoked_at, now())
        where user_id = $1 and record_id = any($2::text[])
      `,
      [userId, cleanup.removedRecordIds],
    );
  }

  await Promise.allSettled(
    cleanup.removedImageIds
      .filter((id) => /^[a-zA-Z0-9_-]+_[a-f0-9]{32}\.(jpg|jpeg|png|webp)$/i.test(id) && id.startsWith(`${userId}_`))
      .map((id) => rm(join(imageRoot(), id), { force: true })),
  );
}

export async function GET() {
  const { user, response } = await requireAuthenticatedRequest();
  if (response || !user) {
    return response;
  }

  const result = await getDb().query("select state, version from workspace_snapshots where user_id = $1 limit 1", [user.id]);
  const row = result.rows[0];
  if (!row?.state) {
    return NextResponse.json({ state: null, version: row?.version ?? 1, user });
  }

  const cleanup = cleanupWorkspaceState(row.state);
  if (cleanup.changed) {
    await finalizeRemovedRecords(user.id, cleanup);
    await getDb().query("update workspace_snapshots set state = $1, updated_at = now() where user_id = $2", [cleanup.state, user.id]);
  }

  return NextResponse.json({ state: cleanup.state, version: row.version ?? 1, user });
}

export async function PUT(request: Request) {
  const { user, response } = await requireAuthenticatedRequest();
  if (response || !user) {
    return response;
  }

  const payload = (await request.json().catch(() => null)) as { state?: unknown; version?: number } | null;
  if (!payload || typeof payload.state !== "object" || payload.state === null) {
    return NextResponse.json({ error: "بيانات الحفظ غير صحيحة." }, { status: 400 });
  }

  const db = getDb();
  const previous = await db.query("select state from workspace_snapshots where user_id = $1 limit 1", [user.id]);
  const cleanup = cleanupWorkspaceState(payload.state);
  if (cleanup.changed) {
    await finalizeRemovedRecords(user.id, cleanup);
  }

  await db.query(
    `
      insert into workspace_snapshots (user_id, state, version)
      values ($1, $2, $3)
      on conflict (user_id)
      do update set state = excluded.state, version = excluded.version, updated_at = now()
    `,
    [user.id, cleanup.state, payload.version ?? 1],
  );

  const events = summarizeWorkspaceEvents(previous.rows[0]?.state, cleanup.state);
  if (cleanup.removedRecordIds.length) {
    events.push(...cleanup.removedRecordIds.map((id) => ({ type: "record_purged", entityId: id, metadata: {} })));
  }
  await Promise.allSettled(events.map((event) => logAppEvent({ userId: user.id, type: event.type, entityType: "record", entityId: event.entityId, metadata: event.metadata })));

  return NextResponse.json({ ok: true });
}
