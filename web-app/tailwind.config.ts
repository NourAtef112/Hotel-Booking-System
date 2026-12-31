import type { Config } from 'tailwindcss'

/** A colour that changes with the theme: its RGB channels are set in src/index.css. */
const themed = (name: string) => `rgb(var(--${name}) / <alpha-value>)`

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        // "white" is the foreground: white in dark mode, near-black in light mode, at every opacity.
        // For white that must stay white (text on a solid red button) see index.css.
        white: themed('ink'),
        panel: themed('panel'),
        // The pale shades used for text on dark: a dark shade of the same colour in light mode.
        red: { 200: themed('red-200'), 300: themed('red-300'), 400: themed('red-400') },
        orange: { 300: themed('orange-300') },
        amber: { 300: themed('amber-300'), 400: themed('amber-400') },
        emerald: { 300: themed('emerald-300'), 400: themed('emerald-400') },
        sky: { 300: themed('sky-300'), 400: themed('sky-400') },
        blue: { 400: themed('blue-400') },
        purple: { 400: themed('purple-400') },
        rose: { 300: themed('rose-300'), 400: themed('rose-400') },
        primary: '#B30000',
        'primary-dark': '#8B0000',
        'primary-glow': 'rgba(179,0,0,0.25)',
        surface: 'rgba(255,255,255,0.04)',
        'surface-hover': 'rgba(255,255,255,0.07)',
        border: 'rgba(255,255,255,0.07)',
      },
      backgroundImage: {
        'radial-red': 'radial-gradient(ellipse 60% 40% at 70% 10%, rgba(179,0,0,0.18) 0%, transparent 70%)',
        'radial-subtle': 'radial-gradient(ellipse 80% 60% at 20% 80%, rgba(179,0,0,0.07) 0%, transparent 70%)',
      },
      boxShadow: {
        'glow-red': '0 0 40px rgba(179,0,0,0.3)',
        'glow-sm': '0 0 20px rgba(179,0,0,0.15)',
        glass: '0 8px 32px rgba(0,0,0,0.4)',
        float: '0 20px 40px rgba(0,0,0,0.5)',
      },
      animation: {
        'slide-up':   'slideUp 0.55s cubic-bezier(0.16,1,0.3,1) both',
        'slide-up-fast': 'slideUpFast 0.4s cubic-bezier(0.16,1,0.3,1) both',
        'fade-in':    'fadeIn 0.4s ease-out both',
        'glow-pulse': 'glowPulse 2s ease-in-out infinite',
        'shimmer':    'shimmerSlide 3s linear infinite',
      },
    },
  },
  plugins: [],
} satisfies Config
