import { useState } from 'react';
import type { AlertSeverity } from '@betaal/core';
import { AlertTakeover, isValidTopic, randomTopic, sendNtfy, useAlerts, type VoiceLang } from '../alerts';

/** Sample sentences until spec 02's alertMessage() is wired in. */
const SAMPLES: Record<VoiceLang, Record<'critical' | 'warning' | 'success', { subject: string; message: string }>> = {
  'en-IN': {
    critical: { subject: 'Cooker', message: 'Cooker whistled 3 times. Turn off the stove.' },
    warning: { subject: 'Washing machine', message: 'Washing machine stopped early, after 41 minutes.' },
    success: { subject: 'Washing machine', message: 'Washing machine finished.' },
  },
  'hi-IN': {
    critical: { subject: 'कुकर', message: 'कुकर ने 3 सीटियाँ दीं। गैस बंद कर दीजिए।' },
    warning: { subject: 'वॉशिंग मशीन', message: 'वॉशिंग मशीन 41 मिनट बाद ही रुक गई।' },
    success: { subject: 'वॉशिंग मशीन', message: 'वॉशिंग मशीन का काम पूरा हुआ।' },
  },
  'kn-IN': {
    critical: { subject: 'ಕುಕ್ಕರ್', message: 'ಕುಕ್ಕರ್ 3 ಸಲ ಸೀಟಿ ಹೊಡೆಯಿತು. ಸ್ಟೌವ್ ಆಫ್ ಮಾಡಿ.' },
    warning: { subject: 'ವಾಷಿಂಗ್ ಮಷೀನ್', message: 'ವಾಷಿಂಗ್ ಮಷೀನ್ 41 ನಿಮಿಷಕ್ಕೇ ನಿಂತುಹೋಯಿತು.' },
    success: { subject: 'ವಾಷಿಂಗ್ ಮಷೀನ್', message: 'ವಾಷಿಂಗ್ ಮಷೀನ್ ಕೆಲಸ ಮುಗಿಸಿತು.' },
  },
};

const LANGS: { value: VoiceLang; label: string }[] = [
  { value: 'en-IN', label: 'English' },
  { value: 'hi-IN', label: 'हिन्दी' },
  { value: 'kn-IN', label: 'ಕನ್ನಡ' },
];

/** Try every alert channel on a real phone. Open with ?demo=alerts */
export default function AlertsDemoPage() {
  const { settings, updateSettings, raise, enableTorch } = useAlerts();
  const [topicDraft, setTopicDraft] = useState(settings.ntfyTopic);
  const [status, setStatus] = useState('');

  const fire = (severity: Extract<AlertSeverity, 'critical' | 'warning' | 'success'>) => {
    const sample = SAMPLES[settings.lang][severity];
    raise({ id: crypto.randomUUID(), severity, createdAt: Date.now(), ...sample });
  };

  const saveTopic = () => {
    const t = topicDraft.trim();
    if (t && !isValidTopic(t)) {
      setStatus('Topic can use letters, numbers, - and _ only (max 64).');
      return;
    }
    updateSettings({ ntfyTopic: t });
    setStatus(t ? 'Saved. Subscribe to this topic in the ntfy app.' : 'Push turned off.');
  };

  const testPush = async () => {
    const ok = await sendNtfy(settings.ntfyTopic, 'info', 'Test alert from Betaal. Push is working.');
    setStatus(ok ? 'Test sent. Check the ntfy app.' : 'Could not send. Check the topic and your connection.');
  };

  const onTorch = async () => {
    setStatus('Asking for camera permission to use the flashlight...');
    const ok = await enableTorch();
    setStatus(ok ? 'Flashlight alerts are on.' : 'This phone does not let the browser use the flashlight. Screen and vibration still work.');
  };

  return (
    <main className="min-h-screen bg-night px-5 py-8 font-body text-mist">
      <AlertTakeover />
      <div className="mx-auto flex max-w-md flex-col gap-6">
        <header>
          <h1 className="font-heading text-3xl font-bold text-ghost">Betaal alerts</h1>
          <p className="text-ash">Every alert works without sound: screen, light and vibration.</p>
        </header>

        <section className="flex flex-col gap-3 rounded-2xl bg-dusk p-4">
          <h2 className="text-xl font-bold">Try an alert</h2>
          <button type="button" onClick={() => fire('critical')} className="h-14 rounded-xl bg-sindoor text-lg font-bold text-night">
            Critical: cooker
          </button>
          <button type="button" onClick={() => fire('warning')} className="h-14 rounded-xl bg-diya text-lg font-bold text-night">
            Warning: stopped early
          </button>
          <button type="button" onClick={() => fire('success')} className="h-14 rounded-xl bg-jade text-lg font-bold text-night">
            Done: cycle finished
          </button>
        </section>

        <section className="flex flex-col gap-4 rounded-2xl bg-dusk p-4">
          <h2 className="text-xl font-bold">Settings</h2>

          <label className="flex flex-col gap-1">
            <span className="text-ash">Language</span>
            <select
              value={settings.lang}
              onChange={(e) => updateSettings({ lang: e.target.value as VoiceLang })}
              className="h-12 rounded-lg bg-night px-3 text-mist"
            >
              {LANGS.map((l) => (
                <option key={l.value} value={l.value}>
                  {l.label}
                </option>
              ))}
            </select>
          </label>

          <label className="flex items-center justify-between gap-3">
            <span>
              <span className="block font-bold">Silent mode (Deaf mode)</span>
              <span className="text-ash">No voice. Light, vibration and screen stay on.</span>
            </span>
            <input
              type="checkbox"
              checked={settings.silent}
              onChange={(e) => updateSettings({ silent: e.target.checked })}
              className="h-7 w-7 accent-ghost"
            />
          </label>

          <div className="flex flex-col gap-2">
            <span className="font-bold">Flashlight alerts</span>
            <span className="text-ash">Blinks the phone's flashlight so you can see an alert from across the room. Needs camera permission; no photos are taken.</span>
            {settings.torch === 'on' ? (
              <span className="font-bold text-jade">ON</span>
            ) : (
              <button type="button" onClick={() => void onTorch()} className="h-12 rounded-xl border-2 border-ghost font-bold text-ghost">
                {settings.torch === 'unavailable' ? 'Try flashlight again' : 'Enable flashlight alerts'}
              </button>
            )}
          </div>

          <div className="flex flex-col gap-2">
            <span className="font-bold">Push to other phones (ntfy)</span>
            <div className="flex gap-2">
              <input
                value={topicDraft}
                onChange={(e) => setTopicDraft(e.target.value)}
                placeholder="betaal-yourhome"
                className="h-12 min-w-0 flex-1 rounded-lg bg-night px-3 text-mist placeholder:text-ash"
              />
              <button type="button" onClick={() => setTopicDraft(randomTopic())} className="h-12 rounded-lg bg-night px-3 text-ash">
                Random
              </button>
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={saveTopic} className="h-12 flex-1 rounded-xl bg-ghost font-bold text-night">
                Save topic
              </button>
              <button
                type="button"
                disabled={!settings.ntfyTopic}
                onClick={() => void testPush()}
                className="h-12 flex-1 rounded-xl border-2 border-ghost font-bold text-ghost disabled:opacity-40"
              >
                Send test alert
              </button>
            </div>
          </div>

          {status && (
            <p role="status" className="rounded-lg bg-night p-3 text-ash">
              {status}
            </p>
          )}
        </section>
      </div>
    </main>
  );
}
