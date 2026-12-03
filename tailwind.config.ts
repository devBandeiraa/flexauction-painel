import type { Config } from 'tailwindcss';
import tailwindcssAnimate from 'tailwindcss-animate';
import plugin from 'tailwindcss/plugin';

/**
 * Variante `painel:` — a classe só vale dentro de `[data-area="painel"]`
 * (`app/admin/layout.tsx`). É como os componentes compartilhados com a Central
 * (`components/ui`, o sino) ganham a aparência do Painel: as classes de hoje
 * ficam como estão, e as do Painel vêm ao lado com um seletor a mais, que vence
 * pela especificidade só onde o atributo existe. Fora do Painel nada muda.
 */
const variantePainel = plugin(({ addVariant }) => {
  addVariant('painel', '[data-area="painel"] &');
});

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
        danger: { DEFAULT: 'var(--danger-fg)', bg: 'var(--danger-bg)' },
        info: { DEFAULT: 'var(--info-fg)', bg: 'var(--info-bg)' },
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
          DEFAULT: 'hsl(var(--surface-hsl) / <alpha-value>)',
          sunken: 'hsl(var(--surface-sunken) / <alpha-value>)',
        },
        bg: 'hsl(var(--bg-hsl) / <alpha-value>)',
        /**
         * Tokens do Painel (`app/admin/tokens.css`), um para um: a classe
         * `bg-fx-surface` é `var(--surface)`. Só existem dentro de
         * `[data-area='painel']`; fora dele a variável não está definida.
         * Sem `<alpha-value>`: os tokens são hex, e opacidade nova vira token.
         */
        fx: {
          'brand-navy': 'var(--brand-navy)',
          'brand-blue': 'var(--brand-blue)',
          'brand-magenta': 'var(--brand-magenta)',
          'brand-magenta-strong': 'var(--brand-magenta-strong)',
          'brand-orange': 'var(--brand-orange)',
          'brand-coral': 'var(--brand-coral)',
          'brand-magenta-soft': 'var(--brand-magenta-soft)',
          'brand-blue-soft': 'var(--brand-blue-soft)',
          'brand-orange-soft': 'var(--brand-orange-soft)',
          bg: 'var(--bg)',
          surface: 'var(--surface)',
          'surface-hover': 'var(--surface-hover)',
          border: 'var(--border)',
          'border-strong': 'var(--border-strong)',
          'text-1': 'var(--text-1)',
          'text-2': 'var(--text-2)',
          'text-3': 'var(--text-3)',
          'sidebar-bg': 'var(--sidebar-bg)',
          'sidebar-active': 'var(--sidebar-active)',
          'sidebar-divider': 'var(--sidebar-divider)',
          'sidebar-text': 'var(--sidebar-text)',
          ok: 'var(--ok)',
          'ok-soft': 'var(--ok-soft)',
          'ok-strong': 'var(--ok-strong)',
          warn: 'var(--warn)',
          'warn-soft': 'var(--warn-soft)',
          'warn-strong': 'var(--warn-strong)',
          danger: 'var(--danger)',
          'danger-soft': 'var(--danger-soft)',
          'danger-strong': 'var(--danger-strong)',
          info: 'var(--info)',
          'info-soft': 'var(--info-soft)',
          'info-strong': 'var(--info-strong)',
        },
      },
      backgroundImage: {
        'fx-gradient': 'var(--brand-gradient)',
        'fx-gradient-v': 'var(--brand-gradient-v)',
      },
      borderRadius: {
        lg: 'var(--radius)',
        md: 'calc(var(--radius) - 4px)',
        sm: 'calc(var(--radius) - 6px)',
        'fx-sm': 'var(--radius-sm)',
        'fx-md': 'var(--radius-md)',
        'fx-lg': 'var(--radius-lg)',
        'fx-pill': 'var(--radius-pill)',
      },
      fontFamily: {
        sans: ['var(--font-sans)', 'system-ui', 'sans-serif'],
        display: ['var(--font-display)', 'var(--font-sans)', 'sans-serif'],
        mono: ['var(--font-mono)', 'ui-monospace', 'monospace'],
      },
      boxShadow: {
        card: '0 1px 2px rgba(16, 24, 40, 0.04), 0 8px 24px rgba(16, 24, 40, 0.06)',
        float: '0 24px 64px rgba(16, 24, 40, 0.12)',
        'fx-card': 'var(--shadow-card)',
        'fx-elevated': 'var(--shadow-elevated)',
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
  plugins: [tailwindcssAnimate, variantePainel],
};

export default config;
