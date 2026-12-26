// Shared helpers for factory scripts. Node >= 18, no dependencies.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, renameSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { execFileSync } from "node:child_process";

export const STAGES = ["spec", "plan", "build", "verify", "review", "ship"];
export const HUMAN_GATES = new Set(["spec", "plan"]);

export const DEFAULT_CONFIG = {
  stacks: [],
  gates: {},
  verify: { maxBuildAttempts: 3, gateTimeoutSec: 900 },
  review: { maxFixIterations: 2 },
  ship: { baseBranch: "main", draftPR: true, remote: "origin", confirmBeforePush: true },
};

export class FactoryError extends Error {
  constructor(message, code = 1) {
    super(message);
    this.code = code;
  }
}

/** Parse `--key value`, `--key=value` and `--flag` into { _: [...positional], key: value }. */
export function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      if (eq !== -1) out[a.slice(2, eq)] = a.slice(eq + 1);
      else if (i + 1 < argv.length && !argv[i + 1].startsWith("--")) out[a.slice(2)] = argv[++i];
      else out[a.slice(2)] = true;
    } else out._.push(a);
  }
  return out;
}

/**
 * Project root: --root, then the nearest ancestor holding .factory/, then the git
 * top level, then the current directory.
 */
export function findRoot(explicit) {
  if (explicit) return resolve(explicit);
  let dir = process.cwd();
  for (;;) {
    if (existsSync(join(dir, ".factory"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  try {
    return execFileSync("git", ["rev-parse", "--show-toplevel"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return process.cwd();
  }
}

export const factoryDir = (root) => join(root, ".factory");
export const workDir = (root, slug) => join(root, ".factory", "work", slug);
export const statePath = (root, slug) => join(workDir(root, slug), "state.json");

export function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

/** Write via a temp file and rename, so a crash never leaves half a JSON file. */
export function writeJson(path, data) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n");
  renameSync(tmp, path);
}

function deepMerge(base, over) {
  if (Array.isArray(over) || typeof over !== "object" || over === null) return over;
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) {
    out[k] = k in out && typeof out[k] === "object" && !Array.isArray(out[k]) && out[k] !== null
      ? deepMerge(out[k], v)
      : v;
  }
  return out;
}

export function readConfig(root) {
  const p = join(factoryDir(root), "config.json");
  if (!existsSync(p)) return { ...structuredClone(DEFAULT_CONFIG), _missing: true };
  return deepMerge(structuredClone(DEFAULT_CONFIG), readJson(p));
}

export function currentSlug(root) {
  const p = join(factoryDir(root), "current");
  if (!existsSync(p)) return null;
  const slug = readFileSync(p, "utf8").trim();
  return slug || null;
}

export function setCurrentSlug(root, slug) {
  mkdirSync(factoryDir(root), { recursive: true });
  writeFileSync(join(factoryDir(root), "current"), slug + "\n");
}

/** Resolve which task a command targets: --task, else .factory/current. */
export function resolveSlug(root, args) {
  const slug = args.task || currentSlug(root);
  if (!slug) throw new FactoryError("No active factory task. Start one with: factory-state.mjs new \"<title>\"");
  if (!existsSync(statePath(root, slug))) throw new FactoryError(`Task "${slug}" not found in .factory/work/`);
  return slug;
}

const CYRILLIC = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i", й: "y",
  к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f",
  х: "h", ц: "ts", ч: "ch", ш: "sh", щ: "sch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
  і: "i", ї: "yi", є: "ye", ґ: "g",
};

/** ASCII slug, safe as a directory and git branch name. Cyrillic is transliterated. */
export function slugify(title) {
  const base = [...title.toLowerCase()]
    .map((ch) => CYRILLIC[ch] ?? ch)
    .join("")
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
  return base || "task";
}

export const now = () => new Date().toISOString();

// ---------- Terraform test safety ----------
// `terraform test` runs `apply` by default. Without a mock provider that creates
// real infrastructure. A test file is safe when it mocks providers or every run
// block uses `command = plan`.

function findTfTests(dir, depth = 3, out = []) {
  if (depth < 0 || !existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (![".terraform", "node_modules", ".git"].includes(e.name)) findTfTests(join(dir, e.name), depth - 1, out);
    } else if (e.name.endsWith(".tftest.hcl")) out.push(join(dir, e.name));
  }
  return out;
}

export function isSafeTfTest(text) {
  const code = text.replace(/#.*$/gm, "").replace(/\/\/.*$/gm, "");
  if (/^\s*mock_provider\s+"/m.test(code)) return true;
  const runs = (code.match(/^\s*run\s+"/gm) ?? []).length;
  const plans = (code.match(/^\s*command\s*=\s*plan\b/gm) ?? []).length;
  return runs === 0 || plans >= runs;
}

/** .tftest.hcl files under dir that could apply against a real provider. */
export function unsafeTfTests(dir) {
  return findTfTests(dir).filter((f) => !isSafeTfTest(readFileSync(f, "utf8")));
}
