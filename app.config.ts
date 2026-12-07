import type { ExpoConfig } from 'expo/config';

const variant = process.env.APP_VARIANT ?? 'development';
if (!['development', 'preview', 'production'].includes(variant)) {
  throw new Error(`Unknown APP_VARIANT: ${variant}`);
}

const production = variant === 'production';
// Development identifiers are provisional. Set the registered ID before store builds.
const baseIdentifier = process.env.APP_IDENTIFIER ?? 'com.hereur.here';
if (production && !process.env.APP_IDENTIFIER) {
  throw new Error('Set APP_IDENTIFIER to the registered bundle identifier for production.');
}

const identifier = production ? baseIdentifier : `${baseIdentifier}.${variant === 'development' ? 'dev' : 'preview'}`;
const apiBaseUrl = process.env.HERE_API_BASE_URL
  ?? (production ? 'https://here-prod.vercel.app' : 'https://here-dev.vercel.app');
const apiUrl = new URL(apiBaseUrl);
if (!['https:', 'http:'].includes(apiUrl.protocol) || apiUrl.username || apiUrl.password || apiUrl.search || apiUrl.hash) {
  throw new Error('HERE_API_BASE_URL must be an HTTP(S) URL without credentials, query, or fragment.');
}
if (production && apiUrl.protocol !== 'https:') {
  throw new Error('Production requires an HTTPS API URL.');
}

const config: ExpoConfig = {
  name: production ? 'Here' : `Here ${variant === 'development' ? 'Dev' : 'Preview'}`,
  slug: 'here-mobile',
  version: '0.1.0',
  orientation: 'portrait',
  userInterfaceStyle: 'light',
  // Template icon until the final store icon is supplied.
  icon: './assets/icon.png',
  scheme: production ? 'here' : `here-${variant === 'development' ? 'dev' : 'preview'}`,
  ios: {
    bundleIdentifier: identifier,
    supportsTablet: false,
    infoPlist: {
      // SDK 58's template declares @objc(SceneDelegate), so the runtime name
      // has no Swift module prefix. Keep this until the template is corrected.
      UIApplicationSceneManifest: {
        UIApplicationSupportsMultipleScenes: false,
        UISceneConfigurations: {
          UIWindowSceneSessionRoleApplication: [{
            UISceneConfigurationName: 'Default Configuration',
            UISceneDelegateClassName: 'SceneDelegate',
          }],
        },
      },
    },
  },
  android: { package: identifier },
  plugins: [
    'expo-router',
    ['expo-splash-screen', {
      backgroundColor: '#F7F5EF',
      image: './assets/cat.png',
      imageWidth: 180,
    }],
  ],
  experiments: { typedRoutes: true },
  // App config is public. Never put provider keys or server secrets in extra.
  extra: { appVariant: variant, apiBaseUrl: apiBaseUrl.replace(/\/+$/, '') },
};

export default config;
