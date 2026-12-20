import { defineConfig } from 'vitest/config';
import { VitePWA } from 'vite-plugin-pwa';

const INK = '#0a0c11';

// Relative base so the build works from any path (GitHub Pages project sites, local files, etc).
export default defineConfig({
  base: './',
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
  plugins: [
    VitePWA({
      // A new version is offered with a toast; the app never reloads on its own in the middle of a session.
      registerType: 'prompt',
      manifest: {
        name: 'Blindr · Blindfold chess trainer',
        short_name: 'Blindr',
        description: 'Train step by step to win a three-board blindfold simul: voice drills, puzzles and blindfold games. Works offline.',
        lang: 'en',
        dir: 'ltr',
        start_url: './',
        scope: './',
        display: 'standalone',
        orientation: 'any',
        background_color: INK,
        theme_color: INK,
        categories: ['games', 'education', 'sports'],
        launch_handler: { client_mode: 'navigate-existing' },
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        shortcuts: [
          { name: 'Continue the path', short_name: 'Path', url: './#/path', icons: [{ src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' }] },
          { name: 'Practice', short_name: 'Practice', url: './#/practice', icons: [{ src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' }] },
          { name: 'Progress', short_name: 'Progress', url: './#/progress', icons: [{ src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' }] },
        ],
        screenshots: [
          { src: 'screenshots/phone-path.png', sizes: '780x1688', type: 'image/png', form_factor: 'narrow', label: 'Your path to a blindfold simul' },
          { src: 'screenshots/phone-session.png', sizes: '780x1688', type: 'image/png', form_factor: 'narrow', label: 'A voice drill' },
          { src: 'screenshots/laptop-practice.png', sizes: '1440x900', type: 'image/png', form_factor: 'wide', label: 'Practice on a laptop' },
        ],
      },
      includeManifestIcons: false,
      workbox: {
        // Everything the app needs offline. Launch screens and store screenshots are fetched on demand.
        globPatterns: ['**/*.{js,css,html,woff2}', 'icons/*.{png,svg}'],
        globIgnores: ['splash/**', 'screenshots/**', 'sw-takeover.js'],
        // Lets installs of the first version move to this one without a manual restart.
        importScripts: ['sw-takeover.js'],
        // A single-page app with hash routes: only index.html is ever navigated to.
        navigateFallback: null,
        ignoreURLParametersMatching: [/^utm_/, /^fbclid$/, /^source$/],
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  test: {
    include: ['tests/**/*.test.ts'],
  },
});
