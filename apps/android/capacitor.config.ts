import type { CapacitorConfig } from '@capacitor/cli';

const flavor = process.env.ANDROID_FLAVOR ?? 'nexusHr';
const isPos = flavor === 'cutepetsPos';

const appId = isPos ? 'com.petshophanoi.pos' : 'com.petshophanoi.hr';
const appName = isPos ? 'Cutepets POS' : 'Cutepets HR';
const serverUrl = isPos ? 'https://app.petshophanoi.com' : 'https://hr.petshophanoi.com';
const allowedHost = isPos ? 'app.petshophanoi.com' : 'hr.petshophanoi.com';
const userAgentProduct = isPos ? 'CutepetsPosApp' : 'NexusECMApp';
const versionName = process.env.APP_VERSION_NAME ?? '1.0.0';
const versionCode = process.env.APP_VERSION_CODE ?? '1';

const config: CapacitorConfig = {
  appId,
  appName,
  webDir: 'www-fallback',
  server: {
    url: serverUrl,
    cleartext: false,
    androidScheme: 'https',
    allowNavigation: [allowedHost],
    errorPath: 'offline.html',
  },
  android: {
    appendUserAgent: `${userAgentProduct}/${versionName} (${versionCode})`,
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: false,
    backgroundColor: '#1D1D1F',
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 1200,
      launchAutoHide: true,
      launchFadeOutDuration: 250,
      backgroundColor: '#1D1D1F',
      androidScaleType: 'CENTER_INSIDE',
      showSpinner: false,
    },
  },
};

export default config;
