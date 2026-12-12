import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import sqlocal from 'sqlocal/vite';

// The same frontend runs in two hosts:
//   npm run dev      -> browser, SQLite in OPFS via sqlocal (also what Playwright tests)
//   npm run desktop  -> Tauri window, SQLite file in the OS app-data folder via Rust
export default defineConfig({
  plugins: [react(), tailwindcss(), sqlocal()],
  clearScreen: false,
  server: { port: 5173, strictPort: true },
  envPrefix: ['VITE_', 'TAURI_ENV_'],
  build: { target: 'es2022' },
});
