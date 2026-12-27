#!/usr/bin/env node
// Factory state machine. Every stage transition goes through this script, so the
// pipeline's rules (order, human approvals, retry limits) are enforced by code,
// not by prompts. Exit 0 = done, 1 = refused (message on stderr), 2 = usage error.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import {
  STAGES, HUMAN_GATES, FactoryError, parseArgs, findRoot, workDir, statePath, readJson,
  writeJson, readConfig, currentSlug, setCurrentSlug, resolveSlug, slugify, now,
} from "./lib.mjs";

const USAGE = `factory-state.mjs <command> [args] [--root DIR] [--task SLUG]

  new "<title>" [--slug SLUG]   create a task and make it current
  status [--json]               show the current task and the next step
  list                          list all tasks
  use <slug>                    make another task current
  start <stage>                 begin a stage (refused if an earlier stage is not done)
  complete <stage> [--pr URL | --dry-run]
                                finish a stage; spec/plan then wait for approval
  approve <stage> [--by NAME]   record the human's approval of spec or plan
  reject <stage> [--reason T]   send spec or plan back for rework
  fail <stage> [--reason T]     mark a stage failed (e.g. verify found red gates)
  path [file]                   print the task's work dir, or a file in it
  base [--fetch | --set REF]    print the ref the task branch starts from and diffs against.
                                The ref recorded for the current task wins; otherwise
                                <remote>/<baseBranch> when the remote has it, else <baseBranch>.
                                --fetch updates from the remote first and ignores the recorded ref;
                                --set records REF for the current task (done when its branch is created)
  session-context               SessionStart hook: print the active task as context

Stages: ${STAGES.join(" → ")}`;

const freshStage = () => ({ status: "pending", attempts: 0, feedback: [] });

function load(root, slug) {
  return readJson(statePath(root, slug));
}

function save(root, state, event, stage, note) {
  state.updatedAt = now();
  state.history.push({ at: state.updatedAt, event, stage, ...(note ? { note } : {}) });
  writeJson(statePath(root, state.slug), state);
}

function requireStage(name) {
  if (!STAGES.includes(name)) throw new FactoryError(`Unknown stage "${name}". Stages: ${STAGES.join(", ")}`, 2);
  return name;
}

const nextStage = (s) => STAGES[STAGES.indexOf(s) + 1] ?? "done";

// ---------- artifact checks: what "complete" means for each stage ----------

function readArtifact(root, slug, file) {
  const p = join(workDir(root, slug), file);
  if (!existsSync(p)) throw new FactoryError(`Missing ${file} in ${workDir(root, slug)}`);
  return readFileSync(p, "utf8");
}

function assertNoPlaceholders(file, text) {
  if (text.includes("{{")) throw new FactoryError(`${file} still has template placeholders ({{...}}). Fill them in first.`);
}

function gateReport(root, slug) {
  const p = join(workDir(root, slug), "gate-report.json");
  if (!existsSync(p)) throw new FactoryError("No gate-report.json. Run factory-gate.mjs first.");
  return readJson(p);
}

const CHECKS = {
  spec(root, slug) {
    const t = readArtifact(root, slug, "spec.md");
    assertNoPlaceholders("spec.md", t);
    if (!/^##\s+Acceptance criteria/im.test(t)) throw new FactoryError('spec.md needs a "## Acceptance criteria" section.');
    if (!/^\s*[-*]\s+\*{0,2}AC-?\d+/im.test(t)) throw new FactoryError("spec.md needs at least one numbered criterion (- AC-1: ...).");
  },
  plan(root, slug) {
    const t = readArtifact(root, slug, "plan.md");
    assertNoPlaceholders("plan.md", t);
    if (!/^##\s+Tasks/im.test(t)) throw new FactoryError('plan.md needs a "## Tasks" section.');
  },
  build() {},
  verify(root, slug, state) {
    const r = gateReport(root, slug);
    if (r.partial) throw new FactoryError("gate-report.json comes from a partial run (--only). Run every gate.");
    if (!r.ok) throw new FactoryError(`Gates are red (${r.failed?.join(", ") || "see gate-report.json"}). Use "fail verify" instead.`);
    if (state.stages.verify.startedAt && r.finishedAt < state.stages.verify.startedAt)
      throw new FactoryError("gate-report.json is older than this verify run. Run factory-gate.mjs again.");
  },
  review(root, slug, state) {
    const t = readArtifact(root, slug, "review.md");
    if (!/^\W*verdict\W*:\W*pass\b/im.test(t))
      throw new FactoryError('review.md must end with "Verdict: PASS" once no blocking findings remain.');
    const r = gateReport(root, slug);
    if (!r.ok || r.partial) throw new FactoryError("The last gate run is red or partial. Run every gate again after review fixes.");
    if (state.stages.review.startedAt && r.finishedAt < state.stages.review.startedAt)
      throw new FactoryError("Run factory-gate.mjs once more: review must end on a gate run made after review started.");
  },
  ship(root, slug, state, args) {
    if (!args.pr && !args["dry-run"]) throw new FactoryError("complete ship needs --pr <url> or --dry-run.");
  },
};

// ---------- commands ----------

function cmdNew(root, args) {
  const title = args._.join(" ").trim();
  if (!title) throw new FactoryError('Usage: new "<title>" [--slug SLUG]', 2);
  let slug = slugify(args.slug || title);
  for (let i = 2; existsSync(workDir(root, slug)); i++) slug = `${slugify(args.slug || title)}-${i}`;
  const t = now();
  const state = {
    version: 1,
    slug,
    title,
    branch: `factory/${slug}`,
    createdAt: t,
    updatedAt: t,
    stage: "spec",
    stages: Object.fromEntries(STAGES.map((s) => [s, freshStage()])),
    pr: null,
    history: [],
  };
  save(root, state, "created", "spec", title);
  setCurrentSlug(root, slug);
  return { slug, workDir: workDir(root, slug), branch: state.branch };
}

function cmdStart(root, args, cfg) {
  const stage = requireStage(args._[0]);
  const slug = resolveSlug(root, args);
  const state = load(root, slug);
  const idx = STAGES.indexOf(stage);
  const st = state.stages[stage];

  if (idx > 0) {
    const prev = STAGES[idx - 1];
    if (state.stages[prev].status !== "done") {
      const why = HUMAN_GATES.has(prev) && state.stages[prev].status === "awaiting_approval"
        ? `${prev} is waiting for human approval`
        : `${prev} is ${state.stages[prev].status}`;
      throw new FactoryError(`Cannot start ${stage}: ${why}.`);
    }
  }
  if (st.status === "awaiting_approval")
    throw new FactoryError(`${stage} is waiting for approval. Approve or reject it first.`);
  if (stage === "build" && st.attempts >= cfg.verify.maxBuildAttempts)
    throw new FactoryError(
      `Build has been attempted ${st.attempts} times (limit ${cfg.verify.maxBuildAttempts}). ` +
      "The task is blocked: a human should look at gate-report.json, then revise the plan (start plan) or raise verify.maxBuildAttempts.");

  // Restarting a stage invalidates everything after it, approvals included.
  for (const later of STAGES.slice(idx + 1)) state.stages[later] = freshStage();
  if (idx < STAGES.indexOf("ship")) state.pr = null;

  st.status = "in_progress";
  st.attempts += 1;
  st.startedAt = now();
  delete st.completedAt;
  delete st.approvedAt;
  delete st.approvedBy;
  state.stage = stage;
  save(root, state, "started", stage);
  return { slug, stage, attempt: st.attempts };
}

function cmdComplete(root, args) {
  const stage = requireStage(args._[0]);
  const slug = resolveSlug(root, args);
  const state = load(root, slug);
  const st = state.stages[stage];
  if (st.status !== "in_progress") throw new FactoryError(`${stage} is ${st.status}, not in_progress. Start it first.`);
  CHECKS[stage](root, slug, state, args);

  st.completedAt = now();
  if (stage === "ship") state.pr = args.pr || "dry-run";
  if (HUMAN_GATES.has(stage)) {
    st.status = "awaiting_approval";
    save(root, state, "awaiting_approval", stage);
    return { slug, stage, status: st.status, next: `human approves or rejects ${stage}` };
  }
  st.status = "done";
  state.stage = nextStage(stage);
  save(root, state, "completed", stage, args.pr);
  return { slug, stage, status: st.status, next: state.stage };
}

function cmdApprove(root, args) {
  const stage = requireStage(args._[0]);
  if (!HUMAN_GATES.has(stage)) throw new FactoryError(`${stage} has no human gate.`, 2);
  const slug = resolveSlug(root, args);
  const state = load(root, slug);
  const st = state.stages[stage];
  if (st.status !== "awaiting_approval") throw new FactoryError(`${stage} is ${st.status}; only a completed ${stage} can be approved.`);
  st.status = "done";
  st.approvedAt = now();
  st.approvedBy = typeof args.by === "string" ? args.by : "human";
  state.stage = nextStage(stage);
  save(root, state, "approved", stage, st.approvedBy);
  return { slug, stage, status: "done", next: state.stage };
}

function cmdReject(root, args) {
  const stage = requireStage(args._[0]);
  const slug = resolveSlug(root, args);
  const state = load(root, slug);
  const st = state.stages[stage];
  if (st.status !== "awaiting_approval") throw new FactoryError(`${stage} is ${st.status}; only a stage awaiting approval can be rejected.`);
  const reason = typeof args.reason === "string" ? args.reason : "";
  st.status = "in_progress";
  st.feedback.push({ at: now(), reason });
  delete st.completedAt;
  save(root, state, "rejected", stage, reason);
  return { slug, stage, status: st.status, feedback: reason };
}

function cmdFail(root, args, cfg) {
  const stage = requireStage(args._[0]);
  const slug = resolveSlug(root, args);
  const state = load(root, slug);
  const st = state.stages[stage];
  if (st.status !== "in_progress") throw new FactoryError(`${stage} is ${st.status}, not in_progress.`);
  const reason = typeof args.reason === "string" ? args.reason : "";
  st.status = "failed";
  st.feedback.push({ at: now(), reason });
  save(root, state, "failed", stage, reason);
  const buildAttempts = state.stages.build.attempts;
  const canRetry = buildAttempts < cfg.verify.maxBuildAttempts;
  return {
    slug, stage, status: "failed", reason,
    retry: canRetry ? `start build (attempt ${buildAttempts + 1} of ${cfg.verify.maxBuildAttempts})` : "blocked: build attempt limit reached, ask the human",
  };
}

function nextStep(state) {
  const s = state.stage;
  if (s === "done") return state.pr && state.pr !== "dry-run"
    ? `Draft PR is open: ${state.pr}. A human reviews and merges it.`
    : "Pipeline finished (dry run, no PR).";
  const st = state.stages[s];
  switch (st.status) {
    case "pending": return `Run /factory:${s}`;
    case "in_progress": return `Continue /factory:${s}`;
    case "awaiting_approval": return `Human reviews ${s}.md, then approves or rejects it (/factory:${s} handles both)`;
    case "failed": return s === "verify" ? "Gates are red: run /factory:build to fix, then /factory:verify" : `Re-run /factory:${s}`;
    default: return `/factory:${s}`;
  }
}

function summarize(root, state) {
  const icon = { pending: "·", in_progress: "▶", awaiting_approval: "⏸", done: "✓", failed: "✗" };
  const lines = [
    `Task:   ${state.title}  [${state.slug}]`,
    `Branch: ${state.branch}`,
    `Files:  ${workDir(root, state.slug)}`,
    "",
    ...STAGES.map((s) => {
      const st = state.stages[s];
      const extra = [
        st.attempts > 1 ? `attempt ${st.attempts}` : "",
        st.approvedBy ? `approved by ${st.approvedBy}` : "",
      ].filter(Boolean).join(", ");
      return `  ${icon[st.status] ?? "?"} ${s.padEnd(7)} ${st.status}${extra ? `  (${extra})` : ""}`;
    }),
    "",
    `Next:   ${nextStep(state)}`,
  ];
  return lines.join("\n");
}

function cmdStatus(root, args) {
  const slug = resolveSlug(root, args);
  const state = load(root, slug);
  if (args.json) return { ...state, next: nextStep(state) };
  return summarize(root, state);
}

function cmdList(root) {
  const dir = join(root, ".factory", "work");
  if (!existsSync(dir)) return "No factory tasks yet.";
  const cur = currentSlug(root);
  const rows = readdirSync(dir)
    .filter((d) => existsSync(statePath(root, d)))
    .map((d) => load(root, d))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .map((s) => `${s.slug === cur ? "*" : " "} ${s.slug.padEnd(40)} ${s.stage.padEnd(7)} ${s.title}`);
  return rows.length ? rows.join("\n") : "No factory tasks yet.";
}

function cmdUse(root, args) {
  const slug = args._[0];
  if (!slug) throw new FactoryError("Usage: use <slug>", 2);
  if (!existsSync(statePath(root, slug))) throw new FactoryError(`Task "${slug}" not found.`);
  setCurrentSlug(root, slug);
  return { current: slug };
}

function git(root, ...a) {
  const r = spawnSync("git", a, { cwd: root, encoding: "utf8" });
  return { ok: r.status === 0, out: (r.stdout ?? "").trim(), err: (r.stderr ?? "").trim() };
}

/**
 * The ref a task branch starts from, and that build, review and ship diff against.
 * Using the remote-tracking ref means a stale local base branch never leaks
 * unrelated upstream commits into a task's diff.
 */
function cmdBase(root, args, cfg) {
  const slug = args.task || currentSlug(root);
  const state = slug && existsSync(statePath(root, slug)) ? load(root, slug) : null;
  if (typeof args.set === "string") {
    if (!state) throw new FactoryError("No active factory task to record a base ref for.");
    if (!git(root, "rev-parse", "--verify", "--quiet", `${args.set}^{commit}`).ok)
      throw new FactoryError(`"${args.set}" is not a commit in this repository.`);
    state.baseRef = args.set;
    save(root, state, "base", state.stage, args.set);
    return args.set;
  }
  if (!args.fetch && state?.baseRef) return state.baseRef;
  const { baseBranch, remote } = cfg.ship;
  const hasRemote = remote && git(root, "remote", "get-url", remote).ok;
  const warnings = [];
  if (hasRemote && args.fetch) {
    const f = git(root, "fetch", "--quiet", remote, baseBranch);
    if (!f.ok) warnings.push(`git fetch ${remote} ${baseBranch} failed, using the last fetched state: ${f.err.split("\n")[0]}`);
  }
  const remoteRef = `${remote}/${baseBranch}`;
  if (hasRemote && git(root, "rev-parse", "--verify", "--quiet", `refs/remotes/${remoteRef}`).ok) {
    // Local commits that were never pushed will not be in a branch started from the remote.
    if (git(root, "rev-parse", "--verify", "--quiet", `refs/heads/${baseBranch}`).ok) {
      const ahead = Number(git(root, "rev-list", "--count", `${remoteRef}..${baseBranch}`).out || 0);
      if (ahead > 0)
        warnings.push(`local ${baseBranch} has ${ahead} commit(s) not on ${remoteRef}; a task branch started from ${remoteRef} will not include them`);
    }
    if (!git(root, "cat-file", "-e", `${remoteRef}:.factory/config.json`).ok)
      warnings.push(`${remoteRef} has no .factory/config.json; push the factory config to ${remote} first, or the task branch will have no gates`);
    for (const w of warnings) console.error(`factory: ${w}`);
    return remoteRef;
  }
  if (git(root, "rev-parse", "--verify", "--quiet", `refs/heads/${baseBranch}`).ok) {
    for (const w of warnings) console.error(`factory: ${w}`);
    if (hasRemote) console.error(`factory: ${remoteRef} not found, using local ${baseBranch}`);
    return baseBranch;
  }
  throw new FactoryError(`Base branch "${baseBranch}" exists neither on ${remote || "a remote"} nor locally. Fix ship.baseBranch in .factory/config.json.`);
}

function cmdPath(root, args) {
  const slug = resolveSlug(root, args);
  return args._[0] ? join(workDir(root, slug), args._[0]) : workDir(root, slug);
}

function cmdSessionContext(root) {
  const slug = currentSlug(root);
  if (!slug || !existsSync(statePath(root, slug))) return null;
  const state = load(root, slug);
  if (state.stage === "done") return null;
  return JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "SessionStart",
      additionalContext:
        `AI Software Factory: an unfinished task is active in this repository.\n${summarize(root, state)}\n` +
        "Mention it to the user if relevant; continue with /factory:run.",
    },
  });
}

// ---------- main ----------

const COMMANDS = {
  new: cmdNew, start: cmdStart, complete: cmdComplete, approve: cmdApprove, reject: cmdReject,
  fail: cmdFail, status: cmdStatus, list: cmdList, use: cmdUse, path: cmdPath, base: cmdBase,
};

function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const args = parseArgs(rest);
  if (!cmd || cmd === "help" || args.help) {
    console.log(USAGE);
    return cmd ? 0 : 2;
  }
  if (cmd === "session-context") {
    // A hook must never break the session: swallow every error.
    try {
      const out = cmdSessionContext(findRoot(args.root || process.env.CLAUDE_PROJECT_DIR));
      if (out) console.log(out);
    } catch { /* no context */ }
    return 0;
  }
  const fn = COMMANDS[cmd];
  if (!fn) {
    console.error(`Unknown command "${cmd}".\n\n${USAGE}`);
    return 2;
  }
  const root = findRoot(args.root);
  try {
    const out = fn(root, args, readConfig(root));
    if (out !== undefined) console.log(typeof out === "string" ? out : JSON.stringify(out, null, 2));
    return 0;
  } catch (e) {
    if (e instanceof FactoryError) {
      console.error(`factory: ${e.message}`);
      return e.code;
    }
    throw e;
  }
}

process.exitCode = main();
