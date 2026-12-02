import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useI18n } from '../i18n';
import { haptic, Icon, MiniGhost } from '../ui';
import { ChatPanel } from './ChatPage';

/**
 * The floating "Ask Betaal" launcher, bottom right on every dashboard page (like support chat
 * on websites). Phone: opens full screen. Laptop: a chat card above the button.
 * Hidden on the Ask page itself.
 */
export function ChatBubble() {
  const { t } = useI18n();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const [peek, setPeek] = useState(false);

  // A one-time nudge so people notice it.
  useEffect(() => {
    if (localStorage.getItem('betaal.chatPeek.v1')) return;
    const id = window.setTimeout(() => setPeek(true), 2500);
    const off = window.setTimeout(() => setPeek(false), 9000);
    localStorage.setItem('betaal.chatPeek.v1', '1');
    return () => {
      window.clearTimeout(id);
      window.clearTimeout(off);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  useEffect(() => setOpen(false), [pathname]);
  if (pathname.startsWith('/chat')) return null;

  return (
    <>
      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t('askBetaal')}
          className="sheet-up fixed inset-0 z-[60] flex flex-col bg-sky lg:inset-auto lg:bottom-28 lg:right-6 lg:h-[min(640px,calc(100dvh-150px))] lg:w-[420px] lg:overflow-hidden lg:rounded-3xl lg:border-2 lg:border-wall lg:shadow-2xl"
        >
          <header className="flex shrink-0 items-center gap-3 border-b border-wall bg-card px-4 py-3">
            <MiniGhost size={34} />
            <div className="min-w-0 flex-1">
              <p className="text-lg font-extrabold leading-tight">{t('askBetaal')}</p>
              <p className="truncate text-sm text-haze">{t('chatSubtitle')}</p>
            </div>
            <button type="button" onClick={() => setOpen(false)} aria-label={t('close')} className="press flex h-11 w-11 items-center justify-center rounded-xl bg-room">
              <Icon name="close" />
            </button>
          </header>
          <div className="min-h-0 flex-1 px-3 pt-3">
            <ChatPanel compact />
          </div>
        </div>
      )}
      {!open && (
        <div className="fixed bottom-[100px] right-4 z-50 flex items-end gap-2 lg:bottom-6 lg:right-6">
          {peek && (
            <button type="button" onClick={() => setOpen(true)} className="pop-in mb-2 max-w-[220px] rounded-2xl rounded-br-md bg-moon px-4 py-3 text-left text-base font-semibold text-sky shadow-xl">
              {t('chatPeek')}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              haptic();
              setPeek(false);
              setOpen(true);
            }}
            aria-label={t('askBetaal')}
            className="press relative flex h-16 w-16 items-center justify-center rounded-full bg-lamp text-sky shadow-[0_8px_30px_rgba(255,200,87,0.45)]"
          >
            <span className="absolute inset-0 animate-ping rounded-full bg-lamp/30 [animation-duration:2.5s]" aria-hidden="true" />
            <span className="relative">
              <Icon name="chat" size={30} />
            </span>
          </button>
        </div>
      )}
    </>
  );
}
