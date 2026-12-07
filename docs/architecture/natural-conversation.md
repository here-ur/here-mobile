# 자연스러운 대화 실행 설계

상태: 구현 전 설계. 2026-12-07.
이 문서는 [런타임 검토](companion-runtime.md)의 발견 사항을 구현 가능한 동작·상태·계약으로 구체화한다.
성격과 말투는 [대화 정체성과 화면 표현](behavior-and-presentation.md)의 보존 기준을 따른다.
잠금·백그라운드·과금 종료는 [음성 생명주기](voice-lifecycle.md)를 따른다.
새 API와 이벤트명은 내부 계약 제안이며 현재 공급자가 제공하는 기능이라고 간주하지 않는다.

## 사용자가 경험할 동작

| 상황 | 앱 동작 |
| --- | --- |
| 사용자가 대화를 시작 | 연결 상태를 표시하고 실제 통화 시작 후 짧게 인사. 사용자가 먼저 말하면 인사를 중단하고 듣기 |
| 문장 사이 잠시 멈춤 | 침묵 하나로 의미상 턴 종료를 확정하지 않고 이어 말하기 허용 |
| AI 답변 도중 사용자가 말함 | 출력을 멈추고 사용자의 말을 우선. 이전 답변을 나중에 이어 재생하지 않음 |
| 사용자가 방금 한 말을 정정 | 최신 정정을 기준으로 답변. 이전 초안과 늦게 온 응답은 폐기 |
| 답변 준비가 길어짐 | 준비 중 상태 표시. 과장된 반응·반복 맞장구로 대기 시간을 채우지 않음 |
| 다른 앱으로 이동 | 같은 통화에서 듣기·응답·기록을 유지. 화면 효과만 중단 |
| 화면 잠금 | 입력·출력 중지 후 서버 종료 요청. 잠금 해제만으로 재시작하지 않음 |
| 통화에서 글 대화로 이동 | 같은 성격·기억 사용. 동시 응답 충돌을 막기 위해 통화 종료 확인 후 글 전송 |

음성 중 화면 이동은 통화를 끝내지 않는다. 글 입력 초안은 허용하되 전송은 통화 종료 뒤로 제한하는 기존 설계안을 유지한다.
동일 통화의 복귀·네트워크 복구에서는 새 인사를 하지 않는다. 새 callId로 사용자가 시작한 통화에만 시작 인사를 허용한다.

## 실행 책임

| 소유자 | 책임 | 소유하지 않는 것 |
| --- | --- | --- |
| VoiceCoordinator | 사용자 명령·계정 epoch·화면에 제공할 통화 상태 | 매 프레임 오디오 처리 |
| Native ConversationRuntime | 이벤트 직렬 처리, 복귀 snapshot, 각 처리기의 수명 | 서버의 회원·동의·사용량 판단 |
| MediaEngine | 마이크·오디오 출력·에코 처리·재생 gate·네트워크 연결 | 성격 프롬프트·장기 기억 |
| TurnCoordinator | 발화/응답 revision, 오래된 작업 무효화, 다음 답변 허용 | 화면 디자인 |
| CallApiClient | context·delegate·기록 요청, 자격 증명 복구, 안전한 재시도 | 별도 refresh-token 갱신 루프 |
| AccountStore | 글·음성의 DB transaction, 조각·delivery event·Outbox | 모델 호출 |
| PresentationController | 상태·실제 출력 신호를 디자인에 맞게 표시 | 통화 종료·저장·다음 발화 판단 |

명령 처리와 상태 변경은 네이티브의 직렬 실행기 한 곳에서 수행한다. 긴 네트워크 작업과 오디오 콜백은
실행기를 막지 않고 결과 이벤트로 돌아온다. 이벤트마다 현재 계정·통화·revision을 다시 검사한다.
iOS와 Android는 동일한 이벤트·상태·복구 계약 및 QA fixture를 공유하고, 오디오/잠금/저장소 구현만 플랫폼별로 둔다.
Swift 코드를 Android에 그대로 재사용한다고 가정하지 않는다.

## 답변을 허용하는 조건

생성 요청은 다음 키를 고정한다.

```text
ResponseKey = {
  accountEpoch,
  callId,
  turnId,               // 앱이 만든 의미상 발화 작업 ID
  inputRevision,        // 이 작업에 사용한 입력 스냅샷
  contextId,
  contextRevision,      // 서버가 발급한 맥락 버전
  responseId            // 생성 시도 ID; 같은 요청 재시도에서는 유지
}
```

답변을 재생하려면 현재 계정·통화·입력·맥락 버전이 일치하고, 출력 gate가 열려 있으며,
해당 responseId가 현재 승인된 응답이어야 한다. 종료·동의 변경·잠금·새 발화 뒤에는 옛 응답을 승인하지 않는다.
서버 결과 저장 성공이나 공급자 ACK만으로 gate를 열지 않는다.

동일 통화 안에 유효한 응답 생성 슬롯은 하나만 둔다. 취소해도 서버에서 끝나는 옛 요청은 있을 수 있지만
그 결과는 새 슬롯을 차지하거나 출력하지 못한다. `AbortController.abort()`를 공급자 과금 취소 증거로 쓰지 않는다.
같은 responseId에 다른 본문/입력 revision을 보내면 서버는 충돌로 거부한다.
공급자 delegationId는 생성 시도의 유일 키로 사용하지 않는다. 같은 delegation에 최신 입력으로 다시 답해야 할 수 있으므로
입력이 바뀐 새 생성은 새 responseId를 만들고, 전송 실패 재시도만 기존 responseId를 유지한다.

## 발화·응답 상태 전이

통화 lifecycle과 별도로 다음 응답 상태를 둔다. 마이크 음소거와 네트워크 상태도 독립된 값이다.

| 현재 상태 | 이벤트 | 다음 상태와 실행 |
| --- | --- | --- |
| ready 또는 playing | speech_candidate | 출력 gate를 임시 차단하고 입력 확인. 후보만으로 새 모델 요청을 만들지 않음 |
| 입력 확인 중 | speech_rejected | 이전 응답은 재개하지 않음. 현재 generation을 닫고 ready로 복귀; 불필요한 중단 빈도를 QA |
| 입력 확인 중 | speech_confirmed | capturing. 이전 응답 무효화·출력 배출, turnId 확보 |
| capturing | transcript_delta/correction | 입력 원문 갱신. 새 의미 변경에 inputRevision 증가; 값이 같은 중복 delta는 무시 |
| capturing | input_ready_candidate | preparing. 현재 입력을 스냅샷으로 고정하고 맥락 준비 |
| preparing 또는 generating | 사용자가 이어 말함/정정 | capturing. 기존 요청 취소 시도·결과 폐기. 최신 입력으로 다시 준비 |
| preparing | context_ready | 모든 키가 유효하면 generating. 같은 입력에 중복 생성하지 않음 |
| generating | reply_ready | 출력이 안전하게 비워졌고 버전이 맞으면 queued_output |
| queued_output | 실제 첫 출력 프레임 | playing. 기기 재생 시작을 기록 |
| playing | 검증 가능한 출력 완료 | ready. 재생 완료 기록 |
| 모든 진행 상태 | stop/lock/revocation/interruption | 출력·입력 중지, 현재 응답 무효화, 통화 종료 흐름 |
| 모든 진행 상태 | 연결 복구 필요 | recovering. 출력 차단, 동일 세션 복구 또는 종료 |

speech_candidate에서 차단한 뒤에는 무효화될 수 있는 옛 오디오를 다시 켜지 않는 보수적 기본안이다.
이로 인한 오탐 중단은 입력 신호·에코 처리·실기기 튜닝으로 줄인다. 안전한 무손실 재개가 입증되면 별도 정책으로 개선한다.
VAD 임계값·침묵 길이·복구 제한 시간은 실측 후 설정한다. 이 문서에서 임의의 숫자로 자연스러움을 정의하지 않는다.
무한 대기를 피하려면 구현 시 모든 대기 상태에 기한과 실패 전이를 설정해야 하며, 미설정은 배포 검사에서 거부한다.

`input_ready_candidate`는 ASR/VAD/공급자 이벤트를 어댑터가 해석한 앱 내부 사건이다.
현재 공급자의 명시적 턴 완료 신호가 있다고 가정하지 않는다. 늦은 이어 말하기는 반드시 기존 응답을 취소할 수 있어야 한다.
침묵마다 새 모델 요청을 발행하거나 transcript 문자마다 맥락 분석을 시작하지 않는다.
동일 입력 스냅샷의 맥락 준비는 합치고, 더 최신 입력만 남기는 방식으로 대기 작업을 정리한다.

## 응답 경로는 하나로 조정한다

현재 웹에는 Live 출력과 별도 delegate 답변을 연결하는 경로가 있다. 모바일에서는 둘이 독립적으로 답하게 두지 않는다.
사용자 발화에 대한 본문 응답은 서버의 최신 맥락을 거친 승인된 responseId에 귀속돼야 한다.
준비 중 생성된 옛 Live 출력·임의 맞장구가 gate 뒤에 쌓였다가 재생되면 안 된다.
시작 인사는 별도 `greeting` kind로 식별하고 사용자 발화가 확인되면 즉시 무효화한다.

ProviderAdapter는 다음 capability를 실제 통신으로 확인한다.

| capability | 확인 내용 | 지원되지 않을 때 |
| --- | --- | --- |
| speech observation | 입력/출력 구분과 발화 감지 신뢰성 | 네이티브 입력 신호로 보완하고 에코·잡음 평가 |
| transcript identity | event ID·시간 구간·정정 식별 | 앱 segment ID와 수신 순번 사용; 모호한 중복은 표시 |
| output cancellation | 옛 생성/오디오 중단·버퍼 폐기 | gate 차단 후 배출 검증; 안전한 분리가 안 되면 종료 |
| response correlation | 오디오·transcript를 responseId와 연결 | 단일 출력 슬롯으로 제한. 그래도 구분 불가하면 경험 검증 미통과 |
| playback completion | 출력 시작/완료·텍스트 구간 매핑 | delivery_unknown 사용, 정확한 들은 문장을 추정하지 않음 |
| session resume | 같은 공급자 세션의 네트워크 복구 | 새 통화 자동 생성 없이 종료 후 사용자 재시작 |

현재 프로토콜로 승인된 응답만 출력하는 것을 보장할 수 없다면 문서상 구현 완료로 처리하지 않는다.
공급자 변경 또는 다른 음성 경로는 그때 별도로 비교한다. 이번 설계는 모델/공급자 교체를 확정하지 않는다.

## 맥락 준비와 지연

```mermaid
sequenceDiagram
  participant U as 사용자
  participant R as Native Runtime
  participant S as Here 서버
  participant P as 음성 공급자
  U->>R: 발화와 정정
  R->>R: 입력 스냅샷 고정
  R->>S: context 요청(inputRevision)
  S->>S: 기존 성격·최근 대화·기억·톤 구성
  S-->>R: ContextEnvelope
  R->>S: 승인된 맥락으로 응답 요청(responseId)
  S-->>R: 응답과 버전 키
  R->>R: 최신 키·출력 gate 검증
  R->>P: 승인된 응답 전달
  P-->>R: 오디오와 transcript 이벤트
  R->>R: 실제 재생·기록·화면 반영
```

흐름도는 논리 순서다. context와 delegate를 매번 별도 왕복해야 한다는 뜻은 아니다.
단일 서버 작업이 맥락 준비와 답변 생성을 수행하고 동일 envelope를 재사용하는 경로를 우선한다.
현재처럼 context API와 delegate 내부에서 맥락을 중복 계산할 가능성은 구현 전에 제거한다.
client가 전달한 context 문자열을 서버 권한·성격 지침으로 신뢰하지 않고 서버 소유 contextId로 조회한다.

ContextEnvelope 기본 필드:

```text
contextId, contextRevision, personaVersion, promptVersion, consentVersion,
transcriptWatermark, includedMessageIds,
recentMessages, summary, retrievedMemories, toneGuidance
```

`transcriptWatermark`는 서버가 확인한 저장 revision이다. UUID 크기나 기기 시각을 최신순 근거로 쓰지 않는다.
맥락에 이미 포함한 messageId를 제외하고 이후 로컬 사용자 조각을 합친다.
요약 worker가 늦어도 최근 발화 원문을 유지하고, 새 정정을 오래된 요약보다 우선한다.
부분적으로 재생되거나 전달이 불확실한 AI 문장을 사용자와 합의한 사실로 넣지 않는다.
같은 맥락 준비 중에도 동의/기억 삭제 revision이 바뀌면 반환 결과를 재검증한다.

기억 조회 실패를 정상적인 “관련 기억 없음”으로 숨기지 않는다. 현재 필수 맥락 오류 종료 정책을 유지한다.
기억 없이 대화를 계속하는 대체 정책은 이번 변경에서 도입하지 않는다.
지연 단축은 중복 작업 제거·독립 조회 병렬화·불필요한 왕복 제거부터 한다.
성격과 기억을 생략하거나 말투를 바꿔 속도를 얻는 방식은 보존 기준에 어긋난다.

## 모바일 서버 계약

아래 경로명은 구현안이다. 기존 웹 계약과 분리하고 인증된 사용자+callId 소유권을 서버에서 확인한다.

| 제안 경로 | 요청 핵심 | 응답/규칙 |
| --- | --- | --- |
| `POST /api/mobile/voice/calls/:callId/responses` | protocolVersion, responseId, turnId, inputRevision, delegationId?, 최근 입력 segment 목록, contextId? | operationStatus, ResponseKey, ContextEnvelope, reply?, deliveryPolicy. 동일 작업은 저장된 상태/결과를 반환 |
| `GET /api/mobile/voice/calls/:callId/responses/:responseId` | 통화 인증 | 생성 중/완료/실패/결과 불명 상태. 읽기가 새 생성을 유발하지 않음 |
| `POST /api/mobile/voice/calls/:callId/events` | batchId, 고정 event 목록(eventId, sequence, kind, segment/response 참조) | acceptedEventIds, storeRevision, contextRevision. 정확히 같은 batch 재전송은 같은 결과 |
| `GET /api/mobile/voice/calls/:callId/snapshot` | 통화 인증 | 서버 통화 상태·기한·terminalConfirmed·저장 revision. 실제 오디오 재생 상태는 기기에서 관측 |

contextId가 없으면 서버 작업 안에서 맥락을 한 번 준비하고 결과에 키를 채운다.
contextId가 있으면 사용자·입력 snapshot·동의·revision이 맞는 서버 소유 맥락인지 검증한다.
응답을 받은 앱은 최신 입력과 서버의 현재 contextRevision에 맞는지 확인한 후에만 ResponseKey를 승인한다.
`responseId`의 유일 제약은 사용자+callId 범위에 둔다. 본문 해시 불일치는 409, 접근 불가와 작업 부재는 생성 실패와 구분한다.

operationStatus는 accepted/processing/completed/failed/unknown이다.
생성 실패와 기록 실패는 별개이며 작업 재조회로 공급자 재호출을 일으키지 않는다.
공급자 실행 후 서버가 결과를 잃으면 unknown으로 남겨 중복 과금 가능성을 숨기지 않는다.
형식·길이·순번·참조 소유권·전송 빈도를 검증한다. 클라이언트가 보낸 재생 상태를 과금 종료나 권한 판단에 사용하지 않는다.
kind별 입력 schema를 고정하고 임의 프롬프트·instructions·모델/도구 설정을 요청에서 받지 않는다.

API와 네이티브 모듈은 protocolVersion을 명시한다. 앱은 필수 계약이 없으면 기능 불가 상태를 표시한다.
미지원 버전에서 기존 `/api/live` 호출로 조용히 우회해 응답 무효화·기록 보장을 잃지 않는다.
기존 웹은 기존 API로 유지하고, 모바일 신규 계약을 배포한 뒤 앱을 연결한다.
DB migration·서버 배포·앱 연결·실기기 검증은 각각 별도 완료 상태로 관리한다.

## 기록과 기억 반영

transcript 저장과 응답 전달 상태를 분리한다. 생성된 전체 답변을 실제로 전달한 답변으로 저장하지 않는다.

| 데이터 | 저장 규칙 |
| --- | --- |
| 입력 transcript partial | 로컬 임시 조각. 정정 가능; 아직 서버 확정 기록 아님 |
| settled segment | segmentId와 내용을 고정해 Outbox에 넣음. 이후 같은 ID의 본문을 바꾸지 않음 |
| 뒤늦은 정정 | 새 이벤트/조각에 replacesSegmentId를 연결. 서버 계약 도입 전에는 기존 기록 덮어쓰기 금지 |
| 생성 응답 | responseId에 원문 저장. 재생 증거와 별도이며 접근·보존 정책 적용 |
| delivery event | generation·segment·순번·재생/중단/unknown 상태. 원문을 바꾸지 않는 별도 이벤트 |
| 장기 기억 입력 | 사용자 발화와 전달 상태가 검증된 AI 발언을 구분해 worker에 전달 |

기존 `/api/conversations`는 immutable batch fingerprint를 사용한다. 같은 배치를 수정해 재전송하지 않는다.
모바일용 transcript/delivery 계약은 append-only 이벤트에 idempotency key를 부여하고,
서버가 현재 유효한 기록을 projection으로 만든다. 뒤늦은 낮은 revision이 최신 상태를 덮지 못한다.
기록 변경·정정·삭제는 파생 기억·요약의 revision을 무효화한다. 기존 배치 업로드가 삭제 내용을 되살리지 않게 한다.
새 계약 도입 전에는 재생 범위가 불확실한 AI 출력의 장기 기억 등록을 보류하는 제한을 명시한다.

음성 조각의 정확한 텍스트/재생 매핑을 할 수 없으면 보수적으로 interrupted/unknown을 보존한다.
정확히 어느 단어까지 들었는지 추정하여 문장을 자르지 않는다. 사용자에게 보이는 자막도 확정/진행/중단 상태를 구분한다.
계정 전환 뒤 옛 이벤트를 업로드하지 않는다. 암호화 키가 잠겨도 종료를 늦추거나 평문으로 우회하지 않는다.

## 복구와 관찰

통화 재진입은 snapshot `{accountEpoch, callId, sequence, lifecycle, inputState, responseState, activeResponseKey,
microphoneMuted, outputGate, networkState, transcriptCursor}`로 동기화한다.
화면이 놓친 과거 애니메이션을 모두 재생하지 않고 현재 상태만 표현한다.
음소거는 명시적 해제 전까지 유지한다. 중단된 응답을 foreground 복귀만으로 다시 시작하지 않는다.

관찰 이벤트는 입력 확인·맥락 시작/종료·생성 시작/종료·첫 기기 출력·중단·종료 요청·서버 종료 확인을 포함한다.
기기 단계는 monotonic clock으로 측정하고 서버 단계는 별도 duration으로 보고한다.
단계별 기한 초과·context 미일치·stale response 폐기·중복 event 수를 기록한다.
로그에는 원문·오디오·인증정보를 넣지 않는다. 실제 사용자 자료 대신 동의된 테스트 fixture로 재현한다.

## 구현 단위와 완료 조건

| 순서 | 구현 단위 | 완료 증거 |
| --- | --- | --- |
| 먼저 | iPhone ProviderAdapter 기술 검증 | 앱 전환·잠금·말 끊기·응답 상관관계의 실제 event trace |
| 다음 | TurnCoordinator와 native snapshot | 이벤트 재생 fixture에서 지연/중복/역순 응답을 폐기하는 상태 전이 검증 |
| 다음 | 서버 context/response 작업 계약 | 동일 입력 중복 요청·맥락 변경·credential 유실을 포함한 계약 테스트 |
| 다음 | AccountStore와 delivery projection | 종료/재실행·정정·삭제 중 동기화가 중복·복원 없이 동작 |
| 다음 | 디자인 중립 PresentationAdapter | 시각 리소스 없이도 상태·자막·음소거·종료 조작 가능 |
| 마지막 | 실제 여러 턴 대화 평가 | [QA 시나리오](natural-conversation-qa.md)의 기기·실행일·결과·증거 기록 |

목표 수치와 새 외형이 미정이어도 상태 계약과 event fixture는 개발할 수 있다.
단, iOS 잠금 구분과 공급자 출력 제어가 기술 검증을 통과하기 전에는 전체 경험 지원을 약속하지 않는다.
