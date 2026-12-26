#!/usr/bin/env node
// Runs the quality gates from .factory/config.json in order and writes
// gate-report.json. Deterministic: no LLM decides whether checks passed.
// Exit 0 = all required gates green, 1 = a required gate failed, 2 = config error.
//
// A gate is either a command string or an object:
//   { "run": "tflint", "requires": "tflint", "optional": true, "timeoutSec": 300, "cwd": "infra" }
//   requires: a binary that must be on PATH; when it is missing the gate fails,
//             or is skipped if optional.
//   optional: a failing optional gate is reported as "warn" and does not fail the run.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  FactoryError, parseArgs, findRoot, readConfig, currentSlug, statePath, workDir, writeJson, now, unsafeTfTests,
} from "./lib.mjs";

const TF_TEST = /\b(terraform|tofu)\b[^;&|]*\btest\b/;

const TAIL = 4000;

function onPath(bin) {
  return spawnSync("sh", ["-c", `command -v "${bin.replace(/"/g, "")}"`], { stdio: "ignore" }).status === 0;
}

function normalize(name, gate) {
  if (typeof gate === "string") return { name, run: gate, optional: false };
  if (gate && typeof gate.run === "string") return { name, optional: false, ...gate };
  throw new FactoryError(`Gate "${name}" must be a command string or an object with "run".`, 2);
}

function runGate(root, gate, defaultTimeoutSec) {
  const started = Date.now();
  const base = { name: gate.name, run: gate.run, optional: !!gate.optional };
  if (gate.requires && !onPath(gate.requires)) {
    return {
      ...base,
      status: gate.optional ? "skipped" : "fail",
      reason: `${gate.requires} is not installed`,
      durationMs: 0,
    };
  }
  const cwd = gate.cwd ? resolve(root, gate.cwd) : root;
  if (TF_TEST.test(gate.run)) {
    const unsafe = unsafeTfTests(cwd);
    if (unsafe.length) {
      return {
        ...base,
        status: "fail",
        reason: `refused to run: these .tftest.hcl files would apply against a real provider (add mock_provider or command = plan): ${unsafe.join(", ")}`,
        durationMs: 0,
      };
    }
  }
  const timeoutMs = (gate.timeoutSec ?? defaultTimeoutSec) * 1000;
  const r = spawnSync(gate.run, {
    cwd,
    shell: true,
    encoding: "utf8",
    timeout: timeoutMs,
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, CI: "1", NEXT_TELEMETRY_DISABLED: "1", TF_IN_AUTOMATION: "1", TF_INPUT: "0", FORCE_COLOR: "0" },
  });
  const output = `${r.stdout ?? ""}${r.stderr ?? ""}`;
  const timedOut = r.error?.code === "ETIMEDOUT" || r.signal === "SIGTERM";
  const passed = r.status === 0 && !timedOut;
  return {
    ...base,
    status: passed ? "pass" : gate.optional ? "warn" : "fail",
    exitCode: r.status,
    ...(timedOut ? { reason: `timed out after ${timeoutMs / 1000}s` } : {}),
    ...(r.error && !timedOut ? { reason: r.error.message } : {}),
    durationMs: Date.now() - started,
    outputTail: output.length > TAIL ? "…" + output.slice(-TAIL) : output,
  };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log("factory-gate.mjs [--only a,b] [--out FILE] [--no-write] [--root DIR] [--task SLUG]");
    return 0;
  }
  const root = findRoot(args.root);
  const cfg = readConfig(root);
  if (cfg._missing) throw new FactoryError("No .factory/config.json. Run /factory:init first.", 2);

  let gates = Object.entries(cfg.gates ?? {}).filter(([, g]) => g !== null && g !== false).map(([n, g]) => normalize(n, g));
  if (typeof args.only === "string") {
    const only = new Set(args.only.split(",").map((s) => s.trim()));
    const unknown = [...only].filter((n) => !gates.some((g) => g.name === n));
    if (unknown.length) throw new FactoryError(`Unknown gate(s): ${unknown.join(", ")}`, 2);
    gates = gates.filter((g) => only.has(g.name));
  }
  if (!gates.length) throw new FactoryError('No gates configured in .factory/config.json "gates". A pipeline without checks cannot verify anything.', 2);

  const startedAt = now();
  const results = [];
  for (const g of gates) {
    process.stderr.write(`gate ${g.name}: ${g.run}\n`);
    const r = runGate(root, g, cfg.verify.gateTimeoutSec);
    process.stderr.write(`  → ${r.status}${r.reason ? ` (${r.reason})` : ""} in ${(r.durationMs / 1000).toFixed(1)}s\n`);
    results.push(r);
  }
  const failed = results.filter((r) => r.status === "fail").map((r) => r.name);
  const slug = typeof args.task === "string" ? args.task : currentSlug(root);
  const report = {
    ok: failed.length === 0,
    task: slug,
    startedAt,
    finishedAt: now(),
    partial: typeof args.only === "string",
    failed,
    results,
  };

  if (!args["no-write"]) {
    const out = typeof args.out === "string"
      ? resolve(args.out)
      : slug && existsSync(statePath(root, slug))
        ? join(workDir(root, slug), "gate-report.json")
        : join(root, ".factory", "gate-report.json");
    writeJson(out, report);
    process.stderr.write(`report: ${out}\n`);
  }

  const line = results.map((r) => `${r.name}=${r.status}`).join("  ");
  console.log(`${report.ok ? "GATES GREEN" : "GATES RED"}  ${line}`);
  for (const r of results.filter((x) => x.status === "fail" || x.status === "warn")) {
    console.log(`\n--- ${r.name} (${r.status}) ${r.reason ?? `exit ${r.exitCode}`} ---\n${(r.outputTail ?? "").slice(-1500)}`);
  }
  return report.ok ? 0 : 1;
}

try {
  process.exitCode = main();
} catch (e) {
  if (e instanceof FactoryError) {
    console.error(`factory-gate: ${e.message}`);
    process.exitCode = e.code;
  } else throw e;
}
