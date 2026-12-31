# DB

참고 구현: `voice/service/VoiceWatchServiceImpl.java`(트랜잭션), `voice/infrastructure/`, `db/migration/V1__app_account.sql`(앱 계정 권한)

## 연결과 권한

- Postgres에 직접 붙는다(Supabase REST 아님). 앱 계정 `here_api` 하나로 붙고, 테이블 **읽기·쓰기만** 할 수 있다(테이블 구조 변경 불가). 새 테이블도 자동으로 권한이 붙는다(V1).
- **누구의 데이터인지는 Java가 확인한다.** 회원 데이터는 항상 로그인한 회원 ID로 조회한다(`where user_id = 로그인한 회원`). API마다 "다른 회원 데이터에 접근하면 막힌다" 테스트를 둔다.
- 옛 Supabase의 RLS 규칙은 남아 있지만 앱 계정은 거치지 않는다(`bypassrls`). 새 테이블에 RLS 규칙을 만들지 않는다.
- 관리자 계정(postgres)은 앱에 두지 않는다(마이그레이션 단계에서만 씀).

## 트랜잭션

- 서비스 메서드에 `@Transactional`. 조회만 하는 메서드는 `@Transactional(readOnly = true)`(변경 감지·플러시를 건너뛰어 가볍다).
- 시간 제한이 필요한 조회는 쿼리 힌트(`jakarta.persistence.query.timeout`)로. 예: `member/infrastructure/jpa/MemberJpaRepository.java`
- 앱 계정 전체에 15초 쿼리 제한이 걸려 있다(DB 계정 설정).
- 서버는 켜질 때 DB에 붙지 않는다(DB 장애 때도 뜨고 헬스 체크 readiness로 알린다).

## 조회

- 테이블은 Spring Data JPA(`infrastructure/jpa/*JpaRepository`). 서비스는 포트(`service/port/*Repository`)만 안다.
- 쿼리는 모두 `infrastructure/jpa/*JpaRepository`에 둔다(네이티브 쿼리도 `@Query(nativeQuery = true)`). 포트 구현(`…RepositoryImpl`)에서 `EntityManager`로 쿼리를 만들지 않는다.
- 저장소 포트의 메서드 이름도 Spring Data 규칙을 따른다: `find…`, `exists…`, `save`. 잠그는 조회는 `…WithLock`(예: `findCallWithLockById`). `lockCall`처럼 따로 짓지 않는다.
- 동시에 같은 행을 고칠 수 있으면 잠근다: `@Lock(PESSIMISTIC_WRITE)` 또는 `select … for update skip locked`(여러 작업자가 나눠 가질 때).
- 회원 단위 락(`lockMember`)을 이미 잡았으면 그 안에서 행을 또 잠그지 않는다. 읽기만 할 때도 잠그지 않는다.
- SQL이 꼭 필요한 곳(pgvector 기억 검색, `skip locked`)만 네이티브 쿼리. 업무 규칙은 SQL에 넣지 않는다.
- N+1 주의: 목록을 돌며 연관 엔티티를 하나씩 읽지 않는다.

## DB 구조 바꾸기 (팀원 포함)

1. SQL을 `src/main/resources/db/migration/V{다음 번호}__{설명}.sql`로 만든다(설명은 영문 소문자·밑줄, 예: `V11__add_profile_table.sql`).
2. `./gradlew test`로 시험한다. 테스트가 내 컴퓨터의 임시 DB에 모든 SQL 파일을 순서대로 적용한다. 개발 DB 관리 화면은 보기 전용이라 거기서는 시험할 수 없다.
3. PR에 넣는다. SQL이 있는 PR은 서버 담당자가 리뷰어로 지정되고 자동으로 합쳐지지 않는다. 리뷰를 받은 뒤 직접 합친다.
4. 머지되면 자동 배포가 DB를 백업한 뒤 Flyway로 적용한다. 문제가 있으면 배포가 멈추고 지금 버전이 그대로 돈다.

파일을 추가하면 `node server/scripts/check-migrations.mjs --base origin/dev`로 확인한다. PR과 배포 전에도 같은 검사가 돌고, 어기면 실패한다.

- 이름은 `V번호__영문_설명.sql`, 번호는 `dev`에 있는 마지막 번호의 바로 다음. 겹치거나 건너뛰지 않는다.
- 열려 있는 다른 PR이 같은 번호를 쓰면 그 PR이 합쳐진 뒤 다음 번호로 바꾼다.
- 이미 합쳐진 파일은 고치거나 지우지 않는다. 고칠 게 있으면 다음 번호 파일로.
- 위험한 SQL은 막힌다: 테이블·컬럼 삭제, 이름·타입 변경, `truncate`, 조건 없는 `delete`·`update`, `default` 없는 `not null` 컬럼 추가, 글자로 만들어 실행하는 SQL. 실수를 막는 검사라 모두 찾지는 못한다. 마지막 확인은 리뷰로 한다. 꼭 필요하면 서버 담당자(LminWoo99)에게 먼저 알린다. 담당자가 확인한 뒤 PR에 `db-확인` 라벨을 붙인다. **AI는 `db-확인`, `db-수정` 라벨을 직접 붙이지 않는다.**
- 있던 테이블에 열을 더할 때는 비어 있어도 되게(null 허용) 하거나 `default`를 넣는다. 테스트 DB에는 데이터가 없어서 이 실수를 잡지 못하고, 개발 DB에서 배포가 멈춘다.
- 배포에서 SQL이 실패하면 파일을 고치거나 더 만들지 말고 서버 담당자에게 알린다. 실패한 파일은 새 파일로 고칠 수 없어서(앞 파일에서 또 멈춘다), 담당자가 `db-수정` 라벨을 붙인 PR에서 그 파일을 직접 고친다. 이미 적용된 파일에는 쓰지 않는다.
- 열·테이블 삭제는 두 번에 나눈다: 먼저 코드에서 안 쓰게 배포 → 다음 파일에서 삭제.
- 운영 DB에는 SQL을 직접 실행하지 않는다.
- 예전 환경(Supabase)의 SQL은 `here` 저장소 `supabase/migrations`에 있다. 여기로 옮기지 않는다.
