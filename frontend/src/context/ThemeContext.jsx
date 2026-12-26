/* eslint-disable no-unused-vars */
/* eslint-disable no-empty */
/* eslint-disable react-refresh/only-export-components */
/**
 * File: frontend/src/context/ThemeContext.jsx
 * Project: Narra
 * STATUS: Brand refresh — default visual theme
 * PURPOSE: Keep the existing user-selectable theme system while making the
 * Narra charcoal and electric-orange identity the first-run default.
 * DETAILED EXPLANATION:
 * Existing saved preferences and custom themes are preserved. Only the
 * default preset and the Ember preset's brand values are updated.
 */

import React, { createContext, useContext, useEffect, useState } from 'react';

export const ThemeContext = createContext(null);

export const THEME_PRESETS = [
  { id: 'crimson', label: 'Crimson', bg: '#111110', accent: '#8b0000', accentLight: '#cc0000' },
  { id: 'cyan', label: 'Cyber Cyan', bg: '#111110', accent: '#00d7df', accentLight: '#72f4f4' },
  { id: 'orange', label: 'Ember', bg: '#111110', accent: '#ff5a1f', accentLight: '#ff8a5e' },
  { id: 'forest', label: 'Forest', bg: '#111110', accent: '#2d8a52', accentLight: '#69d89a' },
  { id: 'shadow', label: 'Shadow', bg: '#111110', accent: '#8056c9', accentLight: '#b49ae8' },
  { id: 'cobalt', label: 'Cobalt', bg: '#111110', accent: '#356be8', accentLight: '#83a8ff' },
  { id: 'indigo', label: 'Indigo', bg: '#111110', accent: '#818cf8', accentLight: '#a5b4fc' },
  { id: 'ghost', label: 'Ghost', bg: '#111110', accent: '#f3f0e9', accentLight: '#ffffff' },
  { id: 'lime', label: 'Toxic Lime', bg: '#111110', accent: '#c9e83a', accentLight: '#e4f68b' },
  { id: 'blood', label: 'Blood Moon', bg: '#120d0c', accent: '#cc0000', accentLight: '#ff5555' },
  { id: 'void', label: 'Deep Void', bg: '#100f13', accent: '#8055c7', accentLight: '#b18be9' },
  { id: 'gold', label: 'Gold', bg: '#111110', accent: '#c28a35', accentLight: '#e9bd70' },
  { id: 'rose', label: 'Rose', bg: '#111110', accent: '#cc4778', accentLight: '#f08ab0' },
  { id: 'teal', label: 'Teal', bg: '#111110', accent: '#168e8b', accentLight: '#60c7c2' },
  { id: 'custom', label: 'Custom', bg: '#111110', accent: '#ff5a1f', accentLight: '#ff8a5e' },
];

const STORAGE_KEY = 'narra_theme_v1';
const DEFAULT_THEME = THEME_PRESETS.find((theme) => theme.id === 'orange');

function hexToRgb(hex) {
  const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  return result
    ? `${parseInt(result[1], 16)}, ${parseInt(result[2], 16)}, ${parseInt(result[3], 16)}`
    : '255, 90, 31';
}

function lightenHex(hex, amount = 0.3) {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const newR = Math.min(255, Math.round(r + (255 - r) * amount));
  const newG = Math.min(255, Math.round(g + (255 - g) * amount));
  const newB = Math.min(255, Math.round(b + (255 - b) * amount));
  return `#${newR.toString(16).padStart(2, '0')}${newG.toString(16).padStart(2, '0')}${newB.toString(16).padStart(2, '0')}`;
}

export function ThemeProvider({ children }) {
  const [theme, setThemeState] = useState(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) return JSON.parse(saved);
    } catch {}
    return DEFAULT_THEME;
  });

  useEffect(() => {
    const root = document.documentElement;
    const accentLight = theme.accentLight || lightenHex(theme.accent, 0.3);

    root.style.setProperty('--theme-bg', theme.bg);
    root.style.setProperty('--theme-accent', theme.accent);
    root.style.setProperty('--theme-accent-light', accentLight);
    root.style.setProperty('--theme-accent-rgb', hexToRgb(theme.accent));
    root.style.setProperty('--theme-bg-rgb', hexToRgb(theme.bg));
    document.body.style.background = theme.bg;
  }, [theme]);

  const setTheme = (newTheme) => {
    const accentLight = newTheme.accentLight || lightenHex(newTheme.accent, 0.3);
    const full = { ...newTheme, accentLight };
    setThemeState(full);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(full));
    } catch {}
  };

  const setCustomTheme = (bg, accent) => {
    const accentLight = lightenHex(accent, 0.3);
    setTheme({ id: 'custom', label: 'Custom', bg, accent, accentLight });
  };

  return (
    <ThemeContext.Provider value={{ theme, setTheme, setCustomTheme, presets: THEME_PRESETS }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used inside <ThemeProvider>');
  return ctx;
}

// End of file
