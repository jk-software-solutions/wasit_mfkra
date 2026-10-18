import { getDb } from "@/lib/db";

type EventInput = {
  userId?: string | null;
  type: string;
  entityType?: string | null;
  entityId?: string | null;
  metadata?: Record<string, unknown>;
};

export async function logAppEvent({ userId, type, entityType = null, entityId = null, metadata = {} }: EventInput) {
  try {
    await getDb().query(
      `
        insert into app_event_logs (actor_user_id, event_type, entity_type, entity_id, metadata)
        values ($1, $2, $3, $4, $5)
      `,
      [userId || null, type, entityType, entityId, metadata],
    );
  } catch (error) {
    // Analytics logging must never block the production workflow, but a silent
    // write failure would make "no failure events" look like "no failures".
    console.warn("app event write failed", { type, reason: error instanceof Error ? error.message.slice(0, 200) : "unknown" });
  }
}
