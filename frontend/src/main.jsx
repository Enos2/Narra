// File: frontend/src/main.jsx
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './theme.css'
import App from './App.jsx'
import './brand.css'
import './light.generated.css'
import AnnouncementBanner from './components/AnnouncementBanner.jsx'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
    <AnnouncementBanner />
  </StrictMode>,
)

// ═══ END OF FILE: frontend/src/main.jsx ═══