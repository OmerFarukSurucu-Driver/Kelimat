import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { kelimatApiPlugin } from './server/kelimatApiPlugin';

export default defineConfig({
  plugins: [react(), tailwindcss(), kelimatApiPlugin()],
});
