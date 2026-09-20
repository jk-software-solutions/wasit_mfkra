import { Bell, CheckCheck, Clock3 } from 'lucide-react';
import { db, useDB } from '@/ui/lib/db';
import { fmtDateTime } from '@/ui/lib/format';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/ui/components/ui/dialog';

export function NotificationCenter({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { notifications } = useDB();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md bg-[#0f1f3d] border-[#c9972f]/25 text-white max-h-[80vh] overflow-y-auto scrollbar-thin">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg font-extrabold"><Bell className="w-5 h-5 text-[#e5bc55]" />مركز الإشعارات</DialogTitle>
        </DialogHeader>
        <button onClick={() => db.markAllNotificationsRead()} className="ms-auto flex items-center gap-1.5 text-xs font-extrabold text-[#e5bc55]"><CheckCheck className="w-4 h-4" />تعليم الكل كمقروء</button>
        <div className="space-y-2 mt-2">
          {notifications.map((item) => (
            <div key={item.id} className={`rounded-xl border p-3 ${item.read ? 'border-border bg-secondary/30' : 'border-[#c9972f]/35 bg-[#c9972f]/10'}`}>
              <p className="text-sm font-bold text-white">{item.title}</p>
              <p className="text-xs leading-6 text-slate-300 mt-1">{item.body.replace(/\s*\[[^\]]+\]$/, '')}</p>
              <div className="mt-2 flex items-center justify-between gap-2">
                <p className="text-[10px] text-muted-foreground">{fmtDateTime(item.createdAt)}</p>
                {!item.read && <button onClick={() => db.snoozeNotification(item.id)} className="inline-flex items-center gap-1 text-[11px] font-extrabold text-[#e5bc55]"><Clock3 className="size-3" />ذكرني لاحقاً</button>}
              </div>
            </div>
          ))}
          {notifications.length === 0 && <p className="text-sm text-muted-foreground text-center py-8">لا توجد إشعارات.</p>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
