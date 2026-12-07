import Constants from 'expo-constants';

const extra = Constants.expoConfig?.extra;
if (typeof extra?.apiBaseUrl !== 'string' || typeof extra?.appVariant !== 'string') {
  throw new Error('Missing Here app configuration. Start the app through Expo.');
}

export const appConfig = Object.freeze({
  apiBaseUrl: extra.apiBaseUrl,
  variant: extra.appVariant,
  supabaseUrl: String(extra.supabaseUrl ?? ''),
  supabaseKey: String(extra.supabaseKey ?? ''),
});
