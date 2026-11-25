import type { Config } from 'tailwindcss';
import tailwindcssAnimate from 'tailwindcss-animate';

/**
 * Tokens herdados da landing (`landing-page/tailwind.config.ts`) para manter a
 * identidade da marca. A diferença e o raio: telas de gestao sao densas em
 * dados, entao `--radius` e menor que o da landing (ver D-009).
 */
const config: Config = {
  content: [
    './app/**/*.{ts,tsx}',
    './components/**/*.{ts,tsx}',
    './lib/**/*.{ts,tsx}',
  ],
  theme: {
    container: {
      center: true,
      padding: '1.5rem',
      screens: { '2xl': '1280px' },
    },
    extend: {
      colors: {
        border: 'hsl(var(--line) / <alpha-value>)',
        coral: {
          DEFAULT: 'hsl(var(--coral) / <alpha-value>)',
          deep: 'hsl(var(--coral-deep) / <alpha-value>)',
          text: 'hsl(var(--coral-text) / <alpha-value>)',
          light: 'hsl(var(--coral-light) / <alpha-value>)',
        },
        accent: 'hsl(var(--accent) / <alpha-value>)',
        navy: {
          DEFAULT: 'hsl(var(--navy) / <alpha-value>)',
          deep: 'hsl(var(--navy-deep) / <alpha-value>)',
        },
        brand: {
          '50': 'hsl(var(--brand-50) / <alpha-value>)',
        },
        success: { DEFAULT: 'var(--success)', bg: 'var(--success-bg)' },
        warning: { DEFAULT: 'var(--warning)', bg: 'var(--warning-bg)' },
        danger: { DEFAULT: 'var(--danger)', bg: 'var(--danger-bg)' },
        info: { DEFAULT: 'var(--info)', bg: 'var(--info-bg)' },
        ink: {
          DEFAULT: 'hsl(var(--ink) / <alpha-value>)',
          soft: 'hsl(var(--ink-soft) / <alpha-value>)',
        },
        muted: 'hsl(var(--muted-text) / <alpha-value>)',
        line: {
          DEFAULT: 'hsl(var(--line) / <alpha-value>)',
          strong: 'hsl(var(--line-strong) / <alpha-value>)',
        },
        surface: {
          DEFAULT: 'hsl(var(--surface) / <alpha-value>)',
          sunken: 'hsl(var(--surface-sunken) / <alpha-value>)',
        },
        bg: 'hsl(var(--bg) / <alpha-value>)',
      },
      borderRadius: {
        lg: 'var(--radius)',
        md: 'calc(var(--radius) - 4px)',
        sm: 'calc(var(--radius) - 6px)',
      },
      fontFamily: {
        sans: ['var(--font-sans)', 'system-ui', 'sans-serif'],
        display: ['var(--font-display)', 'var(--font-sans)', 'sans-serif'],
        mono: ['var(--font-mono)', 'ui-monospace', 'monospace'],
      },
      boxShadow: {
        card: '0 1px 2px rgba(16, 24, 40, 0.04), 0 8px 24px rgba(16, 24, 40, 0.06)',
        float: '0 24px 64px rgba(16, 24, 40, 0.12)',
      },
      keyframes: {
        'fade-up': {
          from: { opacity: '0', transform: 'translateY(8px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        // Barra de progresso indeterminada: o servidor nao informa
        // porcentagem de upload, entao o movimento diz "em andamento" sem
        // inventar numero. So o transform anima, dentro de um pai com
        // overflow-hidden.
        desliza: {
          '0%': { transform: 'translateX(-100%)' },
          '100%': { transform: 'translateX(300%)' },
        },
      },
      animation: {
        'fade-up': 'fade-up 0.28s cubic-bezier(0.22, 1, 0.36, 1) both',
        desliza: 'desliza 1.15s cubic-bezier(0.65, 0, 0.35, 1) infinite',
      },
    },
  },
  plugins: [tailwindcssAnimate],
};

export default config;
