import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import SpikePage from './pages/SpikePage'
import AlertsDemoPage from './pages/AlertsDemoPage'
import HomePage from './pages/HomePage'
import SensorPage from './pages/SensorPage'
import { AlertProvider } from './alerts'

/** Routes: / dashboard, /s sensor (pairs with ?pair=CODE), /spike test page. ?demo=alerts works on any route. */
export default function App() {
  const demo = new URLSearchParams(window.location.search).get('demo')
  return (
    <AlertProvider>
      {demo === 'alerts' ? (
        <AlertsDemoPage />
      ) : (
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/s" element={<SensorPage />} />
            <Route path="/spike" element={<SpikePage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      )}
    </AlertProvider>
  )
}
