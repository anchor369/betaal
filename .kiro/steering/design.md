---
inclusion: fileMatch
fileMatchPattern: "apps/web/**/*.{tsx,css}"
---

# Design system: Betaal

## Mood
A friendly ghost, not a horror movie. Night-time Indian folk tale: deep indigo night, warm lamp-glow, a pale ghostly accent. Spooky enough for Kiroween, calm enough to use daily.

## Colour tokens
| Token | Hex | Use |
|---|---|---|
| `night` | `#0E0B1F` | App background |
| `dusk` | `#1B1638` | Cards, panels |
| `mist` | `#E9E6FF` | Primary text |
| `ash` | `#A39EC7` | Secondary text |
| `ghost` | `#7CF5D2` | Primary accent: live/listening, Betaal's glow |
| `diya` | `#FFB347` | Warnings, "running too long" |
| `sindoor` | `#FF5A5F` | Critical alerts, "stopped early" |
| `jade` | `#3DDC97` | Success, "cycle complete" |

Contrast: all text ≥ 4.5:1 on its background. Never use colour alone to show state — always add an icon + word ("RUNNING", "IDLE", "STOPPED EARLY").

## Type
- Headings: "Baloo 2" (supports Devanagari + Kannada-friendly feel), fallback system sans.
- Body: "Noto Sans" + "Noto Sans Kannada" + "Noto Sans Devanagari".
- Minimum body size 16px; status words 20px+ bold. Sensor screen status text 48px+ (read from across the kitchen).

## Components
- **Machine card:** name, live state chip, today's count/duration, last event time, small spectrum glow.
- **Alert takeover:** full-screen colour flash (sindoor/diya/jade) + large icon + one sentence + "Got it" button. Also blinks phone flashlight and vibrates. Must be dismissible with one tap.
- **Betaal avatar:** a simple wisp-like ghost (SVG), gently bobbing while listening; brighter pulse when it hears a taught sound.

## Motion
Subtle: 2–4s ease-in-out float on the avatar, 200ms transitions. Respect `prefers-reduced-motion`.

## Voice & copy
Short, warm, second person. Betaal speaks like a helpful elder: "Cooker whistled 3 times. Turn off the stove." Provide en / hi / kn strings for every alert.
