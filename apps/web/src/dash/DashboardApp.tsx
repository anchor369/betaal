import { Navigate, Route, Routes } from 'react-router-dom';
import { MiniGhost } from '../ui';
import { SetupNeeded } from '../pages/SetupNeeded';
import ChatPage from './ChatPage';
import DevicePage from './DevicePage';
import HistoryPage from './HistoryPage';
import { HomeDataProvider, useHome } from './HomeData';
import HomePageV2 from './HomePageV2';
import ManagePage from './ManagePage';
import MoneyPage from './MoneyPage';
import SettingsPage from './SettingsPage';
import WelcomePage from './WelcomePage';

function Gate() {
  const h = useHome();
  if (h.status === 'unconfigured') return <SetupNeeded />;
  if (h.status === 'nohome' || (h.status === 'error' && !h.homeId)) return <WelcomePage />;
  if (!h.homeId)
    return (
      <div className="night-sky flex min-h-screen items-center justify-center">
        <span className="ghost-bob" aria-label="Loading">
          <MiniGhost size={96} />
        </span>
      </div>
    );
  return (
    <Routes>
      <Route index element={<HomePageV2 />} />
      <Route path="history" element={<HistoryPage />} />
      <Route path="money" element={<MoneyPage />} />
      <Route path="chat" element={<ChatPage />} />
      <Route path="manage" element={<ManagePage />} />
      <Route path="device/:id" element={<DevicePage />} />
      <Route path="settings" element={<SettingsPage />} />
      <Route path="dashboard" element={<HomePageV2 />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

/** The family's screens (phone or laptop): one live data source, then the pages. */
export default function DashboardApp() {
  return (
    <HomeDataProvider>
      <Gate />
    </HomeDataProvider>
  );
}
