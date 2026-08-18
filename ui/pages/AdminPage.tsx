import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import {
  Activity,
  AlertTriangle,
  ArchiveRestore,
  BarChart3,
  Bell,
  Bot,
  Building2,
  DatabaseBackup,
  FileText,
  Gauge,
  KeyRound,
  LayoutDashboard,
  LineChart,
  Link2,
  LockKeyhole,
  MessageSquareText,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  Sparkles,
  Star,
  Trash2,
  TrendingUp,
  UserCheck,
  Users,
} from 'lucide-react';
import { toast } from 'sonner';
import { useDB } from '@/ui/lib/db';
import { fmtDateTime } from '@/ui/lib/format';
import { cn } from '@/ui/lib/utils';

type Period = 'today' | '7d' | '30d';
type AdminTab =
  | 'dashboard'
  | 'users'
  | 'properties'
  | 'activity'
  | 'trash'
  | 'shares'
  | 'ai'
  | 'errors'
  | 'backups'
  | 'roles'
  | 'audit'
  | 'funnel'
  | 'retention'
  | 'satisfaction'
  | 'suggestions'
  | 'share-stats'
  | 'features'
  | 'advanced';

interface AdminUser {
  id: string;
  email: string;
  name: string;
  phone: string;
  role: 'admin' | 'broker';
  is_active: boolean;
  referral_code: string;
  created_at: string;
  email_confirmed_at: string | null;
  last_activity_at: string | null;
  record_count: number;
  offer_count: number;
  request_count: number;
}

interface AdminRecord {
  id: string;
  user_id: string;
  owner_name: string | null;
  owner_email: string | null;
  kind: 'offer' | 'request' | string;
  title: string | null;
  city: string | null;
  district: string | null;
  property_type: string | null;
  status: string | null;
  created_at: string | null;
  deleted_at: string | null;
}

interface TrashRecord {
  id: string;
  owner_name: string | null;
  owner_email: string | null;
  title: string | null;
  kind: string | null;
  deleted_at: string | null;
  days_remaining: number;
}

interface ShareRow {
  id: string;
  record_id: string;
  title: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  created_at: string;
  owner_name: string | null;
  owner_email: string | null;
  views: number;
}

interface BackupRun {
  id: string;
  provider: string | null;
  storage_region: string | null;
  status: string;
  started_at: string;
  finished_at: string | null;
  details: Record<string, unknown>;
}

interface EventRow {
  id: string;
  event_type: string;
  entity_type: string | null;
  entity_id: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

interface AuditLog {
  id: string;
  action: string;
  details: Record<string, unknown>;
  created_at: string;
  admin_name: string | null;
  target_name: string | null;
}

interface CountRow { label: string; count: number }
interface UsageRow { label: string; count?: number; users?: number; uses?: number }
interface DailyRow {
  date: string;
  active_users: number;
  new_users: number;
  properties: number;
  requests: number;
  shares: number;
  ai: number;
  errors: number;
}

interface Overview {
  period: Period;
  generatedAt: string;
  stats: Record<string, number>;
  daily: DailyRow[];
  users: AdminUser[];
  records: AdminRecord[];
  trash: TrashRecord[];
  shares: ShareRow[];
  aiUsage: UsageRow[];
  errors: EventRow[];
  logs: AuditLog[];
  propertyTypes: CountRow[];
  cities: CountRow[];
  funnel: Record<string, number>;
  retention: Record<string, number>;
  featureUsage: UsageRow[];
  backup: { status: string; label: string; message: string; runs: BackupRun[] };
  satisfaction: { responses: number; average: number | null };
  suggestions: Array<{ id: string; title: string; status: string; created_at: string }>;
}

const navigation: Array<{ section: string; items: Array<{ id: AdminTab; label: string; icon: typeof LayoutDashboard }> }> = [
  { section: 'الرئيسية', items: [{ id: 'dashboard', label: 'نظرة عامة', icon: LayoutDashboard }] },
  {
    section: 'إدارة المنصة',
    items: [
      { id: 'users', label: 'المستخدمون', icon: Users },
      { id: 'properties', label: 'العروض والطلبات', icon: Building2 },
      { id: 'activity', label: 'نشاط المستخدمين', icon: Activity },
      { id: 'trash', label: 'سلة المحذوفات', icon: Trash2 },
      { id: 'shares', label: 'الروابط السريعة', icon: Link2 },
    ],
  },
  {
    section: 'المراقبة',
    items: [
      { id: 'ai', label: 'استخدام AI', icon: Bot },
      { id: 'errors', label: 'أخطاء النظام', icon: AlertTriangle },
      { id: 'backups', label: 'النسخ الاحتياطية', icon: DatabaseBackup },
      { id: 'roles', label: 'الصلاحيات', icon: KeyRound },
      { id: 'audit', label: 'سجل الإدارة', icon: ShieldCheck },
    ],
  },
  {
    section: 'تحليلات التجربة',
    items: [
      { id: 'funnel', label: 'قمع التجربة', icon: TrendingUp },
      { id: 'retention', label: 'الاحتفاظ', icon: RefreshCw },
      { id: 'satisfaction', label: 'الرضا', icon: Star },
      { id: 'suggestions', label: 'الاقتراحات', icon: MessageSquareText },
      { id: 'share-stats', label: 'إحصائيات المشاركة', icon: LineChart },
      { id: 'features', label: 'استخدام الميزات', icon: Settings2 },
      { id: 'advanced', label: 'تحليلات لاحقة', icon: BarChart3 },
    ],
  },
];

const pageTitles: Record<AdminTab, string> = {
  dashboard: 'لوحة التحكم',
  users: 'المستخدمون',
  properties: 'العروض والطلبات',
  activity: 'نشاط المستخدمين',
  trash: 'سلة المحذوفات',
  shares: 'الروابط السريعة',
  ai: 'استخدام الذكاء الاصطناعي',
  errors: 'أخطاء النظام',
  backups: 'النسخ الاحتياطية',
  roles: 'الصلاحيات',
  audit: 'سجل الإدارة',
  funnel: 'قمع التجربة',
  retention: 'الاحتفاظ',
  satisfaction: 'الرضا',
  suggestions: 'اقتراحات الوسطاء',
  'share-stats': 'إحصائيات المشاركة',
  features: 'استخدام الميزات',
  advanced: 'تحليلات لاحقة',
};

const kpiCards = [
  { key: 'active_today', label: 'النشطون اليوم', icon: Activity, tone: 'bg-sky-50 text-sky-700 border-sky-100' },
  { key: 'active_7d', label: 'النشطون 7 أيام', icon: UserCheck, tone: 'bg-emerald-50 text-emerald-700 border-emerald-100' },
  { key: 'new_users', label: 'مستخدمون جدد', icon: Users, tone: 'bg-violet-50 text-violet-700 border-violet-100' },
  { key: 'properties_added', label: 'عقارات مضافة', icon: Building2, tone: 'bg-amber-50 text-amber-700 border-amber-100' },
  { key: 'requests_added', label: 'طلبات مضافة', icon: FileText, tone: 'bg-cyan-50 text-cyan-700 border-cyan-100' },
  { key: 'returning_users', label: 'مستخدمون عائدون', icon: RefreshCw, tone: 'bg-teal-50 text-teal-700 border-teal-100' },
  { key: 'shares_created', label: 'روابط منشأة', icon: Link2, tone: 'bg-indigo-50 text-indigo-700 border-indigo-100' },
  { key: 'ai_operations', label: 'عمليات AI', icon: Sparkles, tone: 'bg-fuchsia-50 text-fuchsia-700 border-fuchsia-100' },
  { key: 'system_errors', label: 'أخطاء النظام', icon: AlertTriangle, tone: 'bg-rose-50 text-rose-700 border-rose-100' },
];

async function fetchOverview(period: Period): Promise<Overview> {
  const response = await fetch(`/api/admin/overview?period=${period}`, { cache: 'no-store' });
  const body = (await response.json().catch(() => null)) as (Overview & { error?: string }) | null;
  if (!response.ok || !body) throw new Error(body?.error || 'تعذر تحميل لوحة الإدارة.');
  return body;
}

export function AdminPage() {
  const { profile } = useDB();
  const [tab, setTab] = useState<AdminTab>('dashboard');
  const [period, setPeriod] = useState<Period>('7d');
  const [data, setData] = useState<Overview | null>(null);
  const [busyId, setBusyId] = useState('');
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (profile.role !== 'admin') return;
    let cancelled = false;
    void fetchOverview(period)
      .then((overview) => { if (!cancelled) setData(overview); })
      .catch((error) => { if (!cancelled) toast.error(error.message); });
    return () => { cancelled = true; };
  }, [period, profile.role]);

  const updateUser = async (id: string, patch: { isActive?: boolean; role?: 'admin' | 'broker' }) => {
    setBusyId(id);
    try {
      const response = await fetch(`/api/admin/users/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const body = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) throw new Error(body?.error || 'تعذر تحديث الحساب.');
      setData(await fetchOverview(period));
      toast.success('تم تحديث الحساب');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'تعذر التحديث.');
    } finally {
      setBusyId('');
    }
  };

  if (profile.role !== 'admin') {
    return <div className="grid min-h-screen place-items-center bg-slate-100 p-8 text-center text-rose-700">هذه الصفحة مخصصة لإدارة المنصة.</div>;
  }

  return (
    <div className="min-h-screen bg-[#f5f7fb] text-slate-900" dir="rtl">
      <aside className="fixed inset-y-0 right-0 z-30 hidden w-72 flex-col border-l border-slate-200 bg-white lg:flex">
        <div className="border-b border-slate-200 p-6">
          <div className="flex items-center gap-3">
            <span className="grid size-12 place-items-center rounded-2xl bg-sky-600 text-white shadow-sm"><Building2 className="size-6" /></span>
            <div><h1 className="text-xl font-black text-slate-950">مفكرة الوسيط</h1><p className="text-xs font-bold text-sky-600">لوحة إدارة المنصة</p></div>
          </div>
        </div>
        <nav className="flex-1 overflow-y-auto p-4">
          {navigation.map((group) => (
            <div key={group.section} className="mb-5">
              <p className="mb-2 px-3 text-[11px] font-black uppercase tracking-wide text-slate-400">{group.section}</p>
              <div className="space-y-1">{group.items.map((item) => <NavButton key={item.id} item={item} active={tab === item.id} onClick={() => setTab(item.id)} />)}</div>
            </div>
          ))}
        </nav>
      </aside>

      <main className="lg:mr-72">
        <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 md:px-8">
            <div><p className="text-xs font-black text-sky-600">مفكرة الوسيط</p><h2 className="text-2xl font-black text-slate-950 md:text-3xl">{pageTitles[tab]}</h2></div>
            <div className="flex items-center gap-2">
              <span className="rounded-full border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-black text-amber-700">تجريبي</span>
              <select value={period} onChange={(event) => setPeriod(event.target.value as Period)} className="rounded-2xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold text-slate-700 shadow-sm">
                <option value="today">اليوم</option><option value="7d">آخر 7 أيام</option><option value="30d">آخر 30 يوم</option>
              </select>
              <span className="hidden rounded-2xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-500 md:inline">{new Intl.DateTimeFormat('ar-SA', { dateStyle: 'medium' }).format(new Date())}</span>
              <span className="grid size-10 place-items-center rounded-2xl border border-slate-200 bg-white text-slate-500"><Bell className="size-5" /></span>
            </div>
          </div>
          <div className="flex gap-2 overflow-x-auto border-t border-slate-100 px-4 py-3 lg:hidden">
            {navigation.flatMap((group) => group.items).map((item) => <NavPill key={item.id} item={item} active={tab === item.id} onClick={() => setTab(item.id)} />)}
          </div>
        </header>

        <div className="px-4 py-6 md:px-8">
          {!data ? <LoadingState /> : renderPage(tab, data, query, setQuery, busyId, updateUser)}
        </div>
      </main>
    </div>
  );
}

function renderPage(tab: AdminTab, data: Overview, query: string, setQuery: (value: string) => void, busyId: string, updateUser: (id: string, patch: { isActive?: boolean; role?: 'admin' | 'broker' }) => Promise<void>) {
  if (tab === 'dashboard') return <Dashboard data={data} />;
  if (tab === 'users') return <UsersPage data={data} query={query} setQuery={setQuery} busyId={busyId} updateUser={updateUser} />;
  if (tab === 'properties') return <RecordsPage records={data.records} />;
  if (tab === 'activity') return <ActivityPage users={data.users} />;
  if (tab === 'trash') return <TrashPage rows={data.trash} />;
  if (tab === 'shares') return <SharesPage rows={data.shares} now={data.generatedAt} />;
  if (tab === 'ai') return <UsagePage title="استخدام الذكاء الاصطناعي" icon={<Bot className="size-5" />} rows={data.aiUsage} empty="لم يتم تسجيل عمليات AI بعد." />;
  if (tab === 'errors') return <ErrorsPage rows={data.errors} />;
  if (tab === 'backups') return <BackupsPage backup={data.backup} />;
  if (tab === 'roles') return <RolesPage users={data.users} />;
  if (tab === 'audit') return <AuditPage logs={data.logs} />;
  if (tab === 'funnel') return <FunnelPage funnel={data.funnel} />;
  if (tab === 'retention') return <RetentionPage retention={data.retention} />;
  if (tab === 'satisfaction') return <SatisfactionPage satisfaction={data.satisfaction} />;
  if (tab === 'suggestions') return <SuggestionsPage suggestions={data.suggestions} />;
  if (tab === 'share-stats') return <ShareStatsPage shares={data.shares} now={data.generatedAt} />;
  if (tab === 'features') return <UsagePage title="استخدام الميزات" icon={<Settings2 className="size-5" />} rows={data.featureUsage} empty="سيبدأ ظهور استخدام الميزات بعد تفاعل الوسطاء مع المنصة." />;
  return <AdvancedPage />;
}

function Dashboard({ data }: { data: Overview }) {
  return (
    <div className="space-y-6">
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        {kpiCards.map((card) => {
          const Icon = card.icon;
          return <div key={card.key} className={cn('rounded-3xl border bg-white p-5 shadow-sm', card.tone)}><div className="flex items-start justify-between gap-3"><div><p className="text-sm font-black opacity-80">{card.label}</p><p className="mt-3 text-3xl font-black nums-latin">{data.stats[card.key] ?? 0}</p></div><span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-white/75"><Icon className="size-5" /></span></div></div>;
        })}
      </section>
      <section className="grid gap-6 xl:grid-cols-[1.45fr_0.9fr]">
        <Panel title="استخدام المنصة خلال آخر 30 يوم" icon={<BarChart3 className="size-5" />}><ActivityChart rows={data.daily} /></Panel>
        <Panel title="ملخص الحالة" icon={<Gauge className="size-5" />}><div className="grid gap-3 sm:grid-cols-2"><MiniStat label="كل المستخدمين" value={data.stats.total_users ?? 0} /><MiniStat label="المستخدمون المفعلون" value={data.stats.enabled_users ?? 0} /><MiniStat label="كل السجلات" value={data.stats.total_records ?? 0} /><MiniStat label="سجلات نشطة" value={data.stats.active_records ?? 0} /><MiniStat label="في المحذوفات" value={data.stats.deleted_records ?? 0} /><MiniStat label="روابط فعالة" value={data.stats.active_shares ?? 0} /></div></Panel>
      </section>
      <section className="grid gap-6 xl:grid-cols-2"><Breakdown title="أنواع العقارات" rows={data.propertyTypes} /><Breakdown title="المدن الأكثر استخداما" rows={data.cities} /></section>
    </div>
  );
}

function UsersPage({ data, query, setQuery, busyId, updateUser }: { data: Overview; query: string; setQuery: (value: string) => void; busyId: string; updateUser: (id: string, patch: { isActive?: boolean; role?: 'admin' | 'broker' }) => Promise<void> }) {
  const users = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return data.users;
    return data.users.filter((user) => [user.name, user.email, user.phone, user.referral_code].some((value) => String(value ?? '').toLowerCase().includes(q)));
  }, [data.users, query]);

  return (
    <Panel title="إدارة المستخدمين" icon={<Users className="size-5" />} action={<SearchBox value={query} onChange={setQuery} placeholder="بحث بالاسم أو البريد أو الجوال" />}>
      <DataTable headers={['المستخدم', 'آخر نشاط', 'السجلات', 'الصلاحية', 'الحالة', 'إجراء']}>
        {users.map((user) => (
          <tr key={user.id}>
            <Cell><b>{user.name}</b><span>{user.email}</span><span>{user.phone || 'بدون جوال'} · {user.referral_code}</span></Cell>
            <Cell>{user.last_activity_at ? fmtDateTime(user.last_activity_at) : 'لا يوجد'}<span>انضم: {fmtDateTime(user.created_at)}</span></Cell>
            <Cell><b className="nums-latin">{user.record_count}</b><span>عروض {user.offer_count} · طلبات {user.request_count}</span></Cell>
            <td><select disabled={busyId === user.id} value={user.role} onChange={(event) => void updateUser(user.id, { role: event.target.value as 'admin' | 'broker' })} className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold"><option value="broker">وسيط</option><option value="admin">مشرف</option></select></td>
            <td><StatusBadge label={user.is_active ? 'نشط' : 'معطل'} tone={user.is_active ? 'green' : 'red'} /></td>
            <td><button disabled={busyId === user.id} onClick={() => void updateUser(user.id, { isActive: !user.is_active })} className="rounded-xl border border-slate-200 px-3 py-2 text-sm font-black text-slate-700 hover:bg-slate-50">{user.is_active ? 'تعطيل' : 'تفعيل'}</button></td>
          </tr>
        ))}
      </DataTable>
    </Panel>
  );
}

function RecordsPage({ records }: { records: AdminRecord[] }) {
  return <Panel title="العروض والطلبات" icon={<Building2 className="size-5" />}><DataTable headers={['السجل', 'الوسيط', 'الموقع', 'النوع', 'الحالة', 'تاريخ الإضافة']}>{records.map((record) => <tr key={`${record.user_id}-${record.id}`}><Cell><b>{record.title || 'بدون عنوان'}</b><span>{record.id}</span></Cell><Cell>{record.owner_name || 'غير محدد'}<span>{record.owner_email || ''}</span></Cell><Cell>{record.city || 'غير محدد'}<span>{record.district || ''}</span></Cell><Cell>{record.property_type || 'غير محدد'}<span>{record.kind === 'request' ? 'طلب' : 'عرض'}</span></Cell><td><StatusBadge label={record.deleted_at ? 'محذوف' : record.status || 'نشط'} tone={record.deleted_at ? 'red' : 'green'} /></td><Cell>{record.created_at ? fmtDateTime(record.created_at) : 'غير محدد'}</Cell></tr>)}</DataTable></Panel>;
}

function ActivityPage({ users }: { users: AdminUser[] }) {
  const active = [...users].sort((a, b) => String(b.last_activity_at ?? '').localeCompare(String(a.last_activity_at ?? '')));
  return <Panel title="نشاط المستخدمين" icon={<Activity className="size-5" />}><DataTable headers={['المستخدم', 'آخر نشاط', 'عروض', 'طلبات', 'الحالة']}>{active.map((user) => <tr key={user.id}><Cell><b>{user.name}</b><span>{user.email}</span></Cell><Cell>{user.last_activity_at ? fmtDateTime(user.last_activity_at) : 'لا يوجد نشاط مسجل'}</Cell><td className="nums-latin font-black">{user.offer_count}</td><td className="nums-latin font-black">{user.request_count}</td><td><StatusBadge label={user.is_active ? 'نشط' : 'معطل'} tone={user.is_active ? 'green' : 'red'} /></td></tr>)}</DataTable></Panel>;
}

function TrashPage({ rows }: { rows: TrashRecord[] }) {
  return <Panel title="سلة المحذوفات والاستعادة" icon={<ArchiveRestore className="size-5" />}><DataTable headers={['العقار/الطلب', 'الوسيط', 'تاريخ الحذف', 'الأيام المتبقية', 'الحالة']}>{rows.map((row) => <tr key={row.id}><Cell><b>{row.title || 'بدون عنوان'}</b><span>{row.kind === 'request' ? 'طلب' : 'عرض'}</span></Cell><Cell>{row.owner_name || 'غير محدد'}<span>{row.owner_email || ''}</span></Cell><Cell>{row.deleted_at ? fmtDateTime(row.deleted_at) : 'غير محدد'}</Cell><td className="nums-latin font-black">{row.days_remaining}</td><td><StatusBadge label="تعطيل الرابط مع الحذف/الأرشفة" tone="amber" /></td></tr>)}</DataTable></Panel>;
}

function SharesPage({ rows, now }: { rows: ShareRow[]; now: string }) {
  const nowMs = Date.parse(now);
  return <Panel title="الروابط السريعة" icon={<Link2 className="size-5" />}><DataTable headers={['الرابط', 'الوسيط', 'المشاهدات', 'تاريخ الإنشاء', 'الحالة']}>{rows.map((row) => { const expired = row.expires_at ? Date.parse(row.expires_at) < nowMs : false; return <tr key={row.id}><Cell><b>{row.title || 'رابط سريع'}</b><span>{row.record_id}</span></Cell><Cell>{row.owner_name || 'غير محدد'}<span>{row.owner_email || ''}</span></Cell><td className="nums-latin font-black">{row.views}</td><Cell>{fmtDateTime(row.created_at)}<span>{row.expires_at ? `ينتهي: ${fmtDateTime(row.expires_at)}` : 'بدون انتهاء'}</span></Cell><td><StatusBadge label={row.revoked_at ? 'ملغى' : expired ? 'منتهي' : 'فعال'} tone={row.revoked_at || expired ? 'red' : 'green'} /></td></tr>; })}</DataTable></Panel>;
}

function ErrorsPage({ rows }: { rows: EventRow[] }) {
  return <Panel title="أخطاء النظام" icon={<AlertTriangle className="size-5" />}><DataTable headers={['النوع', 'الكيان', 'الوقت', 'تفاصيل']}>{rows.map((row) => <tr key={row.id}><Cell><b>{row.event_type}</b><span>{row.entity_type || 'system'}</span></Cell><Cell>{row.entity_id || 'غير محدد'}</Cell><Cell>{fmtDateTime(row.created_at)}</Cell><Cell>{JSON.stringify(row.metadata ?? {})}</Cell></tr>)}</DataTable></Panel>;
}

function BackupsPage({ backup }: { backup: Overview['backup'] }) {
  return <div className="grid gap-6 xl:grid-cols-2"><Panel title="حالة النسخ الاحتياطية" icon={<DatabaseBackup className="size-5" />}><div className="rounded-3xl border border-amber-200 bg-amber-50 p-6 text-amber-900"><p className="text-lg font-black">{backup.label}</p><p className="mt-2 text-sm leading-7">{backup.message}</p></div>{backup.runs.length ? <div className="mt-4 space-y-2">{backup.runs.map((run) => <div key={run.id} className="rounded-2xl bg-slate-50 p-3 text-sm font-bold text-slate-600"><b className="text-slate-950">{run.status}</b> · {run.provider || 'مزود غير محدد'} · {run.storage_region || 'منطقة غير محددة'}<span className="block text-xs text-slate-400">{fmtDateTime(run.started_at)}</span></div>)}</div> : <EmptyText text="لا توجد سجلات نسخ احتياطي مسجلة في قاعدة البيانات بعد." />}</Panel><Panel title="ما يجب توثيقه قبل التجربة" icon={<LockKeyhole className="size-5" />}><ul className="space-y-3 text-sm font-bold text-slate-600"><li>تحديد مزود النسخ الاحتياطي ومكان التخزين.</li><li>تسجيل آخر نسخة ناجحة داخل النظام.</li><li>توضيح مدة الاحتفاظ وآلية الاستعادة.</li></ul></Panel></div>;
}

function RolesPage({ users }: { users: AdminUser[] }) {
  const admins = users.filter((user) => user.role === 'admin').length;
  const brokers = users.filter((user) => user.role === 'broker').length;
  return <div className="grid gap-5 md:grid-cols-3"><RoleCard title="Super Admin" value={admins} text="صلاحية إدارة الحسابات ومشاهدة لوحة الإدارة الحالية." /><RoleCard title="Broker" value={brokers} text="صلاحية الوسيط لاستخدام مساحة العمل والروابط السريعة." /><RoleCard title="Support" value={0} text="مطلوب لاحقا إذا رغبت الإدارة بفصل الدعم عن المشرف الكامل." /></div>;
}

function AuditPage({ logs }: { logs: AuditLog[] }) {
  return <Panel title="سجل دخول/تعديل الإدارة" icon={<ShieldCheck className="size-5" />}><DataTable headers={['الإجراء', 'المشرف', 'المستخدم', 'الوقت', 'التفاصيل']}>{logs.map((log) => <tr key={log.id}><Cell><b>{log.action}</b></Cell><Cell>{log.admin_name || 'غير محدد'}</Cell><Cell>{log.target_name || 'غير محدد'}</Cell><Cell>{fmtDateTime(log.created_at)}</Cell><Cell>{JSON.stringify(log.details ?? {})}</Cell></tr>)}</DataTable></Panel>;
}

function FunnelPage({ funnel }: { funnel: Record<string, number> }) {
  const steps = [['registered', 'التسجيل'], ['first_property', 'أول عرض'], ['first_request', 'أول طلب'], ['used_ai', 'استخدام AI'], ['created_share', 'إنشاء رابط']] as const;
  const max = Math.max(1, ...steps.map(([key]) => funnel[key] ?? 0));
  return <Panel title="قمع التجربة" icon={<TrendingUp className="size-5" />}><div className="space-y-4">{steps.map(([key, label]) => <BarRow key={key} label={label} value={funnel[key] ?? 0} max={max} />)}</div></Panel>;
}

function RetentionPage({ retention }: { retention: Record<string, number> }) {
  return <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-4"><MiniStat label="مسجلون خلال 7 أيام" value={retention.registered_7d ?? 0} /><MiniStat label="عادوا بعد 7 أيام" value={retention.returned_after_7d ?? 0} /><MiniStat label="مسجلون خلال 30 يوم" value={retention.registered_30d ?? 0} /><MiniStat label="عادوا بعد 30 يوم" value={retention.returned_after_30d ?? 0} /></div>;
}

function SatisfactionPage({ satisfaction }: { satisfaction: Overview['satisfaction'] }) {
  return <div className="grid gap-5 md:grid-cols-2"><MiniStat label="عدد تقييمات الرضا" value={satisfaction.responses ?? 0} /><MiniStat label="متوسط الرضا من 5" value={satisfaction.average ?? 0} /></div>;
}

function SuggestionsPage({ suggestions }: { suggestions: Overview['suggestions'] }) {
  if (!suggestions.length) return <Placeholder title="اقتراحات الوسطاء" text="لا توجد اقتراحات مسجلة بعد. اللوحة جاهزة للعرض عندما يتم إضافة نموذج استقبال الملاحظات." icon={<MessageSquareText className="size-8" />} />;
  return <Panel title="اقتراحات الوسطاء" icon={<MessageSquareText className="size-5" />}><DataTable headers={['الاقتراح', 'الحالة', 'التاريخ']}>{suggestions.map((item) => <tr key={item.id}><Cell><b>{item.title}</b></Cell><td>{item.status}</td><td>{fmtDateTime(item.created_at)}</td></tr>)}</DataTable></Panel>;
}

function ShareStatsPage({ shares, now }: { shares: ShareRow[]; now: string }) {
  const views = shares.reduce((sum, row) => sum + row.views, 0);
  const nowMs = Date.parse(now);
  const active = shares.filter((row) => !row.revoked_at && (!row.expires_at || Date.parse(row.expires_at) > nowMs)).length;
  return <div className="space-y-6"><div className="grid gap-5 md:grid-cols-3"><MiniStat label="إجمالي الروابط" value={shares.length} /><MiniStat label="روابط فعالة" value={active} /><MiniStat label="المشاهدات" value={views} /></div><SharesPage rows={[...shares].sort((a, b) => b.views - a.views).slice(0, 20)} now={now} /></div>;
}

function UsagePage({ title, icon, rows, empty }: { title: string; icon: ReactNode; rows: UsageRow[]; empty: string }) {
  const max = Math.max(1, ...rows.map((item) => item.uses ?? item.count ?? 0));
  return <Panel title={title} icon={icon}>{rows.length ? <div className="space-y-3">{rows.map((row) => <BarRow key={row.label} label={translateEvent(row.label)} value={row.uses ?? row.count ?? 0} max={max} suffix={row.users != null ? `${row.users} مستخدم` : undefined} />)}</div> : <EmptyText text={empty} />}</Panel>;
}

function AdvancedPage() {
  return <Placeholder title="تحليلات متقدمة لاحقة" text="تم بدء تسجيل الأحداث الأساسية من اليوم الأول: التسجيل، الدخول، إضافة وتعديل وحذف واستعادة السجلات، استخدام AI، وإنشاء/عرض/إلغاء الروابط. يمكن بناء التحليلات المتقدمة فوق هذه البيانات بعد فترة التجربة." icon={<BarChart3 className="size-8" />} />;
}

function NavButton({ item, active, onClick }: { item: { id: AdminTab; label: string; icon: typeof LayoutDashboard }; active: boolean; onClick: () => void }) {
  const Icon = item.icon;
  return <button onClick={onClick} className={cn('flex w-full items-center gap-3 rounded-2xl px-4 py-3 text-sm font-black transition', active ? 'bg-sky-600 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-950')}><Icon className="size-5" />{item.label}</button>;
}

function NavPill({ item, active, onClick }: { item: { id: AdminTab; label: string; icon: typeof LayoutDashboard }; active: boolean; onClick: () => void }) {
  const Icon = item.icon;
  return <button onClick={onClick} className={cn('flex shrink-0 items-center gap-2 rounded-full border px-3 py-2 text-xs font-black', active ? 'border-sky-600 bg-sky-600 text-white' : 'border-slate-200 bg-white text-slate-600')}><Icon className="size-4" />{item.label}</button>;
}

function Panel({ title, icon, action, children }: { title: string; icon: ReactNode; action?: ReactNode; children: ReactNode }) {
  return <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm"><div className="mb-5 flex flex-wrap items-center justify-between gap-3"><h3 className="flex items-center gap-2 text-lg font-black text-slate-950">{icon}{title}</h3>{action}</div>{children}</section>;
}

function DataTable({ headers, children }: { headers: string[]; children: ReactNode }) {
  return <div className="overflow-x-auto"><table className="w-full min-w-[760px] border-separate border-spacing-y-2 text-right text-sm"><thead><tr>{headers.map((header) => <th key={header} className="px-3 py-2 text-xs font-black text-slate-400">{header}</th>)}</tr></thead><tbody className="[&_td]:bg-slate-50 [&_td]:px-3 [&_td]:py-3 [&_td:first-child]:rounded-r-2xl [&_td:last-child]:rounded-l-2xl">{children}</tbody></table></div>;
}

function Cell({ children }: { children: ReactNode }) {
  return <td className="max-w-80 align-middle text-slate-700 [&_b]:block [&_b]:font-black [&_b]:text-slate-950 [&_span]:mt-1 [&_span]:block [&_span]:truncate [&_span]:text-xs [&_span]:font-bold [&_span]:text-slate-400">{children}</td>;
}

function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (value: string) => void; placeholder: string }) {
  return <label className="flex min-w-64 items-center gap-2 rounded-2xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-400"><Search className="size-4" /><input value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} className="w-full bg-transparent font-bold text-slate-700 outline-none" /></label>;
}

function MiniStat({ label, value }: { label: string; value: number }) {
  return <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm"><p className="text-xs font-black text-slate-400">{label}</p><p className="mt-3 text-3xl font-black text-slate-950 nums-latin">{value}</p></div>;
}

function RoleCard({ title, value, text }: { title: string; value: number; text: string }) {
  return <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm"><p className="text-sm font-black text-sky-600">{title}</p><p className="mt-3 text-4xl font-black nums-latin">{value}</p><p className="mt-3 text-sm leading-7 text-slate-500">{text}</p></div>;
}

function Breakdown({ title, rows }: { title: string; rows: CountRow[] }) {
  const max = Math.max(1, ...rows.map((row) => row.count));
  return <Panel title={title} icon={<BarChart3 className="size-5" />}>{rows.length ? <div className="space-y-3">{rows.map((row) => <BarRow key={row.label} label={row.label} value={row.count} max={max} />)}</div> : <EmptyText text="لا توجد بيانات بعد." />}</Panel>;
}

function BarRow({ label, value, max, suffix }: { label: string; value: number; max: number; suffix?: string }) {
  return <div><div className="mb-1 flex items-center justify-between gap-3 text-sm font-black"><span>{label}</span><span className="text-sky-700 nums-latin">{value}{suffix ? ` · ${suffix}` : ''}</span></div><div className="h-3 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-sky-600" style={{ width: `${Math.max(4, (value / Math.max(1, max)) * 100)}%` }} /></div></div>;
}

function ActivityChart({ rows }: { rows: DailyRow[] }) {
  const max = Math.max(1, ...rows.map((row) => row.active_users + row.properties + row.requests + row.shares));
  return <div className="flex h-72 items-end gap-1 rounded-3xl border border-slate-100 bg-slate-50 p-4">{rows.map((row) => { const total = row.active_users + row.properties + row.requests + row.shares; return <div key={row.date} title={`${row.date}: ${total}`} className="flex flex-1 items-end"><div className="w-full rounded-t-xl bg-sky-600 transition-all hover:bg-sky-500" style={{ height: `${Math.max(4, (total / max) * 100)}%` }} /></div>; })}</div>;
}

function StatusBadge({ label, tone }: { label: string; tone: 'green' | 'red' | 'amber' }) {
  const colors = tone === 'green' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : tone === 'red' ? 'bg-rose-50 text-rose-700 border-rose-200' : 'bg-amber-50 text-amber-700 border-amber-200';
  return <span className={cn('inline-flex rounded-full border px-3 py-1 text-xs font-black', colors)}>{label}</span>;
}

function LoadingState() {
  return <div className="grid min-h-[420px] place-items-center rounded-3xl border border-slate-200 bg-white text-sm font-black text-slate-500">جاري تحميل بيانات لوحة التحكم...</div>;
}

function EmptyText({ text }: { text: string }) {
  return <p className="rounded-3xl border border-dashed border-slate-200 bg-slate-50 p-8 text-center text-sm font-bold text-slate-400">{text}</p>;
}

function Placeholder({ title, text, icon }: { title: string; text: string; icon: ReactNode }) {
  return <div className="grid min-h-[420px] place-items-center rounded-3xl border border-slate-200 bg-white p-8 text-center shadow-sm"><div className="max-w-xl"><div className="mx-auto grid size-16 place-items-center rounded-3xl bg-sky-50 text-sky-600">{icon}</div><h3 className="mt-4 text-2xl font-black text-slate-950">{title}</h3><p className="mt-3 text-sm leading-7 text-slate-500">{text}</p></div></div>;
}

function translateEvent(label: string) {
  const labels: Record<string, string> = {
    ai_extract_success: 'تحليل إعلان ناجح',
    ai_extract_failed: 'فشل تحليل إعلان',
    ai_transcribe_success: 'تفريغ صوتي ناجح',
    ai_transcribe_failed: 'فشل تفريغ صوتي',
    share_created: 'إنشاء رابط سريع',
    share_view: 'مشاهدة رابط سريع',
    share_revoked: 'إلغاء رابط سريع',
  };
  return labels[label] ?? label;
}
