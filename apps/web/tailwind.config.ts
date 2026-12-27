import type { Config } from 'tailwindcss';

const config: Config = {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Semantic theme tokens backed by CSS custom properties
        canvas: 'rgb(var(--color-canvas) / <alpha-value>)',
        panel: 'rgb(var(--color-surface) / <alpha-value>)',
        surface: {
          DEFAULT: 'rgb(var(--color-surface) / <alpha-value>)',
          muted: 'rgb(var(--color-surface-muted) / <alpha-value>)',
          hover: 'rgb(var(--color-surface-hover) / <alpha-value>)',
        },
        ink: {
          primary: 'rgb(var(--color-ink-primary) / <alpha-value>)',
          secondary: 'rgb(var(--color-ink-secondary) / <alpha-value>)',
          muted: 'rgb(var(--color-ink-muted) / <alpha-value>)',
        },
        accent: {
          DEFAULT: 'rgb(var(--color-accent) / <alpha-value>)',
          hover: 'rgb(var(--color-accent-hover) / <alpha-value>)',
          ink: 'rgb(var(--color-accent-ink) / <alpha-value>)',
          soft: 'rgb(var(--color-accent-soft) / <alpha-value>)',
        },
        edge: {
          DEFAULT: 'rgb(var(--color-border) / <alpha-value>)',
          subtle: 'rgb(var(--color-border-subtle) / <alpha-value>)',
          strong: 'rgb(var(--color-border-strong) / <alpha-value>)',
        },
        wicket: {
          DEFAULT: 'rgb(var(--color-wicket) / <alpha-value>)',
          soft: 'rgb(var(--color-wicket-soft) / <alpha-value>)',
          ink: 'rgb(var(--color-wicket-ink) / <alpha-value>)',
        },
        boundary: {
          DEFAULT: 'rgb(var(--color-boundary) / <alpha-value>)',
          soft: 'rgb(var(--color-boundary-soft) / <alpha-value>)',
          ink: 'rgb(var(--color-boundary-ink) / <alpha-value>)',
        },
        warning: {
          DEFAULT: 'rgb(var(--color-warning) / <alpha-value>)',
          soft: 'rgb(var(--color-warning-soft) / <alpha-value>)',
          ink: 'rgb(var(--color-warning-ink) / <alpha-value>)',
        },
        info: {
          DEFAULT: 'rgb(var(--color-info) / <alpha-value>)',
          soft: 'rgb(var(--color-info-soft) / <alpha-value>)',
          ink: 'rgb(var(--color-info-ink) / <alpha-value>)',
        },
        // Preserved broadcast-dark brand tokens for the signature photographic stadium hero & dark emblem
        limeAccent: '#C5FF45',
        wicketRed: '#EF4444',
      },
      boxShadow: {
        card: 'var(--shadow-card)',
        popover: 'var(--shadow-popover)',
        hero: 'var(--shadow-hero)',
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
