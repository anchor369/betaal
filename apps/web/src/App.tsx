import SpikePage from './pages/SpikePage'
import AlertsDemoPage from './pages/AlertsDemoPage'
import { AlertProvider } from './alerts'

/** Temporary routing by query string (works on Vercel without rewrites). */
export default function App() {
  const demo = new URLSearchParams(window.location.search).get('demo')
  return (
    <AlertProvider>
      {demo === 'alerts' ? <AlertsDemoPage /> : <SpikePage />}
    </AlertProvider>
  )
}
