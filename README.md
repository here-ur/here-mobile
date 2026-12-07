# Here 모바일

React Native + Expo 기반 앱. iOS부터 개발하고 Android는 같은 코드 기반으로 확장한다.
이 저장소는 모바일 전용이다. 웹과 서버 API는 별도 [here-ur/here](https://github.com/here-ur/here) 저장소의 Next.js 앱으로 유지한다.

## 현재 범위

- Expo SDK 58, TypeScript, Expo Router, Development Build 설정
- 기존 고양이 원본을 사용하는 초기 실행 화면
- 개발·미리보기·운영별 앱 이름, 식별자, URL scheme, API 주소
- 타입 검사, ESLint, iOS JavaScript 번들 생성 CI
- 로그인, API 호출, 음성, 기록, 캐릭터 애니메이션은 아직 미구현

2026-12-07 설계 결정: 성격 기준·말투는 유지하고 고양이 디자인 컨셉은 폐기한다.
현재 초기 화면과 splash의 고양이는 이전 설정용 placeholder이며 아직 교체하지 않았다.
새 외형이 없어도 대화 기능을 개발할 수 있도록 [대화 실행 설계](docs/architecture/natural-conversation.md)와
[정체성·표현 분리](docs/architecture/behavior-and-presentation.md)를 적용한다.

## 로컬 실행

Node.js 24 LTS와 Xcode/iOS Simulator를 사용한다.

네이티브 빌드는 **영문 경로의 체크아웃**에서 실행한다. 현재 macOS의 CocoaPods 1.17.0/Ruby 4.0.10 조합에서
한글 경로를 사용하면 Hermes podspec의 `ASCII-8BIT`/`UTF-8` 인코딩 오류가 발생했다.
`LANG`·`LC_ALL` 변경으로 해결되지 않았다. JavaScript 검사와 번들 생성은 한글 경로에서도 통과했다.
현재 로컬 저장소는 `/Users/cj/Desktop/here/work/here-mobile`이다.
이전 한글 경로의 생성 파일은 정리하고 이 경로에서 iOS 프로젝트를 재생성한다.

```sh
cd here-mobile
npm ci
npm run ios
```

처음 실행하면 iOS 네이티브 프로젝트와 개발 앱을 생성하고 시뮬레이터에 설치한다.
CocoaPods가 필요하며 Expo가 설치를 안내할 수 있다. 다음부터 JS 작업만 할 때는 `npm start`로 Metro를 실행한다.
네이티브 의존성 또는 앱 설정을 바꾸면 개발 앱을 다시 빌드한다.
실제 iPhone 설치에는 Apple 개발 서명 설정이 필요하다. `npm run ios -- --device`로 기기를 선택한다.

Expo Go가 아닌 개발 앱을 기준으로 한다.

## 환경

환경변수 없이 실행하면 개발 환경을 사용한다. 변경할 때만 `.env.example`을 `.env.local`로 복사한다.

| APP_VARIANT | 앱 이름 | 기본 API | 식별자 접미사 | URL scheme |
| --- | --- | --- | --- | --- |
| development | Here Dev | https://here-dev.vercel.app | .dev | here-dev |
| preview | Here Preview | https://here-dev.vercel.app | .preview | here-preview |
| production | Here | https://here-prod.vercel.app | 없음 | here |

`HERE_API_BASE_URL`로 API 주소를 바꿀 수 있다. 앱에서는 `src/config.ts`의 `appConfig`를 사용한다.
아직 API 호출을 하지 않으므로 이 설정만으로 서버 연결이 검증된 것은 아니다.
`APP_IDENTIFIER` 기본값 `com.hereur.here`는 로컬 개발용 임시 식별자다.
운영 빌드는 Apple 팀에 등록한 `APP_IDENTIFIER`를 명시해야 설정이 통과한다.
`NODE_ENV`로 서버 환경을 구분하지 않는다. Release 방식의 preview 빌드도 개발 서버를 사용한다.

앱 설정과 번들에 들어가는 값은 공개된다. AI 공급자 키, Supabase secret/service-role 키, 서명 인증서를 넣지 않는다.
OAuth redirect 등록, Apple 로그인, 마이크 권한은 해당 기능 구현 단계에서 설정한다.

## 빌드·배포

`eas.json` 프로필:

- `development`: 실제 기기용 개발 앱, 개발 서버
- `simulator`: 시뮬레이터용 개발 앱, 개발 서버
- `preview`: 내부 배포용 Release 앱, 개발 서버
- `production`: 스토어용 앱, 운영 서버

클라우드 빌드를 시작하기 전 Expo 계정/프로젝트 연결(`eas init`), Apple 팀, 최종 앱 식별자와 서명을 설정한다.
현재 저장소 설정은 프로젝트 생성·앱 등록·인증서 발급·TestFlight 업로드를 수행하지 않는다.
`assets/icon.png`는 Expo 샘플 아이콘이다. 출시 전 정식 아이콘으로 교체한다.

`ios/`와 `android/`는 Expo가 생성하는 산출물이며 Git에 포함하지 않는다.
네이티브 변경은 `app.config.ts` 또는 config plugin에 기록한다.
앱 변형을 바꿀 때는 `APP_VARIANT=preview npx expo prebuild --clean`처럼 동일한 환경으로 재생성한 뒤 빌드한다.

### SDK 58 초기 실행 설정

현재 템플릿은 `SceneDelegate.swift`에 `@objc(SceneDelegate)`를 선언하지만 Info.plist에는
`$(PRODUCT_MODULE_NAME).SceneDelegate`를 지정해 시뮬레이터에서 검은 화면이 발생했다.
생성된 앱 바이너리의 클래스 이름이 `SceneDelegate`임을 확인하고, `app.config.ts`의
`UIApplicationSceneManifest`에서 해당 이름을 명시한다. 생성된 Swift 파일을 직접 수정하지 않는다.
Expo SDK/네이티브 템플릿을 업그레이드할 때 이 설정이 계속 필요한지 재검증한다.
[Expo의 scene life cycle 안내](https://github.com/expo/fyi/blob/main/ios-scene-lifecycle.md)를 참고한다.

## 검증

```sh
npm run check
npm run doctor
npm run export:ios
```

`export:ios`는 JS/에셋 번들 검사이며 네이티브 컴파일이나 실기기 검증을 대체하지 않는다.
PR과 main push에서는 `.github/workflows/ci.yml`이 타입·린트·iOS 번들을 검사한다.
이 저장소에서 웹 빌드나 DB migration을 수행하지 않는다.

2026-12-07 로컬 검증:

- 타입 검사·ESLint 통과, Expo Doctor 20개 검사 통과
- iOS 네이티브 Debug 빌드 및 iPhone 17 Pro / iOS 26.5 Simulator 설치 통과
- Development Build에서 Here 제목·고양이·초기 안내 문구 렌더링 확인
- 실물 iPhone, Release 빌드, 로그인·음성·서버 연결, TestFlight는 아직 검증하지 않음

## 다음 작업

[핵심 흐름 설계](docs/architecture/README.md)에 인증·대화 기록·음성 생명주기와 필요한 서버 계약을 정리했다.
아직 구현 전 설계이며 기존 API만으로 생성 중복 방지나 정확한 통화 종료 확인이 완성되는 것은 아니다.

1. 실제 iPhone에서 음성 앱 전환 유지·화면 잠금 종료의 구현 가능성 검증
2. 암호화 로컬 저장소·로그인 복귀·세션 유지 구현
3. 생성 요청 복구·저장 확인·통화 종료 확정·백그라운드 인증의 서버 계약 보완
4. 글 대화·기록·네이티브 음성 연결 후 온보딩·홈 화면 구현
5. 사용량·오디오 중단·오류 복구와 TestFlight QA (`/api/realtime`은 폐기됨)

## 참고

- [Expo Development Build](https://docs.expo.dev/develop/development-builds/introduction/)
- [Expo Router 설치](https://docs.expo.dev/router/installation/)
- [앱 환경별 빌드](https://docs.expo.dev/build-reference/variants/)

`LICENSE`는 Expo 템플릿의 원본 고지다. Here에서 복사한 캐릭터 에셋의 라이선스를 변경하지 않는다.
`assets/cat.png`의 원본은 `here-ur/here` 커밋 `e89ecdf`의 `public/home/main-cat.png`다.
