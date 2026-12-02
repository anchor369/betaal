import { useState } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import SpikePage from './pages/SpikePage'
import AlertsDemoPage from './pages/AlertsDemoPage'
import HomePage from './pages/HomePage'
import SensorPage from './pages/SensorPage'
import { AlertProvider, AlertTakeover, type AlertSync } from './alerts'
import { SetAlertSyncContext } from './alerts/supabaseSync'
import { I18nProvider, useI18n } from './i18n'
import { savedSensor } from './lib/home'

/** Full-screen alert on every page, in this device's language. */
function LocalTakeover() {
  const { t } = useI18n()
  return (
    <AlertTakeover
      labels={{ critical: t('sev_critical'), warning: t('sev_warning'), info: t('sev_info'), success: t('sev_success') }}
      gotIt={t('gotIt')}
      more={(n) => t('moreWaiting', { n })}
      ago={(s) => (s < 45 ? t('justNow') : s < 3600 ? t('minAgo', { n: Math.round(s / 60) }) : t('hAgo', { n: Math.floor(s / 3600) }))}
    />
  )
}

/**
 * Routes: / dashboard (a paired sensor phone goes straight to /s), /dashboard always the dashboard,
 * /s sensor (pairs with ?pair=CODE), /spike test page. ?demo=alerts works on any route.
 * Alerts sync across devices once a page connects its home (useHomeAlertSync).
 */
export default function App() {
  const demo = new URLSearchParams(window.location.search).get('demo')
  const [sync, setSync] = useState<AlertSync | undefined>(undefined)
  return (
    <AlertProvider sync={sync}>
      <I18nProvider>
        <SetAlertSyncContext.Provider value={setSync}>
          {demo === 'alerts' ? (
            <AlertsDemoPage />
          ) : (
            <BrowserRouter>
              <Routes>
                <Route path="/" element={savedSensor() ? <Navigate to="/s" replace /> : <HomePage />} />
                <Route path="/dashboard" element={<HomePage />} />
                <Route path="/s" element={<SensorPage />} />
                <Route path="/spike" element={<SpikePage />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
              <LocalTakeover />
            </BrowserRouter>
          )}
        </SetAlertSyncContext.Provider>
      </I18nProvider>
    </AlertProvider>
  )
}
