/** @type {import("tailwindcss").Config} */
module.exports = {
  content: ['./src/**/*.{html,ts}'],
  theme: {
    extend: {
      colors: {
        sf: {
          bg: '#0E1013',
          surface: '#161A1F',
          raised: '#1D2228',
          border: '#2A3038',
          text: '#E8EBEF',
          muted: '#8A94A3',
          accent: '#34D399',
          freela: '#60A5FA',
          vaga: '#A78BFA',
          edital: '#FBBF24',
        },
      },
      fontFamily: { sans: ['Inter', 'system-ui', 'sans-serif'] },
    },
  },
  plugins: [],
};
