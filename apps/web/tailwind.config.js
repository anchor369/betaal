/** @type {import('tailwindcss').Config} */
export default {
  content: [
    './index.html',
    './src/**/*.{js,ts,jsx,tsx}',
  ],
  theme: {
    extend: {
      // Design tokens from .kiro/steering/design.md
      colors: {
        night: '#0E0B1F',
        dusk: '#1B1638',
        mist: '#E9E6FF',
        ash: '#A39EC7',
        ghost: '#7CF5D2',
        diya: '#FFB347',
        sindoor: '#FF5A5F',
        jade: '#3DDC97',
      },
      fontFamily: {
        heading: ['"Baloo 2"', 'system-ui', 'sans-serif'],
        body: ['"Noto Sans"', '"Noto Sans Kannada"', '"Noto Sans Devanagari"', 'system-ui', 'sans-serif'],
      },
    },
  },
  plugins: [],
}
