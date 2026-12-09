const v = (name) => `rgb(var(--${name}) / <alpha-value>)`;
/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: { sans: ['"Inter Variable"', 'Inter', '-apple-system', 'BlinkMacSystemFont', 'system-ui', 'sans-serif'] },
      colors: {
        bg: v('bg'),
        panel: v('panel'),
        elev: v('elev'),
        line: v('line'),
        ink: v('ink'),
        muted: v('muted'),
        subtle: v('subtle'),
        accent: v('accent'),
        'accent-soft': v('accent-soft'),
        'accent-ink': v('accent-ink'),
        danger: v('danger'),
        warn: v('warn'),
        ok: v('ok'),
        hover: v('hover'),
      },
      boxShadow: {
        card: '0 1px 2px rgb(16 24 40 / 0.04), 0 1px 3px rgb(16 24 40 / 0.06)',
        pop: '0 12px 32px -8px rgb(16 24 40 / 0.22), 0 4px 8px -4px rgb(16 24 40 / 0.08)',
      },
      borderRadius: { xl: '12px', '2xl': '16px' },
      keyframes: {
        in: { from: { opacity: 0, transform: 'translateY(4px) scale(0.99)' }, to: { opacity: 1, transform: 'none' } },
        fade: { from: { opacity: 0 }, to: { opacity: 1 } },
      },
      animation: { in: 'in 160ms cubic-bezier(.2,.8,.2,1)', fade: 'fade 120ms ease-out' },
    },
  },
  plugins: [],
};
