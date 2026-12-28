// DB 구조 변경 파일(db/migration)을 합치기 전·배포 전에 검사한다. 규칙 설명은 docs/DATABASE.md
//
// 사용법: node server/scripts/check-migrations.mjs [--base <커밋>] [--others <파일>] [--allow-risky]
//   --base         비교할 기준 커밋. 없으면 이름과 번호만 본다
//   --others       열려 있는 다른 PR의 새 SQL 파일 목록. 한 줄에 "PR번호 파일이름"
//   --allow-risky  위험한 SQL을 허용한다(PR에 db-확인 라벨이 있을 때)
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const FILE_NAME = /^V([1-9]\d*)__[a-z0-9]+(?:_[a-z0-9]+)*\.sql$/;

const RISKY_PATTERNS = [
  { pattern: /\bdrop\s+(table|schema|database|type|owned)\b/i, reason: "테이블이나 타입을 지워요" },
  { pattern: /\bdrop\b.*\bcascade\b/is, reason: "연결된 것까지 함께 지워요(cascade)" },
  // drop 뒤에 column을 생략해도 컬럼이 지워진다. 제약·기본값·not null을 빼는 것은 데이터가 남으므로 허용
  { pattern: /\balter\s+table\b.*\bdrop\s+(?!constraint\b|default\b|not\s+null\b|identity\b|expression\b)/is, reason: "컬럼을 지워요" },
  { pattern: /\balter\b.*\brename\b/is, reason: "이름을 바꿔요" },
  { pattern: /\balter\s+table\b.*\balter\s+(column\s+)?\S+\s+(set\s+data\s+)?type\b/is, reason: "컬럼 타입을 바꿔요" },
  { pattern: /\btruncate\b/i, reason: "테이블을 통째로 비워요" },
];
const DELETE_ROWS = /\bdelete\s+from\b/i;
const UPDATE_ROWS = /\bupdate\s+(only\s+)?[\w."]+(\s+(as\s+)?\w+)?\s+set\b/i;

export function versionOf(name) {
  const match = FILE_NAME.exec(name);
  return match ? Number(match[1]) : null;
}

/** SQL에서 위험한 문장을 찾아 이유를 돌려준다. 주석과 문자열 안의 글자는 보지 않는다 */
export function riskyReasons(sql) {
  const code = sql.replace(/--[^\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'/g, (text) => (text.startsWith("'") ? "''" : " "));
  const reasons = new Set();
  for (const statement of code.split(";")) {
    for (const { pattern, reason } of RISKY_PATTERNS) {
      if (pattern.test(statement)) reasons.add(reason);
    }
    const hasWhere = /\bwhere\b/i.test(statement);
    if (DELETE_ROWS.test(statement) && !hasWhere) reasons.add("조건 없이 모든 데이터를 지워요");
    if (UPDATE_ROWS.test(statement) && !hasWhere) reasons.add("조건 없이 모든 데이터를 고쳐요");
  }
  return [...reasons];
}

/**
 * @param after  지금 파일들 (이름 → 내용)
 * @param before 기준 커밋의 파일들. null이면 비교하지 않는다
 * @param others 다른 PR의 새 파일들 [{ pr, name }]
 */
export function findProblems({ after, before = null, others = [], allowRisky = false }) {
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
    const change = after.has(name) ? "고쳤어요" : "지우거나 이름을 바꿨어요";
    problems.push(`${name}: 이미 합쳐진 SQL 파일을 ${change}. 원래대로 되돌리고 새 파일을 추가해 주세요.`);
  }

  const added = names.filter((name) => !isMerged(name));
  for (const name of added) {
    const version = versionOf(name);
    const conflict = others.find((other) => version !== null && versionOf(other.name) === version);
    if (conflict) {
      problems.push(`${name}: PR #${conflict.pr}에서 V${version}을 먼저 쓰고 있어요. 그 PR이 합쳐진 뒤 다음 번호로 바꿔 주세요.`);
    }
    if (allowRisky) continue;
    for (const reason of riskyReasons(after.get(name))) {
      problems.push(`${name}: ${reason}. 꼭 필요하면 PR에 db-확인 라벨을 붙여 주세요.`);
    }
  }
  return problems;
}

function readFiles(directory) {
  const entries = readdirSync(directory, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
  return new Map(
    entries.map((entry) => {
      const path = join(entry.parentPath, entry.name);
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
    options: { base: { type: "string" }, others: { type: "string" }, "allow-risky": { type: "boolean" } },
  });
  const directory = join(dirname(fileURLToPath(import.meta.url)), "../src/main/resources/db/migration");
  const after = readFiles(directory);
  const problems = findProblems({
    after,
    before: values.base ? readFilesAt(values.base, directory) : null,
    others: values.others ? readOthers(values.others) : [],
    allowRisky: values["allow-risky"],
  });
  if (problems.length > 0) {
    console.error(`SQL 파일을 고쳐 주세요 (${problems.length}건)\n- ${problems.join("\n- ")}`);
    process.exit(1);
  }
  console.log(`SQL 파일 확인 완료: ${after.size}개`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
