# Here

Here 앱과 서버를 함께 두는 저장소. 기존 웹은 별도 [here-ur/here](https://github.com/here-ur/here) 저장소에 유지한다.

- **앱**: Expo SDK 58 / React Native 기반 iOS·Android 공통 대화 앱. iOS부터 실제 대화를 검증한다.
- **서버**: Java 21 / Spring Boot, PostgreSQL. 앱은 아직 기존 웹 서버를 부르며, 이 서버로 옮기는 중이다.

## 저장소 구조

```
├── src/            앱 화면과 기능 (화면 경로는 src/app, 기능은 src/features)
├── modules/        앱에서 쓰는 네이티브 음성 모듈
├── tests/          앱 테스트
├── docs/           앱 구조와 음성 문서
├── prototypes/     앱에 넣기 전 실험
├── server/         Spring 서버
│   ├── docs/       서버 구조·DB·API·배포 문서
│   ├── scripts/    SQL 파일 검사
│   └── src/main/resources/
│       ├── db/migration/   DB 구조를 바꾸는 SQL
│       └── prompts/        AI 지시문
└── .github/        PR 검사, 서버 배포, 브랜치 규칙
```

## 작업 방법

| 고칠 것 | 위치 | 먼저 읽을 문서 |
| --- | --- | --- |
| 앱 | `src/` | [AGENTS.md](AGENTS.md) |
| 서버 | `server/` | [server/AGENTS.md](server/AGENTS.md) |
| DB 구조 | `server/src/main/resources/db/migration/` | [server/docs/DATABASE.md](server/docs/DATABASE.md) |

- `dev`에서 브랜치를 만들고 `dev`로 PR을 보낸다. 앱과 서버를 같이 고치면 PR 하나에 넣는다.
- `dev`에 합치면 서버 변경은 개발 서버에 자동으로 배포되고, 새 SQL은 개발 DB에 실행된다.
- `main`에는 `dev`와 `hotfix/*`만 합친다.

## 앱: 현재 구현

- Libraries.dev Voice 기준으로 교체한 어두운 화면, 로그인·동의 시트, 마이크·종료 조작
- 홈 하단 `+ / 채팅 / 마이크`, 상단 메뉴·계정, 채팅·음성 전환
- 기존 Here 서버의 텍스트 답변·대화 기록 페이지 조회, 계정별 SQLCipher 저장과 기록 동기화
- Voice 디자인을 Skia로 이식한 공통 음성 시각화
- 기존 Here 이메일·카카오 로그인, PKCE S256, SQLCipher와 SecureStore
- react-native-webrtc와 공통 TypeScript 통화·맥락·delegation 런타임
- 사용자 발언의 암호화 저장 대기열, 동일 ID 저장 재시도, 미확정 종료 복구

고양이 이미지와 기존 splash 디자인을 제거했다. 서버의 성격·말투 프롬프트는 변경하지 않았다.
이 빌드는 음성 통합 테스트용이다. 실제 대화 품질과 앱 전환·잠금 동작 검증이 끝난 제품은 아니다.
구현 범위와 QA 기록은 [앱 구조와 채팅](docs/app-shell.md), [음성 테스트](docs/voice-test.md)를 참고한다.

## 앱: 실행

Node.js 24, Xcode, CocoaPods를 사용한다.
현재 CocoaPods/Ruby 조합에서 한글 체크아웃 경로는 인코딩 오류가 발생했으므로 영문 경로를 사용한다.

```sh
npm ci
cp .env.example .env.local
# 개발 프로젝트의 공개 Supabase URL / publishable key 입력
npm run ios
```

Here Dev에서 기존 계정으로 로그인하고 마이크를 누른다. 필요한 대화 동의와 마이크 권한을 확인한다.
Expo Go에서는 실행할 수 없다. 네이티브 코드가 포함된 개발 빌드가 필요하다.
JS만 바꿀 때는 `npm start`, 네이티브 코드·의존성·앱 설정을 바꾸면 `npm run ios`로 다시 빌드한다.
실제 iPhone은 Apple 개발 서명을 설정한 뒤 `npm run ios -- --device`로 설치한다.

## 앱: 플랫폼과 라이브러리

[Voice](https://libraries.dev/voice)의 공식 React Native 배포판을 사용한 것은 아니다.
원본 MIT 디자인을 React Native/Skia 공통 렌더러로 이식했다.
[원본 고지](src/features/voice/glow/vendor/NOTICE.md)에 출처와 변경 범위를 기록한다.
화면·통화 정책·맥락·저장·시각화는 iOS/Android가 같은 코드를 사용한다.
Swift/Kotlin은 OS 오디오·잠금·중단·background execution만 맡는다.
Android foreground service도 포함하지만 실제 기기 QA는 별도다.

카카오 로그인에는 개발 Supabase Redirect URLs에 `here-dev://auth/callback`을 등록한다.
preview/production은 해당 scheme의 정확한 콜백 주소를 별도로 등록한다.
Android 로컬 실행은 JDK 17과 Android SDK를 설치한 뒤 `npm run android`를 사용한다.

## 앱: 환경

| APP_VARIANT | 앱 이름 | 기본 API | 식별자 접미사 | URL scheme |
| --- | --- | --- | --- | --- |
| development | Here Dev | https://here-dev.vercel.app | .dev | here-dev |
| preview | Here Preview | https://here-dev.vercel.app | .preview | here-preview |
| production | Here | https://here-prod.vercel.app | 없음 | here |

환경변수 없이 화면은 열 수 있지만 로그인에는 `HERE_SUPABASE_URL`과 `HERE_SUPABASE_PUBLISHABLE_KEY`가 필요하다.
API와 Supabase 프로젝트는 같은 개발 환경을 가리켜야 한다. `HERE_API_BASE_URL`로 API를 변경한다.
`app.config.ts`와 `extra`는 공개된다. 비밀번호·공급자 키·secret/service-role 키를 넣지 않는다.
운영 빌드는 Apple 팀에 등록한 `APP_IDENTIFIER`를 명시한다. 현재 기본값은 로컬용 임시 식별자다.

`eas.json`에는 development / simulator / preview / production 프로필만 준비돼 있다.
EAS 프로젝트 연결·인증서 발급·TestFlight 업로드·운영 배포는 수행하지 않았다.
`assets/icon.png`는 Expo 샘플이므로 출시 전에 교체한다.

`ios/`와 `android/`는 생성물이므로 Git에서 제외한다. 네이티브 변경은 로컬 모듈 또는 앱 설정에 기록한다.
앱 변형을 바꾸면 같은 환경변수로 `npx expo prebuild --clean` 후 빌드한다.
SDK 58 템플릿의 실제 Objective-C 클래스 이름에 맞춰 `SceneDelegate`를 앱 설정에 명시했다.
SDK 업그레이드 시 이 보정이 계속 필요한지 확인한다.

## 앱: 검증

```sh
npm run check
npm run doctor
npm run export:ios
npm run export:android
npm test  # 공통 런타임·대화 경쟁·저장 정책
```

JS 번들 성공은 네이티브 컴파일·음성 왕복 성공을 뜻하지 않는다.
[QA 기록](docs/voice-test.md#검증-기록)에서 실제 확인과 미검증 범위를 구분한다.
전체 목표 설계는 [아키텍처 문서](docs/architecture/README.md)를 참고한다.

## 서버: 실행과 검증

JDK 21이 필요하다. 테스트는 임시 DB를 직접 띄우므로 DB를 따로 설치하지 않아도 된다.

```sh
cd server
./gradlew test
```

로컬 실행에 필요한 설정과 비밀값은 [설정 문서](server/docs/CONFIG.md)를 참고한다.
