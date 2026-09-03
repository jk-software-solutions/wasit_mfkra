import { notFound } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import type { Metadata } from "next";
import { hashToken } from "@/lib/app-auth";
import { getDb } from "@/lib/db";
import { logAppEvent } from "@/lib/events";
import { canonicalSaudiCity } from "@/lib/saudi-locations";
import { type PublicShareSnapshot } from "@/lib/share-snapshots";

type SharePageProps = {
  params: Promise<{ token: string }>;
};

async function getShareForToken(token: string) {
  return getDb().query(
    `select s.title, s.snapshot from share_snapshots s join workspace_snapshots w on w.user_id = s.user_id where s.token_hash = $1 and s.revoked_at is null and (s.expires_at is null or s.expires_at > now()) and exists (select 1 from jsonb_array_elements(coalesce(w.state->'records', '[]'::jsonb)) as record(value) where record.value->>'id' = s.record_id and coalesce(record.value->>'deletedAt', '') = '' and coalesce(record.value->>'archivedAt', '') = '' and coalesce(record.value->>'status', '') not in ('closed', 'sold_or_rented', 'fulfilled', 'archived')) limit 1`,
    [hashToken(token)],
  );
}

export async function generateMetadata({ params }: SharePageProps): Promise<Metadata> {
  const { token } = await params;
  const row = (await getShareForToken(token)).rows[0];
  if (!row) return { title: "الرابط غير متاح - مفكرة الوسيط" };
  const snapshot = row.snapshot as PublicShareSnapshot;
  const image = snapshot.imageId ? `/api/public-shares/${encodeURIComponent(token)}/image` : undefined;
  const appUrl = process.env.APP_URL?.trim();
  return { ...(appUrl ? { metadataBase: new URL(appUrl) } : {}), title: snapshot.title || row.title, description: "مشاركة عقارية من مفكرة الوسيط", openGraph: { title: snapshot.title || row.title, description: "مشاركة عقارية من مفكرة الوسيط", ...(image ? { images: [{ url: image }] } : {}) } };
}

function formatMoney(value: number | null | undefined) {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return null;
  }

  return new Intl.NumberFormat("ar-SA", {
    style: "currency",
    currency: "SAR",
    maximumFractionDigits: 0,
  }).format(value);
}

function Detail({ label, value }: { label: string; value: string | number | null | undefined }) {
  if (value === null || value === undefined || value === "") {
    return null;
  }

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4">
      <p className="text-xs font-bold text-slate-500">{label}</p>
      <p className="mt-2 text-lg font-black text-slate-950">{value}</p>
    </div>
  );
}

export default async function SharePage({ params }: SharePageProps) {
  const { token } = await params;
  const result = await getDb().query(`select s.id, s.user_id, s.record_id, s.title, s.snapshot, s.expires_at, s.created_at from share_snapshots s join workspace_snapshots w on w.user_id = s.user_id where s.token_hash = $1 and s.revoked_at is null and (s.expires_at is null or s.expires_at > now()) and exists (select 1 from jsonb_array_elements(coalesce(w.state->'records', '[]'::jsonb)) as record(value) where record.value->>'id' = s.record_id and coalesce(record.value->>'deletedAt', '') = '' and coalesce(record.value->>'archivedAt', '') = '' and coalesce(record.value->>'status', '') not in ('closed', 'sold_or_rented', 'fulfilled', 'archived')) limit 1`, [hashToken(token)]);

  const row = result.rows[0];
  if (!row) {
    notFound();
  }

  const snapshot = row.snapshot as PublicShareSnapshot;
  const city = canonicalSaudiCity(snapshot.city);
  await logAppEvent({ userId: String(row.user_id), type: "share_view", entityType: "share", entityId: String(row.id), metadata: { recordId: row.record_id } });
  const amount = formatMoney(snapshot.price ?? snapshot.budget);
  const hasLocation = Number.isFinite(snapshot.lat) && Number.isFinite(snapshot.lng);

  return (
    <main className="min-h-screen bg-slate-100 p-4 text-slate-950 lg:p-8">
      <section className="mx-auto grid max-w-4xl gap-5">
        {snapshot.imageId ? <Image src={`/api/public-shares/${encodeURIComponent(token)}/image`} alt={snapshot.title} width={1200} height={675} unoptimized className="aspect-[16/9] w-full rounded-2xl border border-slate-200 bg-white object-cover shadow-sm" /> : null}
        <header className="rounded-2xl border border-teal-100 bg-white p-6 shadow-sm">
          <p className="text-sm font-bold text-teal-700">مشاركة عقارية من مفكرة الوسيط</p>
          <h1 className="mt-3 text-3xl font-black leading-tight">{snapshot.title || row.title}</h1>
          <p className="mt-3 text-slate-600">
            {snapshot.kind} | {snapshot.status}
          </p>
        </header>

        <section className="grid gap-3 md:grid-cols-2">
          <Detail label="المدينة" value={city} />
          <Detail label="الحي" value={snapshot.district} />
          <Detail label="نوع العقار" value={snapshot.propertyType} />
          <Detail label="نوع العملية" value={snapshot.transaction} />
          <Detail label="القيمة" value={amount} />
          <Detail label="السوم" value={formatMoney(snapshot.askingPrice)} />
          <Detail label="المساحة" value={snapshot.area ? `${snapshot.area} م²` : null} />
          <Detail label="التواصل" value={snapshot.contact} />
        </section>

        {snapshot.notes ? (
          <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-xs font-bold text-slate-500">ملاحظات</p>
            <p className="mt-2 leading-8 text-slate-700">{snapshot.notes}</p>
          </section>
        ) : null}

        {hasLocation ? (
          <a
            href={`https://www.openstreetmap.org/?mlat=${snapshot.lat}&mlon=${snapshot.lng}#map=16/${snapshot.lat}/${snapshot.lng}`}
            target="_blank"
            rel="noreferrer"
            className="rounded-lg border border-teal-200 bg-teal-50 p-4 text-center font-black text-teal-900 shadow-sm"
          >
            فتح الموقع على الخريطة
          </a>
        ) : null}

        <footer className="text-center text-xs leading-6 text-slate-500">
          هذا الرابط يعرض فقط البيانات التي سمح الوسيط بمشاركتها. قد تنتهي صلاحية الرابط أو يتم إلغاؤه لاحقاً.
          <Link href="/" className="mt-2 block font-black text-teal-700 hover:underline">أنشئ مفكرتك العقارية مع مفكرة الوسيط</Link>
        </footer>
      </section>
    </main>
  );
}
