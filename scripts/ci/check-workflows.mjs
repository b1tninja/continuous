#!/usr/bin/env node
// Workflow hygiene (CI22, CI37). Plain Node, no install, line-based: the workflows
// use a flat, regular layout (jobs at two spaces, job keys at four).
//   node scripts/ci/check-workflows.mjs [workflowDir]
// Fails when a job sets no `timeout-minutes` (a hung job holds a runner slot for the
// six-hour default), or when a third-party action (not `actions/*`, not a local
// path) is referenced by a tag or branch instead of a full commit SHA.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SHA = /^[0-9a-f]{40}$/;

/** Jobs of one workflow file's text: [{name, line, hasTimeout, callsWorkflow}]. */
export function scanJobs(text) {
  const lines = text.split(/\r?\n/);
  const jobs = [];
  let inJobs = false;
  let cur = null;
  lines.forEach((raw, i) => {
    if (/^jobs:\s*(#.*)?$/.test(raw)) {
      inJobs = true;
      return;
    }
    if (/^\S/.test(raw) && !raw.startsWith("#")) inJobs = false;
    if (!inJobs) return;
    const job = /^ {2}([A-Za-z0-9_-]+):\s*(#.*)?$/.exec(raw);
    if (job) {
      cur = {
        name: job[1],
        line: i + 1,
        hasTimeout: false,
        callsWorkflow: false,
      };
      jobs.push(cur);
      return;
    }
    if (!cur) return;
    if (/^ {4}timeout-minutes:/.test(raw)) cur.hasTimeout = true;
    // A job that calls a reusable workflow cannot carry timeout-minutes.
    if (/^ {4}uses:/.test(raw)) cur.callsWorkflow = true;
  });
  return jobs;
}

/** Third-party `uses:` references not pinned by SHA: [{line, ref}]. */
export function scanUses(text) {
  const out = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const m = /^\s*-?\s*uses:\s*([^\s#]+)/.exec(raw);
    if (!m) return;
    const ref = m[1];
    if (ref.startsWith("./") || ref.startsWith("actions/")) return;
    const at = ref.lastIndexOf("@");
    if (at < 0 || !SHA.test(ref.slice(at + 1))) out.push({ line: i + 1, ref });
  });
  return out;
}

/** Findings for the workflow files in `dir`: [{file, line, message}]. */
export function check(dir) {
  const out = [];
  for (const f of fs.readdirSync(dir).sort()) {
    if (!/\.ya?ml$/.test(f)) continue;
    const text = fs.readFileSync(path.join(dir, f), "utf8");
    for (const j of scanJobs(text)) {
      if (!j.hasTimeout && !j.callsWorkflow) {
        out.push({
          file: f,
          line: j.line,
          message: `job ${j.name} has no timeout-minutes`,
        });
      }
    }
    for (const u of scanUses(text)) {
      out.push({
        file: f,
        line: u.line,
        message: `${u.ref} is not pinned by a full commit SHA`,
      });
    }
  }
  return out;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const root = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../..",
  );
  const dir = process.argv[2] ?? path.join(root, ".github/workflows");
  const findings = check(dir);
  for (const f of findings) console.error(`${f.file}:${f.line}: ${f.message}`);
  console.log(`${findings.length} finding(s)`);
  process.exit(findings.length ? 1 : 0);
}
