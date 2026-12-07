# 음성 동반자 경험을 위한 아키텍처 검토

검토일: 2026-12-07. 대상: 초기 모바일 설계와 `here-ur/here@e89ecdf` 소스.
상태: 설계 보완. 아래 구성은 아직 구현하지 않았다.

후속 사용자 결정: 성격·말투는 유지하고 고양이 디자인은 폐기한다.
상세 계약은 [실행 설계](natural-conversation.md)와 [정체성·표현 분리](behavior-and-presentation.md)를 따른다.

## 결론

인증·기록·통화 수명 관리만으로는 자연스러운 음성 동반자 경험이 완성되지 않는다.
기존 구조에 **발화 단위 조정, 맥락 버전, 재생 증거, 캐릭터 표현**을 연결해야 한다.
Expo/React Native를 바꿀 근거는 없지만, JS 화면에 통화 진행을 맡기는 구조로는 목표를 보장하기 어렵다.

Tolan의 공개 사례는 낮은 지연, 턴마다 맥락 재구성, 기억 검색·정리, 일관된 캐릭터를 강조한다.
Here에도 이미 맥락 분석·검색·요약·톤 처리가 있으므로 이를 새로 만들기보다 모바일까지 같은 계약으로 이어야 한다.
[OpenAI의 Tolan 사례](https://openai.com/index/tolan/)는 설계 원칙 비교에 사용했다.
잠금 처리·네이티브 엔진·오디오 버퍼의 실제 내부 구현은 공개 자료로 확인하지 못했다.
Tolan의 모델·DB 제품 선택이나 공개 성과 수치를 Here의 요구사항·성과로 가져오지 않는다.

## 발견 사항

P0는 통화 기술 검증과 핵심 구현 전에 해결할 항목, P1은 첫 사용자 테스트 전에 검증할 항목이다.

| 우선순위 | 누락 또는 불일치 | 실제 영향 | 보완 |
| --- | --- | --- | --- |
| P0 | 초안이 공급자 turn ID·최종 transcript를 가정 | 현재 delta 기반 프로토콜에서는 저장 완료 기준이 불명확 | 이벤트 정규화·영속 segment ID·완결성 상태 정의 |
| P0 | callId만으로 늦은 답변을 차단 | 같은 통화 안에서 주제가 바뀌면 옛 답변이 재생될 수 있음 | turn revision·response generation으로 무효화 |
| P0 | 답변 생성과 사용자가 들은 범위를 구분하지 않음 | 끊긴 답변을 전부 들었다고 기억하거나 자막에 표시 | 재생 상태와 기록·맥락 반영 분리 |
| P0 | Native VoiceEngine에 모든 책임 집중 | JS 중지 시 어떤 작업이 계속되는지, DB를 누가 쓰는지 불명확 | 네이티브 직렬 실행기와 단일 DB 쓰기 소유자 |
| P0 | 통화 자격 증명을 잃거나 발급 응답이 유실된 경우 없음 | 복귀해도 종료·정리 요청 불가능 | 복구·회전 계약, 생성 재요청 금지 |
| P1 | 첫 연결 지연만 다루고 각 발화 지연은 빠짐 | 연결은 빨라도 대화 중 대기 시간이 길 수 있음 | 발화 종료부터 실제 첫 출력까지 단계별 계측 |
| P1 | 기억/페르소나와 모바일 사이 버전 계약 없음 | 글·음성의 성격 차이, 삭제한 기억 재등장 | 공통 ContextEnvelope·정정·삭제 버전 검증 |
| P1 | 캐릭터 표현·음질·네트워크 전환 복구의 소유권 없음 | 소리가 없는데 입이 움직이거나 Wi-Fi 전환에 통화 끊김 | PresentationController·오디오 경로·동일 세션 복구 |

## 1. 네이티브 실행 경계

```mermaid
flowchart TD
  Screen[React Native 화면] --> Commands[VoiceCoordinator 명령과 스냅샷]
  Commands --> Runtime[Native ConversationRuntime: 직렬 실행]
  Runtime --> Media[MediaEngine: WebRTC·오디오·재생 시계]
  Runtime --> Turn[TurnCoordinator: 발화 revision·응답 유효성]
  Turn --> API[CallApiClient: 통화 자격 증명·context·delegate]
  Runtime --> Store[AccountStore: 단일 DB 쓰기 소유자]
  Runtime --> Events[순번 있는 이벤트·복귀 스냅샷]
  Events --> Presentation[PresentationController: 자막·상태·선택적 시각 반응]
  Presentation --> Screen
```

이는 하나의 네이티브 모듈 내부 책임 분리다. 초기에 별도 서비스나 여러 패키지로 나눌 필요는 없다.
Swift 실행기/직렬 큐가 오디오 이벤트와 네트워크 응답을 순서대로 반영한다.
JS는 `start/stop/setMuted` 같은 명령을 전달하고 snapshot+sequence를 구독한다.
오래된 sequence와 account epoch는 폐기한다. 복귀 시 snapshot과 cursor 이후 기록을 다시 읽는다.

계정 DB는 네이티브 AccountStore가 쓰기를 소유한다. 글 대화 저장도 동일한 bridge를 사용한다.
JS의 expo-sqlite 연결과 네이티브 연결이 각각 schema migration·Outbox claim을 수행하는 구조를 피한다.
인증 vault는 계정 DB와 분리하고 AuthCoordinator만 갱신한다.
SQLCipher 구현·키 전달·DB migration은 이 소유권을 기준으로 기술 검증하며, 라이브러리 선택은 아직 미확정이다.

실시간 오디오·HTTP·delta 조립·종료가 JS 정지 중에도 동작하는 것을 확인한다.
OS가 프로세스를 종료한 뒤에도 네이티브 코드가 계속 돈다고 가정하지 않는다.
상태 복구는 영속 데이터와 서버 감독으로 해결한다.

## 2. 발화와 말 끊기

현재 `src/lib/live-conversation.ts`는 입력/출력 transcript delta의 `start_ms/end_ms`를 사용한다.
코드가 명시하듯 turn-completed 이벤트가 없으며, 조용한 구간 후 flush한 조각은 저장 단위이지 확정된 의미상 턴이 아니다.
`session.output_transcript.delta`와 commentary 전송 ACK도 실제 재생 완료 증거가 아니다.

정규화할 내부 값:

- `callId`: 서버 통화 식별자.
- `segmentId`: 네이티브가 생성·영속화한 transcript 조각 식별자. callId·로컬 순번·role과 연결한다.
- `eventId`: 공급자가 제공할 때 중복 제거에 사용한다. 없으면 수신 순번·원문 시간 구간을 보존하며 재수신 완전 중복 제거를 보장하지 않는다.
- `turnRevision`: 새 사용자 발화·수정이 기존 답변을 무효화할 때 증가한다.
- `responseGeneration`: 생성·재생 후보의 버전. 현재 revision과 맞는 답변만 전달한다.
- `contextRevision`: 기억·요약·프로필·동의가 바뀌면 이전 맥락을 식별하는 값.
- `completeness`: partial / settled / interrupted / unknown. settled는 조각 저장 가능 상태이며 사용자가 말을 끝냈다는 뜻이 아니다.

말 끊기 흐름:

1. 네이티브 입력 신호로 발화를 감지하고 현재 응답을 무효화한다. transcript 도착까지 기다릴지 여부와 오탐 방지는 실기기에서 검증한다.
2. 이전 출력 버퍼를 중단·폐기하고 진행 중인 delegation/context 결과의 적용을 막는다.
3. 최신 revision에 맞는 맥락과 응답만 통과시킨다. HTTP abort가 서버 모델 실행까지 취소한다고 간주하지 않는다.
4. 공급자의 취소/출력 truncate 지원을 확인한다. 없으면 재생 차단·버퍼 배출 후 복귀를 검증한다. 옛 소리가 나올 가능성이 남으면 재생을 재개하지 않는다.

현재 웹의 `live-playback-gate.ts`에는 맥락 대기 중 mute·실제 출력 에너지 관찰·조용한 구간 확인이 있다.
이 동작을 버리지 말고 네이티브 오디오 시계로 옮긴다. 화면의 JS 타이머로 gate를 해제하지 않는다.
단순히 새 API 결과가 왔다는 이유로 이전 오디오 버퍼를 다시 켜지 않는다.

## 3. 생성한 답변과 재생한 답변

`generated`, `playback_started`, `playback_interrupted`, `playback_completed`, `delivery_unknown`을 구분한다.
모델이 생성한 전체 문장을 사용자에게 이미 전달한 사실로 다음 턴의 맥락에 넣지 않는다.
실제 출력 프레임과 transcript 구간의 매핑이 가능하면 재생 범위를 기록한다.
매핑이 불가능하면 정확한 들은 문장을 지어내지 말고 interrupted/unknown으로 표시하며,
전달 불확실한 AI 발언을 사용자 사실이나 확정된 약속으로 장기 기억에 넣지 않는다.
출력 프레임은 기기 재생 증거일 뿐 사람이 실제 들었다는 증거는 아니다.

현재 `/api/conversations`는 id/role/content/at만 받는다. 모바일용 기록 계약에는
source(callId/segmentId), completeness, delivery 상태를 별도 메타데이터로 추가해야 한다.
서버 기억 worker도 이 메타데이터를 읽어 중단·미전달 답변의 취급을 구분해야 한다.
초기 기록 API에 지원이 없으면 화면·로컬에는 상태를 보존하되 미전달 출력의 장기 기억 등록을 보류한다.

## 4. 맥락·기억·캐릭터의 일관성

기존 `conversation-context.ts`, `companion-prompt.ts`, `context-maintenance.ts`, `conversation-memory.ts`를 재사용한다.
검색·요약·톤 분석·기억 압축은 이미 존재한다. 모바일에 별도 기억 시스템을 만들지 않는다.
`companion-prompt.ts`의 `character_scaffold`는 현재 빈 문자열이지만 관계·대화 원칙·금지 말투는 템플릿에 존재한다.
사용자는 이 성격 기준과 말투를 유지하기로 했다. 빈 scaffold를 채우거나 새 성격을 만들지 않고 기존 지침을 보존·회귀 평가한다.

서버 ContextEnvelope 제안:

`{contextId, contextRevision, transcriptWatermark, includedMessageIds, personaVersion, promptVersion, consentVersion, recentMessages, summary, retrievedMemories, toneGuidance}`

글·음성은 같은 envelope 작성기를 사용한다. 모드에 따른 표현 지침만 구분한다.
발화 단위로 최근 대화·주제·톤을 갱신하고, 동의/기억 revision이 바뀌면 옛 context 결과를 폐기한다.
서버 저장 revision인 `transcriptWatermark`와 포함한 messageId 목록을 기준으로 이후 로컬 사용자 발화를 추가해 비동기 요약 지연으로 직전 말을 잊지 않게 한다. UUID 크기나 기기 시각으로 최신순을 추정하지 않는다.
서버가 이미 포함한 메시지는 중복 추가하지 않는다.
현재 context API에 없는 필드는 신규 버전 계약으로 정의하고 기존 웹 응답을 조용히 변경하지 않는다.

기억 정정·삭제·동의 철회 시 파생 요약·벡터·캐시·진행 중 작업까지 범위를 검토한다.
지워진 원문이 남은 Outbox 업로드로 복원되지 않도록 서버 revision과 삭제 표식을 확인한다.
기존 기억 정책을 임의 변경하지 않고, 실제 삭제 경로와 worker 재처리를 함께 검증한다.
배경에서는 본문 처리 파이프라인을 유지하되 UI 애니메이션·화면용 계산은 중지한다.

## 5. 지연·음질·캐릭터 표현

기존 `voice-timing.ts`는 첫 연결~첫 오디오를 측정한다. 모바일은 매 발화의 아래 단계를 추가한다.

`입력 발화 종료 추정 → transcript 확보 → context 준비 → delegation 응답 → 공급자 출력 → 기기 실제 첫 재생`

모두 동일한 통화 안의 monotonic clock을 사용한다. 서버 시간과 기기 시간을 직접 빼지 않는다.
상관 ID는 제한된 진단용 값으로 쓰고 원문·오디오·토큰은 수집하지 않는다.
처음 시작/재시작, foreground/background, 스피커/Bluetooth, Wi-Fi/모바일망을 나누어 측정한다.
측정값이 나오기 전에는 Here의 평균·p95·목표 달성 수치를 기재하지 않는다.

현재 delegate는 완성된 JSON 답변을 기다리는 경로다. 측정상 병목이면 스트리밍 계약을 별도로 검토한다.
모델/전송 교체나 장기 기억을 생략한 응답은 지연 개선이라는 이유만으로 확정하지 않는다.
준비 가능한 연결·오디오 리소스는 미리 준비하되 사용자 시작 전 마이크 수집이나 유료 세션 생성을 하지 않는다.

오디오 책임은 MediaEngine 하나에 둔다. WebRTC와 별도 오디오 라이브러리가 AVAudioSession을 경쟁 설정하지 않게 한다.
입출력·voice processing·에코 제거·스피커·수화부·Bluetooth 경로를 실제 기기에서 확인한다.
자기 목소리를 사용자 발화로 재인식하는 루프, 작은 목소리 누락, 출력 경로 변경을 QA한다.
[Apple 오디오 경로 안내](https://developer.apple.com/documentation/avfaudio/responding-to-audio-route-changes)를 기준으로 경로 변경 사유별 동작을 나눈다.

PresentationController는 실제 출력 레벨·재생 상태를 받아 외형과 무관한 말하기 상태를 표현한다. 입 동기화는 해당 렌더러가 지원할 때만 사용한다.
생성 시작이나 자막 도착을 발화 시작으로 사용하지 않는다. 음소 단위 동기화는 공급자/오디오 매핑 검증 전 보장하지 않는다.
청취·생각 중·발화·오류·종료 상태가 서로 충돌하지 않게 우선순위를 정하고, 화면 복귀 때 현재 상태로 재동기화한다.
고양이 에셋은 더 이상 새 디자인의 기준이 아니다. 외형 확정 전에는 기본 상태 표시로 검증한다. 모션 감소 설정에서도 대화 상태와 조작이 전달돼야 한다.

## 6. 네트워크 복구·통화 인증

Wi-Fi↔모바일망 전환은 곧바로 새 통화 생성으로 처리하지 않는다.
동일 callId/공급자 세션의 ICE 복구·재협상 지원을 먼저 검증한다. 지원되지 않으면 로컬 중지·서버 종료 후 사용자 재시작으로 처리한다.
기존 세션과 새 세션이 동시에 과금되는 자동 재접속은 하지 않는다.
재시도·복구는 서버 deadline 안의 제한된 시간만 허용하고 UI에는 재연결 상태를 표시한다.

통화 시작 응답이 유실되면 인증된 사용자로 callId 상태를 조회한다.
통화 전용 credential이 필요하면 별도 복구 endpoint에서 소유권 확인 후 회전·재발급한다.
이 경로는 공급자 세션을 새로 생성하지 않는다. 기존 credential을 무효화하고 만료 기한을 연장하지 않는다.
회전·동의 철회·로그아웃 뒤 늦은 요청은 서버에서 거부한다.
콜 종료 경로는 생성 권한과 분리해 닫는 요청을 보낼 수 있게 하되, 만료된 인증을 영구 허용하지 않는다.
로그아웃 취소 시에는 새 epoch로 현재 계정의 화면/저장 작업만 재연결한다. 이미 중지한 마이크는 자동 재개하지 않는다.

## 검증 시나리오와 구현 순서

| 시나리오 | 관찰할 결과 |
| --- | --- |
| AI가 말하는 도중 사용자 주제 변경 | 이전 출력·늦은 응답을 폐기하고 최신 주제에 답함 |
| 문장 중간 잠깐 멈춤·말 고침 | 저장 조각 경계를 사용자 턴 종료로 오인하지 않음 |
| 긴 답변 도중 잠금 | 즉시 로컬 중지, 미전달 부분을 들은 답변으로 기억하지 않음 |
| 앱 전환 후 연속 대화와 복귀 | JS 없이 새 답변·기록이 진행되고 화면이 현재 상태와 일치 |
| 기록 저장 후 요약 worker 지연 | 직전 발화를 기억하며 오래된 요약을 최신 사실로 우선하지 않음 |
| 기억 정정/삭제 중 대화 | 오래된 context 응답·Outbox가 내용을 되살리지 않음 |
| Wi-Fi 전환·credential 응답 유실 | 동일 세션 복구 또는 명시적 종료, 중복 생성 없음 |
| 스피커·헤드폰·Bluetooth | 자기 출력 재인식·예상하지 않은 출력·음성과 화면 상태 불일치 없음 |

먼저 네이티브 기술 검증에서 잠금 구분, 배경 새 발화, 재생 차단, 이벤트 식별, 저장소 소유권을 확인한다.
그 결과로 공급자 어댑터 계약을 고정하고, 서버의 맥락/기록/종료/credential 계약을 보완한다.
이후 실제 여러 턴 대화로 지연·기억·성격·말 끊기를 평가한다. 네이티브 빌드 성공만으로 경험 검증을 끝내지 않는다.

구독 결제·선제 알림·다중 캐릭터·3D 렌더러 교체는 이번 세 흐름의 확정 범위가 아니다.
Tolan과 비슷한 느낌을 내기 위해 이 기능들을 한꺼번에 넣을 필요는 없다.
