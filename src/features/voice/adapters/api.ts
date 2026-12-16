import { abortError, HttpFailure, type Api, type Clock, type Event } from '../core/types.ts';

export function createVoiceApi(clock: Clock): Api {
  return async (credentials, path, body, options = {}) => {
    const controller = new AbortController(); const abort = () => controller.abort();
    if (options.signal?.aborted) throw abortError();
    options.signal?.addEventListener('abort', abort, {once: true});
    const cancelTimeout = clock.after(options.timeout ?? 15_000, abort);
    try {
      const response = await fetch(credentials.base + path, {
        method: body === undefined ? 'GET' : 'POST', signal: controller.signal,
        headers: {Authorization: `Bearer ${credentials.token}`, 'Content-Type': 'application/json',
          ...(credentials.callId && (path.includes('/context') || path.includes('/delegate')) ? {'x-here-voice-call': credentials.callId} : {})},
        ...(body === undefined ? {} : {body: JSON.stringify(body)}),
      });
      const raw = await response.text();
      if (raw.length > 1_000_000) throw new Error('서버 응답이 너무 커요.');
      if (!response.ok && !response.headers.get('content-type')?.includes('json')) {
        throw new HttpFailure('서버가 이 음성 연결 방식을 지원하지 않아요.', response.status);
      }
      const value = JSON.parse(raw) as Event;
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('서버 응답을 확인하지 못했어요.');
      if (!response.ok) throw new HttpFailure(typeof value.error === 'string' ? value.error : '음성 요청을 처리하지 못했어요.', response.status);
      return value;
    } finally { cancelTimeout(); options.signal?.removeEventListener('abort', abort); }
  };
}
