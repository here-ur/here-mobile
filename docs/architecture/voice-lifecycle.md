# 음성 시작·백그라운드·종료

상위 문서: [핵심 흐름](README.md). 아래는 구현 전 설계안이다.
발화 단위 상태·말 끊기·기록과 재생 gate의 구체 계약은 [자연스러운 대화 실행 설계](natural-conversation.md)를 따른다.

## 사용자 확정 동작

| 상황 | 동작 |
| --- | --- |
| 다른 앱이나 홈 화면으로 이동 | 진행 중인 음성 대화 유지 |
| 화면 잠금·자동 잠금 | 마이크·재생 중지 후 통화 종료 |
| 잠금 해제·앱 복귀 | 종료 상태 표시; 사용자 조작 없이는 새 통화 시작하지 않음 |
| Here 내부 화면 이동 | 화면 컴포넌트와 무관하게 유지, 종료 수단 제공 |

아래는 보수적인 기본 제안이다. 인터럽트·경로 변경을 구분해 검증한다.
전화/Siri 등 실제 오디오 인터럽트는 로컬 중지 후 종료하고 자동 재개하지 않는다.
알림 센터·제어 센터·앱 전환 중의 `inactive`만으로 종료하지 않는다.
헤드폰 분리 시 의도하지 않은 스피커 출력이 없도록 중지 후 종료한다.
오디오 경로 전환과 단순 UI 상태를 같은 사건으로 처리하지 않는다.

## 잠금 감지는 출시 전 검증 조건

[React Native AppState](https://reactnative.dev/docs/appstate)는 활성/비활성/백그라운드를 알려주며,
이 상태만으로 화면 잠금과 다른 앱 이동을 구분할 수 없다.
네이티브에서 화면·scene 상태, 오디오 인터럽트, 보호 데이터 알림을 수집해 실제 동작을 검증한다.

Apple의 [isProtectedDataAvailable](https://developer.apple.com/documentation/uikit/uiapplication/isprotecteddataavailable)은
데이터 보호가 활성화된 잠금 상태를 알려준다. 데이터 보호가 활성화되지 않은 경우에도 true일 수 있다.
[보호 데이터 잠금 알림](https://developer.apple.com/documentation/uikit/uiapplication/protecteddatawillbecomeunavailablenotification)은
파일 접근이 차단되기 전의 알림이며 모든 기기에서 화면이 꺼지는 순간을 보장하는 API로 간주하지 않는다.
이 신호 하나로 요구사항을 충족했다고 판단하지 않는다. 비공개 lock-state 알림이나 private API는 사용하지 않는다.

[playAndRecord](https://developer.apple.com/documentation/avfaudio/avaudiosession/category-swift.struct/playandrecord)는
입출력 오디오에 쓰이며 `UIBackgroundModes: audio`로 백그라운드 실행을 구성한다.
이 설정 자체는 잠금 시 오디오를 종료하지 않는다. 잠금 종료는 별도의 구현과 검증이 필요하다.

실물 iPhone에서 수동 잠금·자동 잠금·암호 없음·암호 있음·앱 전환·제어 센터·근접 센서로 인한 화면 꺼짐을 구분한다.
정확한 구분이 공개 API로 불가능한 조건은 미지원 조건으로 기록하고 제품 범위를 재협의한다.
통화 기능을 출시하기 전까지 이 문제를 해결해야 하며, 임의의 배경 동작으로 대체하지 않는다.

## 상태와 소유권

```mermaid
stateDiagram-v2
  [*] --> idle
  idle --> preparing: 사용자 시작
  preparing --> connecting: 서버 세션 생성
  connecting --> active: 실제 시작 확인
  preparing --> stopping: 취소·잠금·오류
  connecting --> stopping: 취소·잠금·오류
  active --> stopping: 종료·잠금·인터럽트·한도
  stopping --> pendingClose: 서버 종료 미확인
  stopping --> ended: 서버 종료 확정
  pendingClose --> ended: 상태 재조회·종료 확정
  ended --> idle: 사용자 새 시작 준비
```

- VoiceCoordinator: 계정 수명에 종속된 단일 통화 관리자. 화면은 명령과 스냅샷만 교환한다.
- Shared ConversationRuntime: 공통 TypeScript가 WebRTC transport, 발화 revision, API, SQLCipher outbox를 조정한다. Swift/Kotlin은 OS 오디오·잠금·중단·pulse·deadline만 소유한다.
- 서버: 회원·동의·동시 통화 잠금·실제 시작·사용량·최종 종료를 소유한다.
- `listening/thinking/speaking/muted`는 통화의 활동 상태다. lifecycle 상태와 별도로 관리한다.

공통 엔진 인터페이스는 `start`, `stop`, `setMuted`, `getSnapshot`, 이벤트 구독으로 제한한다.
계정 epoch와 callId가 다른 늦은 이벤트는 폐기한다. 네이티브에서 발생한 이벤트는 JS 복귀 후 스냅샷으로 재조정한다.
네이티브 WebRTC 라이브러리와 Expo SDK 58 호환성은 기술 검증에서 선택한다. Expo Go로 검증하지 않는다.

## 시작과 종료

시작 순서:

1. 회원·동의·마이크 권한을 확인하고 진행 중인 글 요청 또는 이전 통화 정리 여부를 확인한다.
2. callId를 생성해 로컬에 저장한다. 시작 버튼을 잠그고 단일 start 작업을 실행한다.
3. `/api/live`에 `{sdp, dcid, callId, meteringVersion:2}`를 보낸다. 공급자 키는 서버에만 둔다.
4. SDP를 적용하고 실제 시작을 확인한다. 준비 시간이 사용량에 포함됐다고 표시하지 않는다.
5. 서버의 `server_now/deadline_at`과 단조 시계를 사용한다. 한도를 모바일에 하드코딩하지 않는다.

취소와 세션 생성이 겹치면 로컬 취소만으로 끝내지 않는다. 같은 callId로 서버 상태를 확인하고 종료 요청한다.
처음 조회한 404는 생성이 아직 도착하지 않았을 수 있으므로 즉시 “종료 확정”으로 해석하지 않는다.
늦게 도착한 SDP로 통화를 되살리지 않는다. 불명확한 상태에서 새 callId로 자동 재시작하지 않는다.

종료 순서:

1. 네이티브에서 마이크·오디오 출력을 즉시 멈추고 화면은 종료됨/정리 중으로 바꾼다.
2. callId의 종료 의도를 보존하고 공급자 제어 채널과 `/api/live/close`에 종료를 요청한다.
3. 가능한 마지막 확정 transcript를 저장한다. 저장 실패가 오디오 중지를 늦추지 않는다.
4. 서버가 공급자 종료 또는 공급자 미생성을 확정할 때까지 새 통화를 막는다.

네트워크가 없으면 로컬 중지와 서버 과금 종료 시점이 다를 수 있다. 종료 요청 성공만으로 사용량 확정을 표시하지 않는다.
다시 실행하면 저장한 callId를 조회해 남은 통화를 정리하고, 종료된 통화를 자동 연결하지 않는다.
OS 강제 종료에서는 callback 실행을 보장하지 않는다. 서버의 기한과 감독 작업이 최종 정리를 맡는다.

## 서버 종료 상태 보완

현재 `supabase/migrations/0039_voice_confirmed_start.sql`의 `voice_call_status`는
`closed = state in ('closed','cancelled') OR close_requested_at IS NOT NULL`이다.
따라서 `/api/live/status.closed`는 **공급자 종료 확정 신호가 아니다.**
`/api/live/close`의 `{requested:true}`도 요청 접수만 뜻한다.

기존 필드 의미는 웹 호환성을 위해 유지하고 다음 필드 또는 버전 계약을 추가한다.

| 제안 필드 | 의미 |
| --- | --- |
| state | preparing / active / closing / closed / cancelled 등 서버 원장 상태 |
| closeRequested | 종료 요청 접수 여부 |
| terminalConfirmed | 공급자 종료 관측 또는 공급자 미생성 확정; 늦은 생성 가능성이 없어야 true |
| startedAt / endedAt / serverNow / deadlineAt | 서버가 확정한 시각 |
| reason | 사용자 종료·한도·인터럽트·오류 등 구조화된 사유 |

서버 관측 `session.started`에서 계량을 시작하는 현 규칙을 유지한다.
공급자 종료가 확인되지 않으면 계정 통화 잠금을 풀지 않는다.
현재 watcher의 DB heartbeat는 서버 작업 생존 신호이며 앱이 살아 있다는 증거가 아니다.
강제 종료 뒤 더 빠른 회수를 원한다면 별도 클라이언트 lease가 필요하다. 이는 현재 구현에 없으며,
네트워크 변동 시 정상 통화를 끊는 영향까지 검토 후 별도 설계한다.

## 백그라운드에서도 새 답변이 나와야 한다

현재 웹은 `src/lib/live.ts`의 JS가 delegation 이벤트를 받고 `/api/live/delegate` 및 `/api/live/context`를 호출한다.
오디오만 유지하고 이 경로가 멈추면 다음 답변이 나오지 않을 수 있다.
따라서 공통 TypeScript 런타임이 네이티브 audio/service pulse를 받아 이벤트·요청·응답·저장을 이어 간다. 실제 iOS/Android background 실행에서 이 경로가 유지되는지 검증하며, 보장되지 않으면 서버 런타임으로 이전한다.
기존 서버 watcher가 이 모든 이벤트를 받는다고 가정하지 않는다.

제안하는 서버 확장:

- 인증된 `/api/live` 시작 응답에서 해당 사용자·callId·허용 작업·만료에 묶인 불투명 통화 자격 증명을 발급한다.
- 네이티브는 이 자격 증명으로 통화 전용 delegate/context/history/status/close 경로만 사용한다.
- 서버는 매 요청에 현재 통화 소유권·회원·동의·사용량을 재확인한다. 일반 계정 조회·새 통화 시작 권한은 주지 않는다.
- 자격 증명 만료는 서버 통화 기한과 정리 기간으로 제한한다. 종료 요청 이후에는 생성·context 권한을 즉시 막고,
  종료 확인과 마지막 확정 기록 제출만 제한적으로 허용한다. 최종 만료 후 폐기한다.
- delegate 중복 방지 키는 인증된 사용자와 `{callId, responseId}`다. 공급자 delegationId는 추적용으로 함께 보관한다. 같은 delegationId에서도 입력이 정정되면 새 responseId를 발급하고, 같은 입력 재시도에서는 responseId를 유지한다.
- 현재 프로토콜은 transcript delta와 시간 구간을 제공하며 turn-completed를 가정할 수 없다. 네이티브가 고정 segmentId를 영속화하고 partial/settled/interrupted/unknown을 구분한다. 조각 저장 완료를 의미상 턴 완료로 취급하지 않는다.
- 출력은 생성·재생·중단 상태를 구분한다. 전달이 불확실한 답변 전체를 들은 사실로 기록하거나 장기 기억에 넣지 않는다.
- JS와 네이티브가 같은 대화를 이중 저장하지 않도록 계정 DB 쓰기는 네이티브 AccountStore가 소유한다. 글 기록도 같은 bridge를 사용하고 인증 vault는 분리한다.

공급자 키나 Supabase refresh token을 별도 네이티브 갱신 루프에 전달하지 않는다.
현재 API는 이 통화 자격 증명을 지원하지 않는다. 서버 구현·권한 검증 전에는 백그라운드 대화를 완료한 것으로 보지 않는다.

시작 응답 유실과 credential 복구·회전, 같은 통화 안의 오래된 답변 무효화는 [런타임 검토](companion-runtime.md)에 정의한다.
공급자별 이벤트·취소·재생 범위 지원이 확인되기 전에는 공급자 turn ID나 정확한 재생 완료를 필수 입력으로 가정하지 않는다.

잠금 때 보호 저장소가 닫힐 수 있으므로 확정 발화마다 미리 기록하고, 키 접근 실패 시 평문 임시 파일로 우회하지 않는다.
잠금 직전 마지막 발화 또는 강제 종료 순간의 미확정 발화는 보존을 보장하지 않는다.
통화 시작·종료 의도는 가능한 시점에 먼저 기록하고, 저장 실패와 무관하게 로컬 오디오를 중지한다.

## 실기기 통과 기준

- 앱 전환 뒤 새 발화에 실제 새 답변이 나오고 foreground 복귀 시 기록·상태가 일치한다.
- 잠금·자동 잠금에서 마이크와 출력이 멈추며 서버 종료 확정까지 추적된다. 암호 없는 기기도 별도로 검증한다.
- 통화 준비 중 취소·잠금, 종료 연타, 늦은 SDP, 네트워크 손실, 서버 503에서 새 통화가 중복 생성되지 않는다.
- 전화·Siri·Bluetooth 변경·헤드폰 분리에서 예상하지 않은 마이크 재개나 스피커 출력이 없다.
- 토큰 만료·동의 철회·로그아웃·한도 종료에서 네이티브와 서버 상태가 일치한다.
- 프로세스 강제 종료와 다음 실행에서 남은 callId를 복구하며 서버가 잔여 세션을 정리한다.
- 마지막 확정 transcript 중복 수신·저장 실패·재시작 후에도 같은 메시지를 중복 생성하지 않는다.
