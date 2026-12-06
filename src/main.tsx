import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';

// Locally bundled full-weight English & Bangla fonts (zero external font latency, works offline & in PDF export)
import '@fontsource/dm-sans/latin-400.css';
import '@fontsource/dm-sans/latin-500.css';
import '@fontsource/dm-sans/latin-600.css';
import '@fontsource/dm-sans/latin-700.css';
import '@fontsource/dm-sans/latin-800.css';
import '@fontsource/hind-siliguri/bengali-400.css';
import '@fontsource/hind-siliguri/bengali-500.css';
import '@fontsource/hind-siliguri/bengali-600.css';
import '@fontsource/hind-siliguri/bengali-700.css';
import '@fontsource/noto-serif-bengali/bengali-400.css';
import '@fontsource/noto-serif-bengali/bengali-500.css';
import '@fontsource/noto-serif-bengali/bengali-600.css';
import '@fontsource/noto-serif-bengali/bengali-700.css';
import '@fontsource/jetbrains-mono/latin-400.css';
import '@fontsource/jetbrains-mono/latin-500.css';
import '@fontsource/jetbrains-mono/latin-600.css';
import '@fontsource/jetbrains-mono/latin-700.css';

import App from './App.tsx';
import './index.css';

registerSW({immediate: true});

createRoot(document.getElementById('root')!).render(<App />);
