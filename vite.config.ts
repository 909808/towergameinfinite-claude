import { defineConfig } from 'vite';

export default defineConfig({
  // The Mac app (Tauri) loads the game from a fixed address in development.
  server: { port: 5173, strictPort: true },
  clearScreen: false,
  // The Mac app uses Safari's engine (WebKit) from macOS 12 onward.
  build: { target: ['es2022', 'safari15'] },
});
