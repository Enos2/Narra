/**
 * File: frontend/src/components/ModeSwitch.jsx
 * Purpose: Dark / Light switch. Dark is the default; the choice is remembered.
 */

import { useSyncExternalStore } from "react";

const KEY = "narra_mode";
const EVENT = "narra-mode";

const current = () => document.documentElement.dataset.mode || "dark";
const apply = (mode) => {
  document.documentElement.dataset.mode = mode;
};

try {
  apply(localStorage.getItem(KEY) === "light" ? "light" : "dark");
} catch {
  apply("dark");
}

const subscribe = (notify) => {
  window.addEventListener(EVENT, notify);
  return () => window.removeEventListener(EVENT, notify);
};

export default function ModeSwitch() {
  const mode = useSyncExternalStore(subscribe, current);
  const next = mode === "dark" ? "light" : "dark";

  const toggle = () => {
    apply(next);
    try {
      localStorage.setItem(KEY, next);
    } catch {
      /* storage blocked: the choice lasts for this visit */
    }
    window.dispatchEvent(new Event(EVENT));
  };

  return (
    <button type="button" className="nv-btn" onClick={toggle} aria-label={`Switch to ${next} mode`}>
      {mode === "dark" ? "Light" : "Dark"}
    </button>
  );
}

// ═══ END OF FILE: frontend/src/components/ModeSwitch.jsx ═══
