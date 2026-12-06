import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  // Nouvelle appli : installable à côté de Catacombium. Comptes repris via les 12 mots.
  appId: 'app.glimium',
  appName: 'Glimium',
  webDir: 'dist',
  android: {
    // HTTP dans une page HTTPS : uniquement en debug (sinon un média http:// vole l’IP).
    allowMixedContent: process.env.GLIMIUM_RELEASE !== '1',
    captureInput: true,
    // Inspection USB de la WebView : OFF dès qu’on fabrique une release.
    webContentsDebuggingEnabled: process.env.GLIMIUM_RELEASE !== '1',
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 800,
      backgroundColor: '#1A1C22',
      showSpinner: false,
    },
    StatusBar: {
      style: 'DARK',
      backgroundColor: '#1A1C22',
    },
    Camera: {
      presentationStyle: 'fullscreen',
    },
    // Désactivé : CapacitorHttp détourne fetch() vers HttpURLConnection Java qui ignore
    // ProxyController (Orbot/Tor en mode fantôme) → fuite IP/DNS. Nginx sert les headers CORS.
    CapacitorHttp: {
      enabled: false,
    },
  },
};

export default config;
