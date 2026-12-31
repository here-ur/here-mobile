import assert from "node:assert/strict";
import { test } from "node:test";
import { findProblems, riskyReasons } from "./check-migrations.mjs";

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

test("위험한 SQL은 막고 라벨을 안내한다", () => {
  const after = files(FIRST, SECOND).set(THIRD, "drop table members;");
  assertBlocked(check(after), /db-확인 라벨/);
});

test("db-확인 라벨이 있으면 위험한 SQL도 통과한다", () => {
  const after = files(FIRST, SECOND).set(THIRD, "drop table members;");
  assert.deepEqual(check(after, { allowRisky: true }), []);
});

test("db-확인 라벨이 있어도 번호가 틀리면 막는다", () => {
  assertBlocked(check(files(FIRST, SECOND, "V5__add.sql"), { allowRisky: true }), /건너뛰었어요/);
});

for (const sql of [
  "drop table members",
  "DROP TABLE IF EXISTS members",
  "alter table members drop column name",
  "alter table members drop name",
  "alter table members add age int, drop column name",
  "alter table members rename to users",
  "alter table members rename column name to nickname",
  "alter table members alter column age type bigint",
  "alter table members alter age set data type bigint",
  "truncate members",
  "delete from members",
  "update members set name = null",
  "update public.members m set name = 'where'",
  "drop function add_member() cascade",
  "do $$ begin drop table members; end $$",
  "select 1; -- where\ndelete from members -- where id = 1",
]) {
  test(`위험한 SQL로 본다: ${sql.replaceAll("\n", " ")}`, () => {
    assert.equal(riskyReasons(sql).length, 1);
  });
}

for (const sql of [
  "create table booking (member_id uuid references members on delete cascade on update cascade)",
  "alter table members add column age int",
  "alter table members alter column name drop not null",
  "alter table members alter column name drop default",
  "alter table members drop constraint members_name_check",
  "alter table members add column type text",
  "drop index members_name_idx",
  "delete from members where id = 1",
  "update members set name = null where id = 1",
  "insert into members (id) values (1) on conflict (id) do update set name = excluded.name",
  "select * from members for update",
  "-- drop table members\nselect 1",
  "/* truncate members */ select 1",
  "comment on table members is 'drop table; truncate'",
]) {
  test(`안전한 SQL로 본다: ${sql.replaceAll("\n", " ")}`, () => {
    assert.deepEqual(riskyReasons(sql), []);
  });
}

for (const sql of [
  "comment on table t1 is $$don't$$; drop table t1; select 'x';",
  "select E'it\\'s'; drop table t1; select 'x';",
  "do $$ begin execute 'drop table t1'; end $$;",
  "do $$ begin drop table t1; end $$;",
  "alter table members add column nickname text not null;",
  "alter table members add price numeric(10, 2) not null;",
]) {
  test(`가려진 위험한 SQL도 찾는다: ${sql}`, () => {
    assert.equal(riskyReasons(sql).length, 1);
  });
}

for (const sql of [
  "alter table members add column nickname text not null default '';",
  "alter table members add column nickname text;",
  "alter table members add constraint name_exists check (nickname is not null);",
  "alter table members add column memo text, alter column nickname set not null;",
  "grant execute on function auth.uid() to here_api;",
  "create trigger touch before update on members for each row execute function touch();",
  "comment on table t1 is 'don''t drop table t1';",
  "grant execute\n  on function auth.uid() to here_api;",
  "alter table members drop  constraint name_exists;",
]) {
  test(`안전한 SQL은 막지 않는다: ${sql}`, () => {
    assert.deepEqual(riskyReasons(sql), []);
  });
}

test("db-수정 라벨이 있으면 이미 합쳐진 파일을 고칠 수 있다", () => {
  const after = files(FIRST, SECOND).set(SECOND, "select 1;");
  assert.deepEqual(check(after, { allowEdit: true }), []);
});

test("db-수정 라벨이 있어도 이미 합쳐진 파일을 지우면 막는다", () => {
  assertBlocked(check(files(FIRST), { allowEdit: true }), /지우거나 이름을 바꿨어요/);
});

test("db-수정 라벨만으로는 위험한 SQL이 통과하지 않는다", () => {
  const after = files(FIRST, SECOND).set(SECOND, "drop table members;");
  assertBlocked(check(after, { allowEdit: true }), /db-확인/);
});
