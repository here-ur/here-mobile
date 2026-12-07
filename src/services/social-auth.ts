import * as WebBrowser from 'expo-web-browser';
import { auth } from './auth';
import { appConfig } from '../config';

export const authRedirect = `${appConfig.variant === 'production' ? 'here' : appConfig.variant === 'preview' ? 'here-preview' : 'here-dev'}://auth/callback`;
let completing: {code: string; task: Promise<void>} | undefined;
let opening = false;
export function completeSocialSignIn(input: string): Promise<void> {
  const url = new URL(input), expected = new URL(authRedirect);
  if (url.protocol !== expected.protocol || url.host !== expected.host || url.pathname !== expected.pathname) return Promise.reject(new Error('로그인 복귀 주소를 확인하지 못했어요.'));
  if (url.searchParams.has('error')) return Promise.reject(new Error('카카오 로그인을 완료하지 못했어요. 다시 시도해 주세요.'));
  const code = url.searchParams.get('code'), flowId = url.searchParams.get('flow_id');
  if (!auth || !code || url.searchParams.getAll('code').length !== 1) return Promise.reject(new Error('로그인 인증 정보가 없어요. 다시 시도해 주세요.'));
  if (completing?.code === code) return completing.task;
  const client = auth;
  const task = (async () => {
    const {data, error} = await client.auth.exchangeCodeForSession(code, flowId ? {flowId} : undefined);
    if (error || !data.session) throw new Error('로그인을 완료하지 못했어요. 앱에서 다시 시도해 주세요.');
  })();
  completing = {code, task}; return task;
}
export async function signInWithKakao() {
  if (!auth || opening) return false;
  opening = true;
  try {
    const settings = await fetch(`${appConfig.supabaseUrl}/auth/v1/settings`, {headers: {apikey: appConfig.supabaseKey}, signal: AbortSignal.timeout(8000)});
    if (!settings.ok || (await settings.json()).external?.kakao !== true) throw new Error('카카오 로그인 연결을 확인하지 못했어요.');
    const {data, error} = await auth.auth.signInWithOAuth({provider: 'kakao', options: {
      redirectTo: authRedirect, skipBrowserRedirect: true,
      queryParams: {scope: 'profile_nickname profile_image'},
    }});
    if (error || !data.url) throw new Error('카카오 로그인에 연결하지 못했어요.');
    const result = await WebBrowser.openAuthSessionAsync(data.url, authRedirect);
    if (result.type !== 'success') return false;
    await completeSocialSignIn(result.url); return true;
  } finally { opening = false; }
}
