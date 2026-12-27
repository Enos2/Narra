// File: frontend/src/apiBase.js
// The one place that decides which server the app talks to (no trailing /api).
export const NARRA_API = (
  import.meta.env.VITE_API_URL ||
  (import.meta.env.DEV ? "http://localhost:10000" : "https://narra-q4p4.onrender.com")
).replace(/\/api\/?$/, "");
