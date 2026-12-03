import type { ReactNode } from 'react';
import { NavLink, Link, useLocation } from 'react-router-dom';
import { LangSwitch, useI18n, type Key } from '../i18n';
import { haptic, Icon, MiniGhost } from '../ui';
import { ChatBubble } from './ChatBubble';
import { useHome } from './HomeData';

const NAV: { to: string; key: Key; icon: string }[] = [
  { to: '/', key: 'navHome', icon: 'home' },
  { to: '/history', key: 'navHistory', icon: 'history' },
  { to: '/money', key: 'navMoney', icon: 'money' },
  { to: '/chat', key: 'navChat', icon: 'chat' },
  { to: '/manage', key: 'navManage', icon: 'sliders' },
];

/** Dashboard frame: left rail on wide screens, labelled bottom tabs on phones. */
export function Shell({ children, title, back }: { children: ReactNode; title?: string; back?: string }) {
  const { t } = useI18n();
  const { home, live, sensorHere } = useHome();
  const { pathname } = useLocation();
  return (
    <div className="night-sky min-h-screen font-anek text-moon lg:flex">
      <nav aria-label={t('mainNav')} className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col gap-1 border-r border-wall/70 px-4 py-6 lg:flex">
        <Link to="/" className="mb-6 flex items-center gap-3 px-2">
          <MiniGhost size={40} />
          <span className="text-2xl font-extrabold [font-stretch:115%]">Betaal</span>
        </Link>
        {[...NAV, { to: '/settings', key: 'navSettings' as Key, icon: 'settings' }].map((n) => (
          <NavLink
            key={n.to}
            to={n.to}
            end={n.to === '/'}
            onClick={() => haptic()}
            className={({ isActive }) =>
              `press flex h-12 items-center gap-3 rounded-2xl px-3 text-lg font-semibold ${isActive ? 'bg-lamp text-sky' : 'text-haze hover:bg-card hover:text-moon'}`
            }
          >
            <Icon name={n.icon} />
            {t(n.key)}
          </NavLink>
        ))}
        <div className="mt-auto flex flex-col gap-3">
          <p className={`px-2 text-sm font-semibold ${live ? 'text-mint' : 'text-haze'}`}>{live ? `● ${t('liveShort')}` : `○ ${t('connectingShort')}`}</p>
          <LangSwitch />
        </div>
      </nav>

      <div className="min-w-0 flex-1 pb-28 lg:pb-10">
        <header className="flex items-center justify-between gap-3 px-4 pb-2 pt-5 sm:px-8 lg:pt-8">
          <div className="flex min-w-0 items-center gap-3">
            {back ? (
              <Link to={back} aria-label={t('back')} className="press flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-card">
                <Icon name="back" />
              </Link>
            ) : (
              <span className="lg:hidden">
                <MiniGhost size={34} />
              </span>
            )}
            <div className="min-w-0">
              <p className="truncate text-sm text-haze">{home?.name ?? 'Betaal'}</p>
              {title && <h1 className="truncate text-2xl font-extrabold leading-tight sm:text-3xl">{title}</h1>}
            </div>
          </div>
          <Link to="/settings" onClick={() => haptic()} className="press flex h-12 shrink-0 items-center gap-2 rounded-2xl bg-card px-3 font-semibold lg:hidden" aria-label={t('navSettings')}>
            <Icon name="settings" />
          </Link>
        </header>
        {sensorHere && (
          <div className="mx-auto mb-3 max-w-5xl px-4 sm:px-8">
            <Link to="/s" onClick={() => haptic()} className="press flex items-center gap-3 rounded-2xl border-2 border-mint/60 bg-card px-4 py-3">
              <Icon name="phone" className="shrink-0 text-mint" />
              <span className="min-w-0 flex-1 text-base">{t('alsoBetaal', { name: sensorHere.name })}</span>
              <span className="shrink-0 font-bold text-mint">{t('backToBetaal')} →</span>
            </Link>
          </div>
        )}
        <main key={pathname} className="page-in mx-auto max-w-5xl px-4 sm:px-8">{children}</main>
      </div>

      <ChatBubble />
      <nav aria-label={t('mainNav')} className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-wall bg-deep/95 px-1 pb-[max(env(safe-area-inset-bottom),10px)] pt-1.5 backdrop-blur lg:hidden">
        {NAV.map((n) => (
          <NavLink
            key={n.to}
            to={n.to}
            end={n.to === '/'}
            onClick={() => haptic()}
            className={({ isActive }) => `press flex flex-col items-center gap-0.5 rounded-xl py-1.5 text-[13px] font-bold ${isActive ? 'text-lamp' : 'text-haze'}`}
          >
            <Icon name={n.icon} size={26} />
            {t(n.key)}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}

export function Section({ title, action, children, id }: { title: string; action?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <div className="flex items-end justify-between gap-3">
        <h2 id={id} className="text-xl font-bold text-haze">
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}
