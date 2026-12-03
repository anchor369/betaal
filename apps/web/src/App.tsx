import { useState } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import SpikePage from './pages/SpikePage'
import AlertsDemoPage from './pages/AlertsDemoPage'
import DashboardApp from './dash/DashboardApp'
import { applyTextSize } from './dash/textSize'
import { ToastProvider } from './ui'
import SensorPage from './pages/SensorPage'
import { AlertProvider, AlertTakeover, type AlertSync } from './alerts'
import { SetAlertSyncContext } from './alerts/supabaseSync'
import { I18nProvider, useI18n } from './i18n'
import { savedSensor } from './lib/home'
import { sendFeedback } from './lib/data'
import { useToast } from './ui'

applyTextSize()

/** Full-screen alert on every page, in this device's language. */
function LocalTakeover() {
  const { t } = useI18n()
  const { toast } = useToast()
  return (
    <AlertTakeover
      notThis={(name) => (name ? t('fbNotThis', { name }) : t('fbFalseAlarm'))}
      onWrong={async (a) => {
        const w = a.wrong
        if (!w) return
        try {
          // The Betaal that heard it uploads that moment's embedding as a negative (spec 08).
          await sendFeedback({ id: crypto.randomUUID(), home_id: w.homeId, kind: 'wrong', alert_id: w.alertId, event_id: null, sound_id: w.soundId, device_id: w.deviceId })
          toast(t('fbThanksWrong', { name: a.subject ?? t('thatSound') }))
        } catch (e) {
          toast(t('saveFailed', { msg: (e as Error).message }), { tone: 'error' })
          throw e
        }
      }}
      labels={{ critical: t('sev_critical'), warning: t('sev_warning'), info: t('sev_info'), success: t('sev_success') }}
      gotIt={t('gotIt')}
      more={(n) => t('moreWaiting', { n })}
      gotItAll={(n) => t('gotItAll', { n })}
      ago={(s) => (s < 45 ? t('justNow') : s < 3600 ? t('minAgo', { n: Math.round(s / 60) }) : t('hAgo', { n: Math.floor(s / 3600) }))}
    />
  )
}

/**
 * Routes: /s is a Betaal phone (pairs with ?pair=CODE); everything else is the family dashboard
 * (Home, /history, /money, /chat, /manage, /device/:id, /settings). A paired Betaal opening / goes
 * to /s; /dashboard still opens the dashboard on it. /spike is the test page; ?demo=alerts anywhere.
 * Alerts sync across devices once a page connects its home (useHomeAlertSync).
 */
export default function App() {
  const demo = new URLSearchParams(window.location.search).get('demo')
  const [sync, setSync] = useState<AlertSync | undefined>(undefined)
  return (
    <AlertProvider sync={sync}>
      <I18nProvider>
        <SetAlertSyncContext.Provider value={setSync}>
          <ToastProvider>
          {demo === 'alerts' ? (
            <AlertsDemoPage />
          ) : (
            <BrowserRouter>
              <Routes>
                <Route path="/s" element={<SensorPage />} />
                <Route path="/spike" element={<SpikePage />} />
                <Route path="/" element={savedSensor() ? <Navigate to="/s" replace /> : <DashboardApp />} />
                <Route path="/*" element={<DashboardApp />} />
              </Routes>
              <LocalTakeover />
            </BrowserRouter>
          )}
          </ToastProvider>
        </SetAlertSyncContext.Provider>
      </I18nProvider>
    </AlertProvider>
  )
}
