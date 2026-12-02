import { useState } from 'react';

/** A A+ A++: one setting per device that scales every rem in the app. */
export type TextSize = 'normal' | 'large' | 'huge';
const KEY = 'betaal.textSize.v1';
const SCALE: Record<TextSize, number> = { normal: 1, large: 1.15, huge: 1.3 };

export function loadTextSize(): TextSize {
  const v = localStorage.getItem(KEY);
  return v === 'large' || v === 'huge' ? v : 'normal';
}

export function applyTextSize(size: TextSize = loadTextSize()): void {
  document.documentElement.style.setProperty('--text-scale', String(SCALE[size]));
}

export function useTextSize(): [TextSize, (s: TextSize) => void] {
  const [size, setSize] = useState<TextSize>(loadTextSize);
  return [
    size,
    (s) => {
      localStorage.setItem(KEY, s);
      applyTextSize(s);
      setSize(s);
    },
  ];
}
