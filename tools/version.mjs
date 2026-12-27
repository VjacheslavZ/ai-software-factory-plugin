#!/usr/bin/env node
// Release version tooling for the factory plugin (maintainers only; not shipped behaviour).
//
//   node tools/version.mjs current                      print plugin.json version and the released one
//   node tools/version.mjs check [--staged|--all]       exit 1 if shipped files changed without a bump
//   node tools/version.mjs bump <patch|minor|major|X.Y.Z> [--date YYYY-MM-DD]
//   node tools/version.mjs hook                         PreToolUse hook: deny `git commit` that needs a bump
//
// "Released" means the version on the release ref (default origin/main, override with --base).
// Several commits can go into one release: bump computes the new version from the released one,
// so bumping twice before a push does not skip numbers.

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const SHIPPED = [".claude-plugin/plugin.json", "skills/", "agents/", "hooks/", "scripts/", "templates/"];
const PLUGIN_JSON = ".claude-plugin/plugin.json";
const CHANGELOG = "CHANGELOG.md";
const CHANGELOG_HEADER =
  "# Changelog\n\nAll notable changes to the factory plugin. Versions follow semver; " +
  "installed copies update only when `version` in `.claude-plugin/plugin.json` changes.\n";
const TODO = "- TODO: describe the change";

function git(root, ...args) {
  const r = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  return { ok: r.status === 0, out: (r.stdout || "").trim(), err: (r.stderr || "").trim() };
}

function parseArgs(argv) {
  const pos = [];
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (["base", "date", "root"].includes(key) && next !== undefined) { opts[key] = next; i++; }
      else opts[key] = true;
    } else pos.push(a);
  }
  return { pos, opts };
}

export function parseSemver(v) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(v || "").trim());
  return m ? m.slice(1).map(Number) : null;
}

export function compareSemver(a, b) {
  const x = parseSemver(a), y = parseSemver(b);
  if (!x || !y) throw new Error(`not a semver version: ${!x ? a : b}`);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}

export function increment(v, level) {
  const [ma, mi, pa] = parseSemver(v);
  if (level === "major") return `${ma + 1}.0.0`;
  if (level === "minor") return `${ma}.${mi + 1}.0`;
  if (level === "patch") return `${ma}.${mi}.${pa + 1}`;
  throw new Error(`unknown level: ${level}`);
}

function versionFromJson(text) {
  try { return JSON.parse(text).version ?? null; } catch { return null; }
}

function rootOf(dir) {
  const r = git(dir, "rev-parse", "--show-toplevel");
  return r.ok ? r.out : dir;
}

function releaseRef(root, base) {
  const ref = base || "origin/main";
  return git(root, "rev-parse", "--verify", "-q", `${ref}^{commit}`).ok ? ref : null;
}

// version: "worktree" | "index" | <git ref>
function versionAt(root, where) {
  if (where === "worktree") {
    const p = join(root, PLUGIN_JSON);
    return existsSync(p) ? versionFromJson(readFileSync(p, "utf8")) : null;
  }
  const spec = where === "index" ? `:${PLUGIN_JSON}` : `${where}:${PLUGIN_JSON}`;
  const r = git(root, "show", spec);
  return r.ok ? versionFromJson(r.out) : null;
}

function changelogAt(root, where) {
  if (where === "index") {
    const r = git(root, "show", `:${CHANGELOG}`);
    return r.ok ? r.out : "";
  }
  const p = join(root, CHANGELOG);
  return existsSync(p) ? readFileSync(p, "utf8") : "";
}

export function isShipped(path) {
  return SHIPPED.some((s) => (s.endsWith("/") ? path.startsWith(s) : path === s));
}

function shippedChanges(root, ref, where) {
  const lines = [];
  if (where === "index") lines.push(...git(root, "diff", "--cached", "--name-only", ref).out.split("\n"));
  else {
    lines.push(...git(root, "diff", "--name-only", ref).out.split("\n"));
    lines.push(...git(root, "ls-files", "--others", "--exclude-standard").out.split("\n"));
  }
  return [...new Set(lines.filter(Boolean).filter(isShipped))].sort();
}

// Body of the "## [version]" section, or null when there is no such section.
export function changelogSection(text, version) {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l.startsWith(`## [${version}]`));
  if (start === -1) return null;
  let end = lines.findIndex((l, i) => i > start && l.startsWith("## "));
  if (end === -1) end = lines.length;
  return lines.slice(start + 1, end).join("\n");
}

export function checkRelease(root, { where = "worktree", base } = {}) {
  const ref = releaseRef(root, base);
  const current = versionAt(root, where);
  const problems = [];
  if (!parseSemver(current)) problems.push(`${PLUGIN_JSON} version "${current}" is not X.Y.Z`);
  if (!ref) return { ok: problems.length === 0, current, released: null, ref: null, changed: [], problems,
    note: `no release ref (${base || "origin/main"}); nothing to compare against` };
  const released = versionAt(root, ref);
  const changed = shippedChanges(root, ref, where);
  const bumped = parseSemver(current) && parseSemver(released) && compareSemver(current, released) > 0;
  if (changed.length && !bumped) {
    problems.push(`shipped plugin files changed since ${ref} (version ${released}) but the version was not bumped:\n` +
      changed.map((f) => `  ${f}`).join("\n"));
  }
  if (bumped) {
    const section = changelogSection(changelogAt(root, where), current);
    if (section === null) problems.push(`${CHANGELOG} has no "## [${current}]" section`);
    else if (section.includes(TODO)) problems.push(`${CHANGELOG} section ${current} still has the TODO placeholder`);
    else if (!/^- \S/m.test(section)) problems.push(`${CHANGELOG} section ${current} has no entries`);
  }
  return { ok: problems.length === 0, current, released, ref, changed, bumped: Boolean(bumped), problems };
}

export function bump(root, target, { base, date } = {}) {
  const ref = releaseRef(root, base);
  const current = versionAt(root, "worktree");
  if (!parseSemver(current)) throw new Error(`${PLUGIN_JSON} version "${current}" is not X.Y.Z`);
  const released = (ref && versionAt(root, ref)) || current;
  let next;
  if (parseSemver(target)) {
    next = target;
    if (compareSemver(next, released) <= 0) throw new Error(`${next} is not above the released version ${released}`);
  } else {
    next = increment(released, target);
    if (compareSemver(current, next) > 0) next = current; // already bumped further in this release
  }
  const day = date || new Date().toISOString().slice(0, 10);

  const pj = join(root, PLUGIN_JSON);
  const text = readFileSync(pj, "utf8");
  if (!/"version"\s*:\s*"[^"]*"/.test(text)) throw new Error(`${PLUGIN_JSON} has no "version" field`);
  writeFileSync(pj, text.replace(/"version"\s*:\s*"[^"]*"/, `"version": "${next}"`));

  const cp = join(root, CHANGELOG);
  let log = existsSync(cp) ? readFileSync(cp, "utf8") : CHANGELOG_HEADER;
  const heading = `## [${next}] - ${day}`;
  const unreleased = compareSemver(current, released) > 0 && changelogSection(log, current) !== null;
  if (unreleased) {
    // This release already has a section: rename it instead of adding a second one.
    log = log.replace(new RegExp(`^## \\[${current.replace(/\./g, "\\.")}\\].*$`, "m"), heading);
  } else if (changelogSection(log, next) === null) {
    const lines = log.split("\n");
    let at = lines.findIndex((l) => l.startsWith("## "));
    if (at === -1) {
      while (lines.length && lines[lines.length - 1] === "") lines.pop();
      lines.push("");
      at = lines.length;
    }
    lines.splice(at, 0, heading, "", TODO, "");
    log = lines.join("\n").replace(/\n*$/, "\n");
  }
  writeFileSync(cp, log);
  return { previous: current, released, next, ref };
}

function hook(input) {
  if (process.env.FACTORY_VERSION_CHECK === "off") return null;
  const cmd = String(input?.tool_input?.command || "");
  if (!/(^|[;&|(\s])git(\s+-C\s+\S+|\s+-c\s+\S+)*\s+commit\b/.test(cmd)) return null;
  const root = rootOf(input?.cwd || process.cwd());
  if (!existsSync(join(root, PLUGIN_JSON))) return null;
  const all = /\scommit\b[^;&|]*\s(-a\b|-[a-zA-Z]*a[a-zA-Z]*\b|--all\b)/.test(cmd);
  const res = checkRelease(root, { where: all ? "worktree" : "index" });
  if (res.ok) return null;
  return {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason:
        `Version check failed (released ${res.released ?? "?"} on ${res.ref}, staged ${res.current}):\n` +
        res.problems.join("\n") +
        "\nRun the bump-version skill (/bump-version), stage .claude-plugin/plugin.json and CHANGELOG.md, then commit." +
        " Set FACTORY_VERSION_CHECK=off to bypass.",
    },
  };
}

function main() {
  const { pos, opts } = parseArgs(process.argv.slice(2));
  const cmd = pos[0];
  const root = rootOf(opts.root || process.cwd());
  try {
    if (cmd === "current") {
      const ref = releaseRef(root, opts.base);
      console.log(`current ${versionAt(root, "worktree")}`);
      console.log(ref ? `released ${versionAt(root, ref)} (${ref})` : "released none (no release ref)");
      return 0;
    }
    if (cmd === "check") {
      const res = checkRelease(root, { where: opts.staged ? "index" : "worktree", base: opts.base });
      if (res.note) console.log(res.note);
      if (!res.ok) { console.error(res.problems.join("\n")); return 1; }
      console.log(res.bumped
        ? `ok: ${res.released} -> ${res.current} (${res.changed.length} shipped file(s) changed)`
        : `ok: version ${res.current}, no shipped changes since ${res.ref ?? "release"}`);
      return 0;
    }
    if (cmd === "bump") {
      if (!pos[1]) { console.error("usage: version.mjs bump <patch|minor|major|X.Y.Z>"); return 2; }
      const r = bump(root, pos[1], { base: opts.base, date: opts.date });
      console.log(`${r.previous} -> ${r.next} (released ${r.released}${r.ref ? ` on ${r.ref}` : ""})`);
      console.log(`edit the "## [${r.next}]" section of ${CHANGELOG}`);
      return 0;
    }
    if (cmd === "hook") {
      let raw = "";
      try { raw = readFileSync(0, "utf8"); } catch {}
      let input = {};
      try { input = JSON.parse(raw || "{}"); } catch {}
      const out = hook(input);
      if (out) process.stdout.write(JSON.stringify(out));
      return 0;
    }
    console.error("usage: version.mjs <current|check|bump|hook> ...");
    return 2;
  } catch (e) {
    console.error(String(e.message || e));
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(main());
