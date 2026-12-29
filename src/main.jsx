import { createRoot } from 'react-dom/client'
import './index.css'
import './responsive.css'
import App from './App.jsx'

// StrictMode kaldırıldı: Firestore'un experimentalForceLongPolling modu
// ile React StrictMode'un double-invoke davranışı çakışıyor.
// Bu "ID: ca9 / b815" assertion hatasına yol açıyordu.
createRoot(document.getElementById('root')).render(<App />)