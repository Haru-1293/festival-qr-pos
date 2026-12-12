// 配布物に入るライブラリ(dependencies とその依存)のライセンス表記を集めて、src/client/generated/licenses.json に書く。
// MIT / ISC / Apache-2.0 は「著作権表示とライセンス文を残す」ことが条件のため、/licenses ページに載せる。npm run build の先頭で実行される。
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const nm = join(root, "node_modules");
const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));
const seen = new Map();

function find(name, from) {
  // from の node_modules → 親の node_modules … の順に探す(入れ子の依存に対応)
  let dir = from;
  for (;;) {
    const p = join(dir, "node_modules", name);
    if (existsSync(join(p, "package.json"))) return p;
    const up = dirname(dir);
    if (up === dir || !dir.startsWith(root)) break;
    dir = up;
  }
  const p = join(nm, name);
  return existsSync(join(p, "package.json")) ? p : null;
}

function licenseText(dir) {
  const files = readdirSync(dir).filter((f) => /^(licen[sc]e|copying|notice)/i.test(f) && !/\.(js|ts|json)$/.test(f));
  files.sort();
  return files.map((f) => readFileSync(join(dir, f), "utf8").trim()).join("\n\n---\n\n");
}

function visit(name, from) {
  const dir = find(name, from);
  if (!dir) return; // 任意の依存(入っていないもの)
  const pj = readJson(join(dir, "package.json"));
  const key = `${pj.name}@${pj.version}`;
  if (seen.has(key)) return;
  const lic = typeof pj.license === "string" ? pj.license : pj.license?.type ?? (pj.licenses ?? []).map((l) => l.type).join(" OR ") ?? "UNKNOWN";
  const repo = typeof pj.repository === "string" ? pj.repository : pj.repository?.url ?? pj.homepage ?? "";
  seen.set(key, { name: pj.name, version: pj.version, license: lic || "UNKNOWN", url: repo.replace(/^git\+/, "").replace(/\.git$/, "").replace(/^git:\/\//, "https://"), text: licenseText(dir) });
  for (const dep of Object.keys({ ...pj.dependencies, ...pj.optionalDependencies })) visit(dep, dir);
}

const pkg = readJson(join(root, "package.json"));
for (const dep of Object.keys(pkg.dependencies ?? {})) visit(dep, root);
const list = [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
const out = join(root, "src/client/generated/licenses.json");
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify(list)}\n`);
const kinds = {};
for (const l of list) kinds[l.license] = (kinds[l.license] ?? 0) + 1;
console.log(`licenses: ${list.length} packages`, kinds);
