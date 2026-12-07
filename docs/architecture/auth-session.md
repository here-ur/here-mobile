# 인증과 세션

상위 문서: [핵심 흐름](README.md). 아래는 구현 전 설계안이다.

## 소유권과 진입

AuthCoordinator 하나가 Supabase 클라이언트·토큰 저장·갱신·계정 전환을 관리한다.
화면과 개별 API에서 별도의 클라이언트나 refresh 타이머를 만들지 않는다.

```mermaid
flowchart TD
  Boot[앱 시작] --> Restore[로컬 인증 복원]
  Restore -->|세션 없음| Login[로그인]
  Restore -->|세션 있음| Verify[사용자와 회원 상태 확인]
  Verify -->|일시적 오류| Retry[세션 보존·재시도 화면]
  Verify -->|인증 복구 불가| Login
  Verify -->|가입 미완료| Signup[가입 마무리]
  Verify -->|탈퇴 관련 상태| Withdraw[탈퇴 상태 안내]
  Verify -->|유효 회원| Consent[동의·온보딩 확인]
  Consent --> Ready[홈 진입]
```

`getSession()`의 로컬 데이터만으로 회원 권한을 확정하지 않는다. 서버의 사용자 검증과 회원 상태가 필요하다.
현재 웹의 `src/lib/session-entry.ts` 진입 분기를 모바일용 서비스로 재구성한다.
가입 완료 RPC 등은 기존 회원 규칙을 사용하고 UI 코드만 옮긴다.

| 사건 | 처리 |
| --- | --- |
| 접근 토큰 만료 | 동일한 갱신 작업을 기다린 뒤 안전한 요청만 재실행 |
| 갱신 토큰 무효 확정 | 로컬 세션 정리 후 로그인으로 이동 |
| 네트워크 오류·429·503 | 세션 유지, 재시도 가능 상태 표시 |
| 403 | 가입·탈퇴·동의 등 원인별 처리; 일괄 로그아웃 금지 |
| 인증은 됐지만 가입 미완료 | 대화 API 접근 차단, 가입 흐름 진입 |
| 탈퇴 유예·탈퇴 완료 | 기존 정책에 맞는 전용 화면, 대화 진입 금지 |

토큰 갱신은 single-flight로 직렬화한다. 401 뒤 무조건 모든 POST를 재실행하지 않는다.
특히 현재 `/api/chat`, `/api/live`의 응답 유실은 작업 발생 여부를 확인한 뒤 처리한다.
Supabase 자동 갱신용 AppState 구독은 앱에서 한 번만 등록한다.
기본 갱신 수명은 [Supabase React Native 가이드](https://supabase.com/docs/guides/auth/quickstarts/react-native)를 따르고,
백그라운드 통화는 별도의 통화 전용 인증으로 처리한다. 네이티브에 독립 refresh 루프를 만들지 않는다.

## 로컬 보관

- 인증 vault: 환경·설치별 SQLCipher DB. Supabase storage 어댑터가 세션과 PKCE verifier를 저장한다.
- 대화 DB: 환경·사용자별 별도 SQLCipher DB. 인증 vault와 계정 기록을 분리한다.
- 대화 DB 쓰기·migration은 네이티브 AccountStore 한 곳에서 수행하고 JS는 bridge로 접근한다. 인증 vault 어댑터와 동일 DB를 경쟁해서 열지 않는다. [런타임 소유권](companion-runtime.md)을 따른다.
- 각 DB의 암호화 키만 SecureStore에 저장한다. iOS는 잠금 해제 중 접근 가능한 기기 한정 저장을 기본안으로 한다.
- SQLCipher 로드 여부를 `PRAGMA cipher_version`으로 확인하고 암호화 DB임을 검증한다. 실패 시 평문 저장으로 대체하지 않는다.
- 잠금으로 저장소에 접근할 수 없는 상태는 세션 손상이나 로그아웃으로 처리하지 않는다.
- 토큰·본문·SDP·키는 로그와 분석 이벤트에 포함하지 않는다. OS 백업 제외와 재설치 초기화도 저장소 구현 범위에 포함한다.

전체 세션 JSON을 SecureStore 한 항목에 넣지 않는 이유는 플랫폼의 큰 값 저장 실패 가능성 때문이다.
[SecureStore 문서](https://docs.expo.dev/versions/v58.0.0/sdk/securestore/)와
[Expo SQLCipher 설정](https://docs.expo.dev/versions/v58.0.0/sdk/sqlite/)을 기준으로 네이티브 빌드를 검증한다.
SQLCipher는 아직 설치하지 않았다. DB와 키의 삭제·마이그레이션·오류 복구까지 구현해야 한다.
재설치 시 이전 Keychain 값이 남을 수 있으므로 앱 컨테이너의 설치 식별자를 대조하고 고아 키를 재사용하지 않는다.

## OAuth와 계정 전환

OAuth는 PKCE로 설계한다. 로그인 시도는 하나만 허용하고 verifier를 인증 vault에 보관한다.
개발·미리보기·운영의 callback을 각각 등록한다. 앱이 꺼진 상태의 URL 실행과 실행 중 URL 수신이
같은 callback 처리기로 들어가며, 같은 code는 한 번만 교환한다.
취소·만료·다른 환경 URL·중복 callback은 로그인 오류로 복구한다.
[PKCE 가이드](https://supabase.com/docs/guides/auth/sessions/pkce-flow)와
[네이티브 callback 안내](https://supabase.com/docs/guides/auth/native-mobile-deep-linking)를 따른다.

현재 웹의 소셜 가입 분기는 Google·Kakao를 전제로 한다. Apple 로그인은 버튼만 추가하지 않고
가입 완료·기존 계정 연결·이름 누락 처리까지 별도로 설계한다. 이 문서는 출시할 로그인 수단을 확정하지 않는다.

모든 비동기 작업은 `{environment, userId, sessionEpoch}`를 캡처한다.
`sessionEpoch`는 계정 전환·로그아웃 때 바뀌며 토큰 갱신만으로는 바뀌지 않는다.
현재 epoch와 다른 응답은 UI·DB에 반영하지 않는다. 서버는 요청 본문의 userId를 신뢰하지 않고 검증된 인증으로 소유자를 결정한다.

로그아웃 순서:

1. 새 대화·업로드를 막고 계정 epoch를 무효화한다.
2. 음성을 로컬에서 즉시 중지한다. 기존 인증이 유효할 때 서버 종료 요청을 보낸다.
3. 미저장 대화가 있다면 삭제될 내용을 안내한다. 동기화 후 종료 또는 로컬 미저장 기록 삭제 중 사용자가 고른다. 오프라인에서 동기화를 완료했다고 표시하지 않는다.
4. 진행 작업과 구독을 정리하고 인증·계정 DB·키·메모리 캐시를 지운다. 로그인 화면으로 이동한다.

원격 로그아웃 실패가 로컬 탈출을 무기한 막지 않게 한다. 오프라인 로그아웃은 로컬 완료와 원격 세션 취소를 구분한다.
통화 서버 종료 확인에 실패하면 서버 감독·기한이 남은 세션을 정리한다. 로컬 로그아웃만으로 과금 종료를 확정하지 않는다.
다른 사용자 로그인 후 이전 사용자의 요청·기록을 업로드하지 않는다.
미저장 안내에서 로그아웃을 취소하면 새 epoch로 현재 계정 작업만 복구한다. 이미 종료한 통화는 자동 재개하지 않는다.

## 통과 기준

- 앱 재시작·잠금 해제·OAuth 취소·callback 중복·동시 API 401에서 올바른 진입 화면과 단일 갱신을 확인한다.
- 오프라인/503에서 기존 세션이 지워지지 않는다.
- A 계정의 늦은 응답이 B 계정 UI·DB에 들어가지 않는다.
- 통화 중 로그아웃 시 로컬 오디오 중지와 서버 종료 확인을 별도로 관찰한다.
- 저장소 오류·재설치·키 유실 시 평문 저장이나 타 계정 복구가 발생하지 않는다.
