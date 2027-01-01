// DB 구조 변경 파일(db/migration)을 합치기 전·배포 전에 검사한다. 규칙 설명은 docs/DATABASE.md
//
// 사용법: node server/scripts/check-migrations.mjs [--base <커밋>] [--others <파일>]
// 그대로 합치면 배포가 실패할 실수만 막는다. SQL 내용이 맞는지는 리뷰와 개발 서버에서 확인한다
//   --base         비교할 기준 커밋. 없으면 이름과 번호만 본다
//   --others       열려 있는 다른 PR의 새 SQL 파일 목록. 한 줄에 "PR번호 파일이름"
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const FILE_NAME = /^V([1-9]\d*)__[a-z0-9]+(?:_[a-z0-9]+)*\.sql$/;

// 배포에서 실패해 적용되지 않은 파일을 고칠 때 첫 줄에 적는다. 이미 적용된 파일이면 적어도 배포 때 Flyway가 막는다
const FAILED_FILE_FIX = /^-- 배포 실패 수정: *\S/;

// 주석, $$본문$$, 문자열. $$본문$$을 먼저 묶어야 그 안의 작은따옴표가 뒤 문장을 가리지 않는다
const NOT_CODE = /--[^\n]*|\/\*[\s\S]*?\*\/|\$(\w*)\$([\s\S]*?)\$\1\$|\be'(?:\\[\s\S]|''|[^'\\])*'|'(?:''|[^'])*'/gi;

/** 주석은 지우고 문자열은 비운다. 함수나 do의 $$본문$$은 실행되는 SQL이라 남긴다 */
function removeCommentsAndStrings(sql) {
  return sql.replace(NOT_CODE, (text, tag, body) => {
    if (body !== undefined) return ` $$ ${removeCommentsAndStrings(body)} $$ `;
    const isComment = text.startsWith("--") || text.startsWith("/*");
    return isComment ? " " : "''";
  });
}

function addsRequiredColumn(statement) {
  if (!/\balter\s+table\b/i.test(statement)) return false;
  let flat = statement;
  while (/\([^()]*\)/.test(flat)) flat = flat.replace(/\([^()]*\)/g, " ");
  return flat.split(",").some((part) => {
    const addsColumn = /\badd\s+(?!\s|constraint\b|primary\b|unique\b|foreign\b|check\b|exclude\b)/i.test(part);
    const hasValue = /\b(default|generated|(small|big)?serial)\b/i.test(part);
    return addsColumn && /\bnot\s+null\b/i.test(part) && !hasValue;
  });
}

export function versionOf(name) {
  const match = FILE_NAME.exec(name);
  return match ? Number(match[1]) : null;
}

/** 데이터가 있는 테이블에 default 없이 not null 컬럼을 더하면 배포가 실패한다. 테스트 DB는 비어 있어서 찾지 못한다 */
function failsWithData(sql) {
  return removeCommentsAndStrings(sql).split(";").some(addsRequiredColumn);
}

const changedNames = (before, after) => [...after.keys()].filter((name) => before.get(name) !== after.get(name));

/**
 * @param after  지금 파일들 (이름 → 내용)
 * @param before 기준 커밋의 파일들. null이면 비교하지 않는다
 * @param others 다른 PR의 새 파일들 [{ pr, name }]
 */
export function findProblems({ after, before = null, others = [] }) {
  const problems = [];
  const names = [...after.keys()];

  for (const name of names) {
    if (versionOf(name) === null) {
      problems.push(`${name}: 파일 이름을 V번호__영문_설명.sql 형식으로 바꿔 주세요. 예: V11__add_booking_table.sql`);
    }
  }

  // 번호가 같으면 이미 합쳐진 파일을 앞에 둔다. 그래야 새 파일의 번호를 바꾸라고 안내한다
  const isMerged = (name) => before !== null && before.has(name);
  const sorted = names
    .filter((name) => versionOf(name) !== null)
    .sort((a, b) => versionOf(a) - versionOf(b) || isMerged(b) - isMerged(a));
  let previous = 0;
  for (const name of sorted) {
    const version = versionOf(name);
    if (version === previous) {
      problems.push(`${name}: V${version} 번호가 이미 있어요. 다음 번호로 바꿔 주세요.`);
    } else if (version !== previous + 1 && !isMerged(name)) {
      problems.push(`${name}: 번호를 건너뛰었어요. V${previous + 1}로 바꿔 주세요.`);
    }
    previous = version;
  }

  if (before === null) return problems;

  // 두 PR이 같은 번호로 합쳐져 버린 경우에는 번호를 고칠 수 있어야 한다
  const beforeVersions = [...before.keys()].map(versionOf);
  const isDuplicated = (name) => beforeVersions.filter((version) => version === versionOf(name)).length > 1;
  for (const [name, content] of before) {
    if (after.get(name) === content || isDuplicated(name)) continue;
    if (after.has(name) && FAILED_FILE_FIX.test(after.get(name))) continue;
    const change = after.has(name) ? "고쳤어요" : "지우거나 이름을 바꿨어요";
    problems.push(`${name}: 이미 합쳐진 SQL 파일을 ${change}. 원래대로 되돌리고 새 파일을 추가해 주세요.`);
  }

  for (const name of changedNames(before, after)) {
    const version = versionOf(name);
    const conflict = !isMerged(name) && others.find((other) => version !== null && versionOf(other.name) === version);
    if (conflict) {
      problems.push(`${name}: PR #${conflict.pr}에서 V${version}을 먼저 쓰고 있어요. 그 PR이 합쳐진 뒤 다음 번호로 바꿔 주세요.`);
    }
    if (failsWithData(after.get(name))) {
      problems.push(`${name}: 값이 꼭 있어야 하는 컬럼을 default 없이 더해서 데이터가 있으면 실패해요. default를 넣거나 비어 있어도 되게 해 주세요.`);
    }
  }
  return problems;
}

function readFiles(directory) {
  const entries = readdirSync(directory, { recursive: true, withFileTypes: true }).filter((entry) => !entry.isDirectory());
  return new Map(
    entries.map((entry) => {
      const path = join(entry.parentPath, entry.name);
      if (!entry.isFile()) throw new Error(`${entry.name}: 링크 말고 일반 파일로 넣어 주세요.`);
      return [relative(directory, path), readFileSync(path, "utf8")];
    }),
  );
}

function readFilesAt(commit, directory) {
  const git = (...args) => execFileSync("git", args, { cwd: directory, encoding: "utf8" });
  const names = git("ls-tree", "-r", "-z", "--name-only", commit, ".").split("\0").filter(Boolean);
  return new Map(names.map((name) => [name, git("show", `${commit}:./${name}`)]));
}

function readOthers(path) {
  const lines = readFileSync(path, "utf8").split("\n").filter(Boolean);
  return lines.map((line) => {
    const [pr, file] = line.split(" ");
    return { pr, name: file.split("/").pop() };
  });
}

function main() {
  const { values } = parseArgs({
    options: { base: { type: "string" }, others: { type: "string" } },
  });
  const directory = join(dirname(fileURLToPath(import.meta.url)), "../src/main/resources/db/migration");
  const after = readFiles(directory);
  const before = values.base ? readFilesAt(values.base, directory) : null;
  const others = values.others ? readOthers(values.others) : [];

  const problems = findProblems({ after, before, others });
  if (problems.length > 0) {
    console.error(`SQL 파일을 고쳐 주세요 (${problems.length}건)\n- ${problems.join("\n- ")}`);
    process.exit(1);
  }
  console.log(`SQL 파일 확인 완료: ${after.size}개`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
