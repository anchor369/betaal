/**
 * Betaal, the friendly wisp. Bobs gently while listening, pulses brighter when it hears
 * a taught sound. Decorative: state is always also given in words next to it.
 */
export function Ghost({ size = 160, mood = 'awake' }: { size?: number; mood?: 'awake' | 'sleep' | 'heard' }) {
  const glow = mood === 'heard' ? 1 : mood === 'awake' ? 0.55 : 0.15;
  const body = mood === 'sleep' ? '#A39EC7' : '#E9E6FF';
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 200 200"
      aria-hidden="true"
      className={mood === 'sleep' ? '' : 'betaal-float'}
      style={{ overflow: 'visible' }}
    >
      <defs>
        <radialGradient id="betaal-glow" cx="50%" cy="45%" r="55%">
          <stop offset="0%" stopColor="#7CF5D2" stopOpacity={glow} />
          <stop offset="100%" stopColor="#7CF5D2" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx="100" cy="95" r="95" fill="url(#betaal-glow)" className={mood === 'heard' ? 'betaal-pulse' : ''} />
      <path
        d="M100 28c-34 0-56 26-56 60v74c0 6 7 9 11 5l10-9 11 11c3 3 7 3 10 0l9-10 9 10c3 3 7 3 10 0l11-11 10 9c4 4 11 1 11-5V88c0-34-22-60-56-60Z"
        fill={body}
      />
      {mood === 'sleep' ? (
        <>
          <path d="M74 92q8 6 16 0" stroke="#0E0B1F" strokeWidth="5" fill="none" strokeLinecap="round" />
          <path d="M110 92q8 6 16 0" stroke="#0E0B1F" strokeWidth="5" fill="none" strokeLinecap="round" />
        </>
      ) : (
        <>
          <ellipse cx="82" cy="90" rx="8" ry={mood === 'heard' ? 12 : 10} fill="#0E0B1F" />
          <ellipse cx="118" cy="90" rx="8" ry={mood === 'heard' ? 12 : 10} fill="#0E0B1F" />
          <circle cx="85" cy="86" r="2.5" fill="#E9E6FF" />
          <circle cx="121" cy="86" r="2.5" fill="#E9E6FF" />
        </>
      )}
      {mood === 'heard' ? (
        <ellipse cx="100" cy="116" rx="7" ry="9" fill="#0E0B1F" />
      ) : (
        <path d="M90 114q10 8 20 0" stroke="#0E0B1F" strokeWidth="4" fill="none" strokeLinecap="round" />
      )}
      <circle cx="68" cy="108" r="6" fill="#FF5A5F" opacity="0.35" />
      <circle cx="132" cy="108" r="6" fill="#FF5A5F" opacity="0.35" />
    </svg>
  );
}
