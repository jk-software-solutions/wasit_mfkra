import { useState } from 'react';
import { MessageCircle } from 'lucide-react';
import type { Listing } from '@/ui/types';
import { getProfile } from '@/ui/lib/db';
import { waLink } from '@/ui/lib/format';
import { buildRefreshMessage } from '@/ui/lib/share';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/ui/components/ui/dialog';

function RefreshMessageEditor({ listing, onOpenChange }: { listing: Listing; onOpenChange: (open: boolean) => void }) {
  const listingPhone = listing.kind === 'offer' ? listing.ownerPhone : listing.clientPhone;
  const [phone, setPhone] = useState(listingPhone ?? '');
  const [message, setMessage] = useState(() => buildRefreshMessage(listing, getProfile()));

  const openWhatsApp = () => {
    if (!phone) return;
    window.open(waLink(phone, message), '_blank', 'noopener');
    onOpenChange(false);
  };

  return (
    <DialogContent className="w-[calc(100vw-1rem)] max-w-xl bg-[#0f1f3d] border-[#c9972f]/25 text-white">
      <DialogHeader>
        <DialogTitle className="text-lg font-extrabold">رسالة تحديث العقار</DialogTitle>
      </DialogHeader>
      <textarea
        value={message}
        onChange={(event) => setMessage(event.target.value)}
        rows={9}
        aria-label="نص رسالة تحديث العقار القابل للتعديل"
        className="w-full resize-y rounded-xl border border-[#c9972f]/20 bg-[#0a1730] p-3.5 text-sm leading-relaxed text-slate-100 outline-none focus:border-[#c9972f]/60"
      />
      <label className="grid gap-1.5 text-sm font-bold text-slate-200">
        جوال المالك / العميل
        <input
          value={phone}
          onChange={(event) => setPhone(event.target.value)}
          inputMode="tel"
          placeholder="05xxxxxxxx"
          aria-label="جوال المالك أو العميل لتحديث العقار"
          className="w-full rounded-xl border border-[#c9972f]/20 bg-[#0a1730] px-3.5 py-3 text-left text-sm text-white outline-none focus:border-[#c9972f]/60"
        />
      </label>
      <button type="button" disabled={!phone} onClick={openWhatsApp} className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 py-3 font-extrabold text-white disabled:cursor-not-allowed disabled:opacity-50">
        <MessageCircle className="size-5" />
        {phone ? 'فتح واتساب وإرسال الرسالة' : 'رقم الجوال غير متاح'}
      </button>
    </DialogContent>
  );
}

export function RefreshMessageDialog({ listing, open, onOpenChange }: { listing: Listing; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && <RefreshMessageEditor key={listing.id} listing={listing} onOpenChange={onOpenChange} />}
    </Dialog>
  );
}
