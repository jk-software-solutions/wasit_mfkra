import { useEffect, useMemo, useState } from 'react';
import { Download, Share2, X } from 'lucide-react';

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
};

function isStandalone() {
  return window.matchMedia('(display-mode: standalone)').matches || ('standalone' in navigator && Boolean((navigator as Navigator & { standalone?: boolean }).standalone));
}

export function PwaInstallPrompt() {
  const [installEvent, setInstallEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    document.documentElement.dataset.theme = localStorage.getItem('wasit-theme') === 'light' ? 'light' : 'dark';
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => undefined);
    }

    const handler = (event: Event) => {
      event.preventDefault();
      setInstallEvent(event as BeforeInstallPromptEvent);
      setReady(true);
    };
    window.addEventListener('beforeinstallprompt', handler);
    const timer = window.setTimeout(() => setReady(true), 1500);
    return () => {
      window.removeEventListener('beforeinstallprompt', handler);
      window.clearTimeout(timer);
    };
  }, []);

  const isIosSafari = useMemo(() => {
    if (typeof navigator === 'undefined') return false;
    const ua = navigator.userAgent;
    return /iphone|ipad|ipod/i.test(ua) && /safari/i.test(ua) && !/crios|fxios|edgios/i.test(ua);
  }, []);

  if (!ready || dismissed || isStandalone()) return null;
  if (!installEvent && !isIosSafari) return null;

  const install = async () => {
    if (!installEvent) return;
    await installEvent.prompt();
    await installEvent.userChoice.catch(() => undefined);
    setInstallEvent(null);
    setDismissed(true);
  };

  return (
    <div className="fixed inset-x-3 bottom-20 z-50 mx-auto max-w-lg rounded-2xl border border-[#c9972f]/30 bg-[#0c1a36] p-4 text-white shadow-2xl md:bottom-5" dir="rtl">
      <button onClick={() => setDismissed(true)} className="absolute left-3 top-3 grid size-8 place-items-center rounded-full border border-white/10 text-slate-300" aria-label="إغلاق">
        <X className="size-4" />
      </button>
      <p className="pe-9 text-base font-extrabold">ثبّت مفكرة الوسيط كتطبيق</p>
      {installEvent ? (
        <button onClick={() => void install()} className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-[#e5bc55] px-4 py-3 text-sm font-extrabold text-[#0c1a36]">
          <Download className="size-5" />
          تثبيت التطبيق
        </button>
      ) : (
        <p className="mt-2 flex items-start gap-2 text-sm leading-7 text-slate-200">
          <Share2 className="mt-1 size-5 shrink-0 text-[#e5bc55]" />
          على الآيفون: اضغط زر المشاركة في Safari ثم اختر “إضافة إلى الشاشة الرئيسية”.
        </p>
      )}
    </div>
  );
}
