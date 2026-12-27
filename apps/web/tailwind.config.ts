import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: '#090D11',
        panel: '#13191F',
        limeAccent: '#C5FF45',
        wicketRed: '#EF4444',
      },
      fontFamily: {
        sans: [
          'Inter',
          'system-ui',
          '-apple-system',
          'BlinkMacSystemFont',
          'Segoe UI',
          'sans-serif',
        ],
        display: ['Barlow Condensed', 'Oswald', 'Arial Narrow', 'sans-serif'],
      },
    },
  },
  plugins: [],
};

export default config;
