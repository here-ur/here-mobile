import assert from "node:assert/strict";
import { test } from "node:test";
import { findProblems } from "./check-migrations.mjs";

const FIRST = "V1__create_members.sql";
const SECOND = "V2__add_name.sql";
const THIRD = "V3__add_booking.sql";
const SAFE_SQL = "create table booking (id uuid primary key);";
const files = (...names) => new Map(names.map((name) => [name, SAFE_SQL]));

/** V1, V2가 이미 합쳐진 상태에서 after로 바꿨을 때 */
const check = (after, options = {}) => findProblems({ before: files(FIRST, SECOND), after, ...options });

function assertBlocked(problems, expected) {
  assert.equal(problems.length, 1, problems.join("\n"));
  assert.match(problems[0], expected);
}

test("다음 번호로 새 파일을 추가하면 통과한다", () => {
  assert.deepEqual(check(files(FIRST, SECOND, THIRD)), []);
});

test("새 파일 여러 개를 이어진 번호로 추가하면 통과한다", () => {
  assert.deepEqual(check(files(FIRST, SECOND, THIRD, "V4__add_review.sql")), []);
});

test("번호가 10을 넘어도 숫자 순서로 확인한다", () => {
  const names = Array.from({ length: 11 }, (_, index) => `V${index + 1}__step.sql`);
  assert.deepEqual(findProblems({ after: files(...names) }), []);
});

for (const name of ["20261228_add_booking.sql", "V3_add_booking.sql", "V3__예약.sql", "V03__add_booking.sql", "V3__Add.sql", "old/V3__add.sql"]) {
  test(`파일 이름이 ${name}이면 막는다`, () => {
    assertBlocked(check(files(FIRST, SECOND, name)), /형식으로 바꿔 주세요/);
  });
}

test("이미 있는 번호를 쓰면 막는다", () => {
  assertBlocked(check(files(FIRST, SECOND, "V2__add_booking.sql")), /^V2__add_booking.sql: V2 번호가 이미 있어요/);
});

test("이름 순서가 앞서도 새로 추가한 파일의 번호를 바꾸라고 안내한다", () => {
  assertBlocked(check(files(FIRST, "V2__aaa.sql", SECOND)), /^V2__aaa.sql: V2 번호가 이미 있어요/);
});

test("중간 파일을 지우면 지운 파일만 안내한다", () => {
  assertBlocked(check(files(SECOND)), /^V1__create_members.sql: .*지우거나/);
});

test("번호를 건너뛰면 막고 써야 할 번호를 알려 준다", () => {
  assertBlocked(check(files(FIRST, SECOND, "V5__add_booking.sql")), /V3로 바꿔 주세요/);
});

test("이미 합쳐진 파일의 내용을 고치면 막는다", () => {
  const after = files(FIRST, SECOND).set(SECOND, "select 1;");
  assertBlocked(check(after), /이미 합쳐진 SQL 파일을 고쳤어요/);
});

test("이미 합쳐진 파일을 지우면 막는다", () => {
  assertBlocked(check(files(FIRST)), /지우거나 이름을 바꿨어요/);
});

test("이미 합쳐진 파일의 이름을 바꾸면 막는다", () => {
  assertBlocked(check(files(FIRST, "V2__add_nickname.sql")), /지우거나 이름을 바꿨어요/);
});

test("같은 번호가 이미 두 개 합쳐졌으면 하나를 다음 번호로 바꿀 수 있다", () => {
  const before = files(FIRST, SECOND, "V2__add_booking.sql");
  assert.deepEqual(findProblems({ before, after: files(FIRST, SECOND, THIRD) }), []);
});

test("다른 PR이 같은 번호를 쓰고 있으면 막는다", () => {
  const others = [{ pr: "12", name: "V3__add_review.sql" }];
  assertBlocked(check(files(FIRST, SECOND, THIRD), { others }), /PR #12에서 V3을 먼저/);
});

test("다른 PR이 다른 번호를 쓰면 통과한다", () => {
  const others = [{ pr: "12", name: "V4__add_review.sql" }];
  assert.deepEqual(check(files(FIRST, SECOND, THIRD), { others }), []);
});

for (const sql of [
  "alter table members add column nickname text not null;",
  "alter table members add price numeric(10, 2) not null;",
]) {
  test(`default 없이 필수 컬럼을 더하면 막는다: ${sql}`, () => {
    assertBlocked(check(files(FIRST, SECOND).set(THIRD, sql)), /default를 넣거나/);
  });
}

for (const sql of [
  "drop table members;",
  "alter table members drop column name;",
  "alter table members add column nickname text not null default '';",
  "alter table members add column nickname text;",
  "alter table members add constraint name_exists check (nickname is not null);",
  "alter table members add column memo text, alter column nickname set not null;",
  "-- alter table members add column nickname text not null;\nselect 1;",
  "comment on table members is 'alter table members add age int not null';",
]) {
  test(`막지 않는다: ${sql.replaceAll("\n", " ")}`, () => {
    assert.deepEqual(check(files(FIRST, SECOND).set(THIRD, sql)), []);
  });
}

test("$$본문$$ 안에서 default 없이 필수 컬럼을 더해도 막는다", () => {
  const sql = "do $$ begin alter table members add age int not null; end $$;";
  assertBlocked(check(files(FIRST, SECOND).set(THIRD, sql)), /default를 넣거나/);
});

test("배포에서 실패한 파일은 첫 줄에 이유를 적으면 고칠 수 있다", () => {
  const after = files(FIRST, SECOND).set(SECOND, "-- 배포 실패 수정: default 추가\nselect 1;");
  assert.deepEqual(check(after), []);
});

test("이유를 비워 두면 이미 합쳐진 파일을 고칠 수 없다", () => {
  const after = files(FIRST, SECOND).set(SECOND, "-- 배포 실패 수정:\nselect 1;");
  assertBlocked(check(after), /이미 합쳐진 SQL 파일을 고쳤어요/);
});
