# Design: 04 Accessible alerts

## Modules (apps/web/src/alerts)
```
AlertProvider.tsx   // context: raise(alert), queue, subscribes to Supabase realtime `alerts` for the home
AlertTakeover.tsx   // full-screen UI (design.md steering tokens)
torch.ts            // getUserMedia({video:{facingMode:'environment'}}) → track.applyConstraints({advanced:[{torch:true}]})
patterns.ts         // pure: severity → { vibrate: number[], torch: {onMs, offMs, count}[] , repeatMs, maxRepeats }
speak.ts            // speechSynthesis with voice selection by lang + fallback
ntfy.ts             // fetch POST to https://ntfy.sh/<topic> (headers: Title, Priority, Tags)
```
- Torch: keep the camera track open only while blinking; stop it afterwards to save battery. Camera and microphone can run together on Android Chrome; if opening the camera interrupts audio capture on a device, disable torch for that device (feature-detect once, store flag).
- Dedup: an alert id is shown at most once per device (Set of seen ids in sessionStorage).
- Repeat scheduler is a pure function `nextRepeat(alert, now, ackedAt?)` → next fire time or null (unit + property tests: never more than maxRepeats; stops after ack).

## Copy
Alert sentences come from `alertMessage()` (spec 02). Takeover also shows the sound/machine name and time ("2 min ago" style updates).
