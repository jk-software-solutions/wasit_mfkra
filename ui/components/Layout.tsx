import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router';
import { Award, Bell, Home, Tag, Inbox, Map as MapIcon, Users, UserCircle, Plus, Building2, ShieldCheck } from 'lucide-react';
import { useApp } from '@/ui/context/AppContext';
import { db, syncNotifications, useDB } from '@/ui/lib/db';
import { isOverdue } from '@/ui/lib/db';
import { cn } from '@/ui/lib/utils';
import { QuickAddModal } from '@/ui/components/quick-add/QuickAddModal';
import { Toaster } from '@/ui/components/ui/sonner';
import { NotificationCenter } from '@/ui/components/NotificationCenter';

const NAV_ITEMS = [
  { to: '/', label: 'الرئيسية', icon: Home },
  { to: '/offers', label: 'العروض', icon: Tag },
  { to: '/requests', label: 'الطلبات', icon: Inbox },
  { to: '/map', label: 'الخريطة', icon: MapIcon },
  { to: '/contacts', label: 'العملاء', icon: Users },
  { to: '/account', label: 'حسابي', icon: UserCircle },
];

export function Layout() {
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notificationClock, setNotificationClock] = useState(0);
  const { openQuickAdd } = useApp();
  const { listings, profile, notifications } = useDB();
  const location = useLocation();
  const overdueCount = listings.filter(isOverdue).length;
  const notificationIsReady = (item: typeof notifications[number]) => !item.snoozedUntil || Date.parse(item.snoozedUntil) <= notificationClock;
  const unreadCount = notifications.filter((item) => !item.read && notificationIsReady(item)).length;
  const firstUnread = notifications.find((item) => !item.read && notificationIsReady(item));
  const isMapPage = location.pathname === '/map';
  const isAdminPage = location.pathname === '/admin';

  useEffect(() => {
    const sync = () => {
      setNotificationClock(Date.now());
      void syncNotifications();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') sync();
    };
    const interval = window.setInterval(sync, 30_000);
    window.addEventListener('focus', sync);
    document.addEventListener('visibilitychange', onVisibilityChange);
    sync();
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', sync);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  if (isAdminPage) {
    return (
      <div className="min-h-screen bg-slate-100 text-slate-900">
        <Outlet />
        <Toaster position="top-center" richColors theme="light" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      {/* ===== Desktop: right-side persistent sidebar (RTL start) ===== */}
      <aside className="hidden md:flex fixed top-0 right-0 h-screen w-64 flex-col border-l border-border bg-[#0c1a36] z-40">
        <div className="p-5 border-b border-border">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl gold-gradient flex items-center justify-center shadow-lg">
              <Building2 className="w-6 h-6 text-[#0f1f3d]" strokeWidth={2.4} />
            </div>
            <div>
              <h1 className="font-extrabold text-lg leading-tight text-white">مفكرة الوسيط</h1>
              <p className="text-xs text-[#c9972f] font-semibold">العقاري 🏡</p>
            </div>
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="rounded-xl bg-secondary/60 border border-border p-3 relative">
            <button onClick={() => setNotificationsOpen(true)} className="absolute top-2 left-2 grid size-8 place-items-center rounded-lg border border-border text-slate-300 hover:text-[#e5bc55]" aria-label="الإشعارات">
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && <span className="absolute -top-1 -left-1 min-w-4 h-4 px-1 rounded-full bg-red-500 text-[9px] text-white font-bold nums-latin">{unreadCount}</span>}
            </button>
            <p className="font-bold text-sm text-white pe-9 flex items-center gap-1.5">
              {profile.name}
              <span className="inline-flex items-center gap-1 rounded-full border border-[#c9972f]/30 bg-[#c9972f]/15 px-1.5 py-0.5 text-[9px] text-[#e5bc55]">
                <Award className="size-3" />
                {profile.badgeLabel || 'وسام تميز'}
              </span>
            </p>
            <p className="text-xs text-muted-foreground mt-0.5">فال: {profile.falLicense}</p>
            <span className="inline-block mt-1.5 text-[11px] font-bold px-2 py-0.5 rounded-full bg-[#c9972f]/15 text-[#e5bc55] border border-[#c9972f]/30">
              {profile.tier}
            </span>
          </div>
        </div>

        <nav className="flex-1 px-3 space-y-1 overflow-y-auto scrollbar-thin">
          {NAV_ITEMS.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
              className={({ isActive }) =>
                cn(
                  'flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-semibold transition-all',
                  isActive
                    ? 'bg-[#c9972f]/15 text-[#e5bc55] border border-[#c9972f]/30'
                    : 'text-muted-foreground hover:bg-secondary/70 hover:text-white border border-transparent',
                )
              }
            >
              <Icon className="w-5 h-5" />
              <span>{label}</span>
              {to === '/' && overdueCount > 0 && (
                <span className="ms-auto min-w-5 h-5 px-1 rounded-full bg-red-500 text-white text-[11px] font-bold flex items-center justify-center">
                  {overdueCount}
                </span>
              )}
            </NavLink>
          ))}
          {(profile.role === 'admin' || profile.role === 'support') && <NavLink to="/admin" className={({ isActive }) => cn('flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-semibold transition-all border', isActive ? 'bg-[#c9972f]/15 text-[#e5bc55] border-[#c9972f]/30' : 'text-muted-foreground hover:bg-secondary/70 hover:text-white border-transparent')}><ShieldCheck className="w-5 h-5" /><span>إدارة المنصة</span></NavLink>}
        </nav>

        <div className="p-4 border-t border-border">
          <button
            onClick={() => openQuickAdd('offer')}
            className="w-full gold-gradient text-[#0f1f3d] font-extrabold rounded-xl py-3.5 flex items-center justify-center gap-2 shadow-lg hover:brightness-110 active:scale-[0.98] transition-all"
          >
            <Plus className="w-5 h-5" strokeWidth={3} />
            إضافة سريعة
          </button>
        </div>
      </aside>

      {/* ===== Main content ===== */}
      <main
        className={cn(
          'md:mr-64 min-h-screen',
          isMapPage ? '' : 'pb-24 md:pb-8',
        )}
      >
        <Outlet />
      </main>

      {/* ===== Mobile: bottom navigation ===== */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-[#0c1a36]/95 backdrop-blur-lg border-t border-border pb-safe">
        <div className="grid grid-cols-6 h-16">
          {NAV_ITEMS.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
              className={({ isActive }) =>
                cn(
                  'flex flex-col items-center justify-center gap-0.5 text-[10px] font-bold transition-colors relative',
                  isActive ? 'text-[#e5bc55]' : 'text-muted-foreground',
                )
              }
            >
              {({ isActive }) => (
                <>
                  {isActive && <span className="absolute top-0 w-8 h-0.5 rounded-full bg-[#c9972f]" />}
                  <Icon className="w-5 h-5" />
                  <span>{label}</span>
                  {to === '/' && overdueCount > 0 && (
                    <span className="absolute top-1.5 end-3 min-w-4 h-4 px-0.5 rounded-full bg-red-500 text-white text-[9px] font-bold flex items-center justify-center">
                      {overdueCount}
                    </span>
                  )}
                </>
              )}
            </NavLink>
          ))}
        </div>
      </nav>

      {/* ===== Mobile: floating quick-add FAB ===== */}
      {!isMapPage && (
        <button
          onClick={() => openQuickAdd('offer')}
          aria-label="إضافة سريعة"
          className="md:hidden fixed bottom-20 left-4 z-40 w-14 h-14 rounded-full gold-gradient shadow-xl shadow-[#c9972f]/25 flex items-center justify-center active:scale-95 transition-transform"
        >
          <Plus className="w-7 h-7 text-[#0f1f3d]" strokeWidth={3} />
        </button>
      )}

      <button onClick={() => setNotificationsOpen(true)} className="md:hidden fixed top-4 left-4 z-40 grid size-11 place-items-center rounded-xl border border-border bg-[#0c1a36]/95 text-slate-200 shadow-lg" aria-label="الإشعارات">
        <Bell className="w-5 h-5" />
        {unreadCount > 0 && <span className="absolute -top-1 -left-1 min-w-4 h-4 px-1 rounded-full bg-red-500 text-[9px] text-white font-bold nums-latin">{unreadCount}</span>}
      </button>

      {firstUnread && (
        <div className="fixed top-4 right-4 left-4 z-50 rounded-2xl border border-[#c9972f]/35 bg-[#0c1a36] p-3 text-white shadow-xl md:right-72 md:left-auto md:w-96">
          <button onClick={() => db.markNotificationRead(firstUnread.id)} className="absolute left-2 top-2 text-xs text-slate-400" aria-label="إخفاء الإشعار">×</button>
          <p className="pe-6 text-sm font-extrabold">{firstUnread.title}</p>
          <p className="mt-1 max-h-12 overflow-hidden text-xs leading-6 text-slate-300">{firstUnread.body}</p>
          <div className="mt-2 flex items-center gap-4">
            <button onClick={() => setNotificationsOpen(true)} className="text-xs font-extrabold text-[#e5bc55]">عرض الإشعار</button>
            <button onClick={() => db.snoozeNotification(firstUnread.id)} className="text-xs font-extrabold text-slate-300 hover:text-white">ذكرني لاحقاً</button>
          </div>
        </div>
      )}

      <QuickAddModal />
      <NotificationCenter open={notificationsOpen} onOpenChange={setNotificationsOpen} />
      <Toaster position="top-center" richColors theme="dark" />
    </div>
  );
}
