import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

/**
 * Politique de sécurité du contenu (CSP), ajoutée aux versions compilées (web, Android, iOS, bureau).
 * Elle bloque tout script qui ne vient pas de l'appli elle-même : un contenu piégé (message, pièce jointe,
 * publication) ne peut pas exécuter de code, même si une faille d'affichage laissait passer du HTML.
 * Le script de thème placé dans index.html est autorisé par son empreinte, calculée à la compilation.
 * Pas en développement : le serveur Vite injecte ses propres scripts.
 */
function contentSecurityPolicy(): Plugin {
  return {
    name: 'glimium-csp',
    apply: 'build',
    transformIndexHtml(html) {
      const hashes = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(
        (m) => `'sha256-${createHash('sha256').update(m[1]!).digest('base64')}'`,
      );
      const csp = [
        "default-src 'self'",
        `script-src 'self' 'wasm-unsafe-eval' ${hashes.join(' ')}`,
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob: https: http:",
        "media-src 'self' data: blob: https: http:",
        "font-src 'self' data:",
        // Relais (wss), Blossom et services (https), partage sur le réseau local (http/ws), appli bureau (ipc).
        "connect-src 'self' https: wss: http: ws: data: blob: ipc: http://ipc.localhost",
        "worker-src 'self' blob:",
        "manifest-src 'self'",
        "frame-src 'none'",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'none'",
      ].join('; ');
      return html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${csp}" />`);
    },
  };
}

const pkgVersion = JSON.parse(readFileSync(fileURLToPath(new URL('./package.json', import.meta.url)), 'utf8')).version as string;

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(pkgVersion),
  },
  plugins: [
    contentSecurityPolicy(),
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['manifest.webmanifest', 'sw-custom.js'],
      manifest: false,
      workbox: {
        importScripts: ['/sw-custom.js'],
        // Le modèle d’analyse d’images (~3,5 Mo) doit marcher hors ligne.
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        globPatterns: ['**/*.{js,css,html,ico,svg,png,webp,ogg,woff2,webmanifest}'],
        navigateFallback: '/index.html',
        runtimeCaching: [
          {
            urlPattern: ({ request }) => request.destination === 'image',
            handler: 'CacheFirst',
            options: {
              cacheName: 'glimium-img',
              expiration: { maxEntries: 80, maxAgeSeconds: 7 * 86400 },
            },
          },
        ],
      },
    }),
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    port: 5173,
    host: true,
  },
  worker: {
    format: 'es',
  },
});
