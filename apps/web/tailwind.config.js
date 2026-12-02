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
        // Legacy names (spec 01-06 components), now mapped onto the Haunted Dollhouse palette
        // so older screens match the new look without a rewrite.
        night: '#12133A',
        dusk: '#1E1F55',
        mist: '#F4F1DE',
        ash: '#B9B7E0',
        ghost: '#FFC857',
        diya: '#FFC857',
        sindoor: '#FF5D73',
        jade: '#8FE8C8',
        // Haunted Dollhouse (docs/design/ux-plan.md §1)
        sky: '#12133A',
        deep: '#0B0C2A',
        wall: '#2A2B66',
        room: '#1A1B4A',
        card: '#1E1F55',
        moon: '#F4F1DE',
        lamp: '#FFC857',
        coral: '#FF5D73',
        mint: '#8FE8C8',
        haze: '#B9B7E0',
      },
      fontFamily: {
        heading: ['"Anek Latin"', '"Anek Devanagari"', '"Anek Kannada"', 'system-ui', 'sans-serif'],
        body: ['"Anek Latin"', '"Anek Devanagari"', '"Anek Kannada"', 'system-ui', 'sans-serif'],
        anek: ['"Anek Latin"', '"Anek Devanagari"', '"Anek Kannada"', 'system-ui', 'sans-serif'],
      },
    },
  },
  plugins: [],
}
