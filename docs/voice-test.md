# iOS 음성 통합 테스트

작성: 2026-12-07. 기존 개발 서버 API를 연결하는 첫 테스트 빌드다.
아키텍처 문서의 최종 계약 전체를 구현한 상태는 아니다. 서버 배포나 DB 변경은 하지 않았다.

## 시각화와 디자인

화면을 Libraries.dev Voice의 어두운 중립 색상, 간결한 서체, 하단 컬러 glow 방향으로 교체했다.
고양이 에셋·splash 참조를 제거했다. 앱 아이콘은 아직 Expo 템플릿이다.
React Native 공식 패키지가 아니라 공식 SwiftUI 소스를 고정 커밋으로 가져와 ExpoView 안에 연결했다.
Metal 셰이더는 CocoaPods 리소스 번들에 포함한다. MIT 고지와 원본 링크를 보존한다.
시각화는 WebRTC의 입력·수신 오디오 레벨을 사용하며 별도 마이크를 열지 않는다.
음성이 없을 때는 기본 idle glow만 표시한다. 처리 중 표시·감정 분석·자막 Pro 코드는 포함하지 않았다.
자막은 기존 Here Live 이벤트를 표시한다. 전송 레벨과 자막은 실제 청취 완료·단어별 재생 시점의 증거가 아니다.

## 구성

| 역할 | 구현 |
| --- | --- |
| 화면·동의·로그인 | `src/features/voice/VoiceScreen.tsx` |
| 인증·공개 API 설정 | `src/services/auth.ts`, `src/config.ts` |
| React Native / iOS 경계 | `src/features/voice/native.ts`, `modules/here-voice/ios/HereVoiceModule.swift` |
| 통화·이벤트·맥락·종료 | `modules/here-voice/ios/VoiceEngine.swift` |
| 사용자 발언 저장 대기열 | `modules/here-voice/ios/VoiceOutbox.swift` |

앱에 공급자 키를 넣지 않는다. 로그인 세션은 SQLCipher DB, 암호화 키는 기기의 Keychain에 둔다.
사용자의 단기 access token만 네이티브 엔진 메모리에 전달한다. 현재 서버에는 통화 전용 인증이 없으므로
토큰 만료 전에 통화를 끝낸다. 백그라운드에서 refresh token을 네이티브 엔진이 갱신하지 않는다.

## 연결·종료

1. 로그인 → 회원·동의 확인 → 마이크 허용 → 사용량 확인.
2. 네이티브 SDP와 call ID를 `/api/live`에 보낸다. data channel id는 기존 서버 계약의 4다.
3. `session.started` 후 입력을 연다. 서버 시작 확인 및 deadline을 `/api/live/status`로 동기화한다.
4. 사용자 발언이 추가되면 이전 요청을 무효화하고 출력을 닫는다.
5. `/api/live/context` 결과를 UTF-8 440바이트 이하 조각으로 보낸 뒤 acknowledgment를 기다린다.
6. delegation 시 `/api/live/delegate`를 호출한다. 같은 delegation·입력 revision은 자동 재시도하지 않는다.
7. 비동기 작업 후 revision을 확인하고 수신 오디오가 조용해진 경계에서 출력을 연다.
8. 종료 시 입력·출력을 비활성화하고 `/api/live/close`를 요청한다. 계정의 active call 해제 후 다시 시작할 수 있다.

`/api/live/status.closed`에는 종료 요청도 포함돼 있으므로 종료 확정으로 취급하지 않는다.
생성 요청 진행 중에는 quota가 비어도 종료 완료로 판정하지 않는다.
비정상 종료 시 남긴 비밀이 아닌 call ID는 다음 로그인에서 정리하고 음성을 자동 재시작하지 않는다.
시간 초과는 공급자 미생성의 증거가 아니므로 `/api/live`를 자동 반복하지 않는다.
생성 응답을 잃으면 해당 call의 서버 기록이 존재하는지 확인한 뒤 계정 lock 해제를 확인한다.
서버 기록조차 확인되지 않으면 새 생성을 차단한다. 이 경우 자동 복구를 완성하려면 서버 생성 ledger 계약이 필요하다.

## 기록

첫 빌드의 voice outbox는 계정·서버별 AES-GCM 파일이며 네이티브 단일 writer가 소유한다.
Keychain 키는 잠금 해제 상태에서만 읽는다. 원자적으로 저장하고 백업에서 제외한다.
이는 최종 설계의 통합 SQLCipher 대화 DB를 구현한 것이 아니다. 인증 vault만 SQLCipher를 사용한다.

사용자 발언은 quiet interval로 저장 구간을 나누며 의미상 최종 턴이라고 추정하지 않는다.
batch ID와 메시지 ID를 유지해 `/api/conversations`에 재전송하고 성공 응답 전에는 삭제하지 않는다.
실패 시 큐를 유지한다. 통화 중에는 재시도 간격을 두고, 앱 종료 후에는 같은 계정 복귀 시 재시도한다.
로그아웃은 대기 기록을 삭제하지 않는다. 다른 계정에는 노출하거나 전송하지 않는다. 30일 지난 대기는 로드 시 정리한다.

서버에 delivered/interrupted/unknown 계약이 없으므로 AI 응답은 화면 자막에만 표시한다.
AI 생성 자막 전체를 사용자가 들은 기록으로 업로드하지 않는다. 기기 저장 자체가 실패하면 안내한다.

## 남은 계약과 검증

- iPhone에서 앱 전환 중 오디오·맥락 유지, 화면 잠금 시 종료를 검증해야 한다.
- protected-data notification은 모든 잠금을 식별하는 API가 아니다. 암호 없는 기기에서 요구 동작을 보장하지 않는다.
- Bluetooth·이어폰 전환, 전화·Siri, 네트워크 단절, 종료 중 프로세스 종료, 토큰 만료를 실기기에서 확인해야 한다.
- 서버의 call별 종료 확정 조회·통화 전용 인증·생성 작업 ledger는 별도 작업이다.
- 수신 오디오 통계는 단어별 재생 증거가 아니다. 실제 출력 기준 interruption/delivery 추적이 남아 있다.
- 자막 도착 순서·겹침 처리와 여러 턴 품질은 실제 provider 이벤트로 추가 확인해야 한다.
- Apple 로그인, 글 대화, 기록 목록, Android 엔진은 이 빌드에 없다.
- 서버 성격 프롬프트는 그대로 사용한다. 고양이 외형 제거와 서버 역할 표현 수정은 별도 변경이다.

## 검증 기록

2026-12-07:

- TypeScript·ESLint·iOS JS export 통과. Expo Doctor 20/20 통과.
- iPhone 17 Pro / iOS 26.5 Simulator 네이티브 Debug 빌드·설치 통과.
- 실제 앱에서 어두운 시작 화면, 한국어 문구, SF Symbols, 하단 idle glow 표시 확인.
- 앱의 `HereVoiceGlow.bundle/default.metallib`에 셰이더 포함 확인.
- unsigned simulator 빌드의 Keychain entitlement 오류를 ad-hoc 서명으로 수정. 인증 저장소 초기화 후 정상 표시 확인.
- 생성된 인증 DB가 비어 있지 않고 일반 SQLite plaintext header가 아님을 확인. SQLCipher 활성화 검사도 앱 초기화에 포함한다.
- 암호화 저장·동일 ID 복구·잘못된 ack·쓰기 실패·손상 파일 보존 테스트 통과. iOS 파일 보호는 실기기 검증 별도.
- 로그인 후 실제 음성 왕복은 사용자 로그인 대기. 성공으로 기록하지 않는다.
- 실물 iPhone 연결 없음. 앱 전환·잠금·Bluetooth·실제 청취 지연 미검증.

로그인 후 질문 바꿔 말하기·답변 중 말 끊기·종료 후 재시작을 확인한다.
실제 왕복 확인 없이 음성 기능 전체가 검증됐다고 보고하지 않는다.
