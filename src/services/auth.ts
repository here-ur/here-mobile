import './auth-crypto';
import { AppState } from 'react-native';
import { createClient } from '@supabase/supabase-js';
import { getRandomBytesAsync } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import * as SQLite from 'expo-sqlite';
import { appConfig } from '../config';

let opening: Promise<SQLite.SQLiteDatabase> | undefined;
function vault() {
  return opening ??= (async () => {
    const keyName = `here.auth-key.${appConfig.variant}`;
    let key = await SecureStore.getItemAsync(keyName);
    if (!key) {
      const bytes = await getRandomBytesAsync(32);
      key = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
      await SecureStore.setItemAsync(keyName, key, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
    }
    if (!/^[a-f0-9]{64}$/.test(key)) throw new Error('인증 저장소 키를 확인하지 못했어요.');
    const db = await SQLite.openDatabaseAsync(`auth-${appConfig.variant}.db`);
    await db.execAsync(`PRAGMA key = "x'${key}'";`);
    const cipher = await db.getFirstAsync<Record<string, unknown>>('PRAGMA cipher_version');
    if (!cipher || !Object.values(cipher).some(Boolean)) {
      await db.closeAsync();
      throw new Error('암호화 저장소가 준비되지 않았어요. 앱을 다시 빌드해 주세요.');
    }
    await db.execAsync('CREATE TABLE IF NOT EXISTS auth (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    return db;
  })().catch(error => { opening = undefined; throw error; });
}

const storage = {
  async getItem(key: string) { return (await (await vault()).getFirstAsync<{value: string}>('SELECT value FROM auth WHERE key = ?', key))?.value ?? null; },
  async setItem(key: string, value: string) { await (await vault()).runAsync('INSERT OR REPLACE INTO auth (key, value) VALUES (?, ?)', key, value); },
  async removeItem(key: string) { await (await vault()).runAsync('DELETE FROM auth WHERE key = ?', key); },
};

export const auth = appConfig.supabaseUrl && appConfig.supabaseKey ? createClient(appConfig.supabaseUrl, appConfig.supabaseKey, {
  auth: { flowType: 'pkce', storage, autoRefreshToken: true, persistSession: true, detectSessionInUrl: false },
}) : null;

AppState.addEventListener('change', state => {
  if (state === 'active') auth?.auth.startAutoRefresh();
  else auth?.auth.stopAutoRefresh();
});

export async function api(path: string, token: string, body?: unknown) {
  const response = await fetch(`${appConfig.apiBaseUrl}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(15000),
  });
  const value = await response.json();
  if (!response.ok) throw new Error(typeof value.error === 'string' ? value.error : '서버 연결을 확인해 주세요.');
  return value;
}
