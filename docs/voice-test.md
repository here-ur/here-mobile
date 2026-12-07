# 공통 음성 통합 테스트

작성: 2026-12-07. iOS와 Android가 같은 React Native 화면·통화 런타임을 사용하는 개발 빌드다.
기존 Here 개발 API를 사용한다. 서버 배포·DB 스키마 변경은 하지 않았다.
최종 자연스러운 대화 설계의 모든 계약이 구현된 것은 아니다.

## 디자인과 공통 구조

어두운 중립 색상, 한국어 타이포그래피, 중앙 마이크, 하단 컬러 glow를 유지한다.
Libraries.dev Voice의 MIT 소스를 참고한 Skia 공통 렌더러로 SwiftUI 뷰를 교체했다.
공식 React Native 패키지를 설치한 것은 아니다. 원본 커밋·라이선스는 `src/features/voice/glow/vendor`에 보존한다.
모바일 프리셋의 색·lobe·attack/release·idle breathing을 이식했다. 플랫폼별 blur 대신 공통 GPU 셰이더로 그리므로 픽셀 단위로 동일한 공식 포트라는 주장은 하지 않는다.
시각화는 WebRTC 오디오 레벨만 받으며 별도 마이크를 열지 않는다. 배경 전환 시 렌더링을 멈추고 동작 줄이기를 지원한다.

| 역할 | 공통 구현 | 플랫폼 경계 |
| --- | --- | --- |
| 화면·동의·로그인 | `VoiceScreen.tsx`, `services/social-auth.ts` | 시스템 인증 브라우저 |
| 통화 상태·취소·종료·복구 | `core/runtime.ts` | 없음 |
| 맥락·delegation·자막 순서 | `core/conversation.ts` | 없음 |
| 네트워크·SDP·입출력 | `adapters/api.ts`, `adapters/webrtc.ts` | react-native-webrtc |
| 예약 작업 | `core/clock.ts` | 네이티브 오디오 실행 중 pulse |
| 기록 대기열 | `core/sql-store.ts`, `adapters/store.ts` | Expo SQLCipher·SecureStore |
| 시각화 | `glow/VoiceGlow.tsx`, `glow/shader.ts` | Skia·Reanimated |
| 마이크·오디오 포커스·중단·잠금 | `adapters/host.ts` | `HereVoiceHostModule.swift/.kt` |

Swift/Kotlin에는 HTTP·계정 토큰·프롬프트·대화 턴·업로드 정책이 없다.
Android는 microphone foreground service, 비재시작 서비스, 통화 알림을 포함한다.
iOS는 AVAudioSession과 background audio를 사용한다. 두 플랫폼 모두 네이티브 deadline으로 먼저 음성을 차단한 후 JS에 종료를 전달한다.
백그라운드의 공유 scheduler는 네이티브 100ms pulse를 받는다. foreground timer와 동시에 도착해도 작업을 중복 실행하지 않는다.
이 설계가 실기기의 백그라운드 실행을 보장한다는 뜻은 아니다. OS 중단·전력 정책에서 실제 검증이 필요하다.
종료 정리는 네이티브에서 최대 25초로 제한하며, 실패한 종료는 영속 pending call을 다음 실행에서 복구한다.

## 로그인

현재 Here 웹과 같은 이메일 비밀번호, 카카오 OAuth를 지원한다. 전화번호 비밀번호 경로는 제거했다.
카카오는 `profile_nickname profile_image` scope를 사용한다. 카카오 이메일 권한을 임의로 추가하지 않는다.
시스템 인증 브라우저에서 로그인하고 PKCE S256 code를 앱에서 세션으로 교환한다.
Hermes에서는 Expo Crypto로 secure random·SHA-256을 제공한다. plain PKCE나 Math.random으로 후퇴하지 않는다.
콜백의 scheme/host/path를 검증하며 동일 code 교환을 중복 실행하지 않는다.
개발 프로젝트 Redirect URLs에는 정확한 `here-dev://auth/callback`을 등록한다. Site URL이나 기존 웹 주소는 바꾸지 않는다.
로그인 세션은 SQLCipher DB, 암호화 키는 SecureStore에 보관한다. 공급자 API 키는 앱에 없다.

## 통화·종료

1. 회원·동의·quota 확인 후 마이크 권한과 OS 오디오 세션을 준비한다.
2. 공통 WebRTC offer·UUID call ID를 `/api/live`에 보낸다. negotiated data channel id는 4다.
3. `session.started` 후 입력을 열고 서버 deadline과 로컬 monotonic deadline을 동기화한다.
4. 새 사용자 발언은 이전 비동기 작업을 취소하고 출력 gate를 닫는다.
5. context를 UTF-8 440바이트 이하로 나눠 보내고 ACK를 기다린다.
6. delegation/revision별 답변 요청은 자동 재시도하지 않는다. 오래된 응답은 버린다.
7. 수신 오디오가 조용해진 것을 새 stats로 확인하고 gate를 연다.
8. 종료는 즉시 미디어를 해제한다. 서버 종료 확인까지 새 통화를 차단한다.

`status.closed`에는 종료 요청도 포함돼 있어 terminal 증거로 사용하지 않는다.
생성 요청이 진행 중일 때는 quota가 비어도 종료 완료로 판정하지 않는다.
생성 응답 유실 시 call ledger의 존재와 account active_call 해제를 모두 확인한다.
ledger조차 조회되지 않으면 새 생성을 차단한다. 자동 복구를 완성하려면 서버의 생성 ledger·fence 계약이 필요하다.
연결 생성 직전 취소돼 실제 POST를 보내지 않은 경우에는 pending을 안전하게 지운다.
토큰을 갱신하지 못하면 만료 전에 통화를 끝낸다. 재실행·잠금 해제 시 음성을 자동 시작하지 않는다.

## 기록

인증과 음성 outbox 모두 SQLCipher를 사용한다. DB 이름과 키는 서버·계정별로 분리한다.
SQLCipher 활성화 확인 실패 시 plaintext로 후퇴하지 않는다. iOS 백업 제외, Android 앱 백업 비활성화를 적용한다.
기존 iOS AES-GCM outbox는 한 번 읽어 공통 DB에 저장한 후에만 제거한다. 손상·충돌 시 기존 기록을 보존한다.

사용자 발언을 2.5초 quiet interval로 저장 구간화한다. 이 구간을 의미상 최종 턴으로 추정하지 않는다.
불변 batch/message ID로 재전송하며 `saved:true` 전에는 삭제하지 않는다. 같은 ID의 다른 내용은 덮어쓰지 않는다.
로그아웃해도 같은 계정의 대기 기록은 남고, 다른 계정으로 전송하지 않는다. 30일 지난 기록은 정리한다.
AI 자막은 실제 청취 완료 증거가 아니므로 들은 발언으로 업로드하지 않는다.

## 남은 계약과 기기 검증

- iOS 앱 전환 중 오디오·맥락 유지, 잠금 시 종료를 실제 iPhone에서 검증해야 한다.
- protected-data notification은 모든 잠금을 식별하는 API가 아니다. 암호 없는 iPhone의 잠금 종료는 아직 보장하지 않는다.
- Android 네이티브 빌드와 실제 오디오·알림·화면 꺼짐·오디오 포커스 QA를 구분한다.
- Bluetooth·전화·Siri·네트워크 단절·프로세스 종료·토큰 만료는 실기기 검증이 필요하다.
- 서버 call별 terminal 조회·통화 전용 인증·생성 ledger가 남아 있다.
- 단어별 실제 재생 기준 interruption/delivery 추적이 남아 있다.
- Apple 로그인은 이번 통합 빌드 범위에 없다. 글 대화와 기록은 후속 [앱 구조 구현](app-shell.md)에서 연결했다.
- 성격·말투 프롬프트는 기존 서버를 사용한다. 고양이 외형은 제거했지만 서버 역할 표현은 별도 변경이다.

## 검증 기록

공통 런타임의 취소·생성 응답 유실·종료 fence·늦은 이벤트·deadline,
맥락 ACK 취소·자막 순서·UTF-8 분할, SQLite 불변 큐·계정 격리·보존 기간,
네이티브/JS pulse 중복 실행 방지를 자동 테스트한다.
SQLite 정책 테스트는 일반 SQLite 메모리 DB에서 실행한다. 이것만으로 기기 SQLCipher 암호화를 검증했다고 주장하지 않는다.

2026-12-07 확인 결과:

- 공통 테스트 16개, TypeScript, ESLint 통과. Skia 실제 shader compiler 검사 포함.
- Expo Doctor 20/20 통과. GitHub CI에서 iOS·Android JS export 통과.
- iPhone 17 Pro / iOS 26.5 Simulator Debug 네이티브 빌드·ad-hoc 서명·설치 통과.
- 기존 화면 배치·한국어·중앙 마이크·공통 Skia idle glow 표시 확인.
- 사용자가 카카오 인증을 완료하고 앱 복귀·실제 답변 음성 청취 성공을 확인했다.
- 앱 진단에서 session.started, 사용자 입력 transcript, AI 출력 transcript, context ACK, speaking 전이를 확인했다.
- 테스트 종료 후 ended 전이와 업로드 대기열이 비어 있음을 확인했다.
- 앱 재실행 후 로그인 유지, idle 상태와 통화 자동 재시작 없음 확인.
- 첫 준비 시도는 종료됐고 다음 시도에서 실제 통화가 성립했다. 최초 권한 승인 전환 구간은 추가 실기기 확인 대상이다.
- Android 네이티브 빌드는 CI에서 별도로 확인한다. 실제 Android 기기 음성 QA와 구분한다.
- 실제 iPhone은 연결되지 않았다. 백그라운드 연속 대화·잠금·Bluetooth·말 끊기 품질과 청취 지연은 검증 완료로 표기하지 않는다.

성공한 음성 왕복은 이번 통합 흐름의 확인이며, 최종 자연스러운 대화 계약 전체의 검증은 아니다.
