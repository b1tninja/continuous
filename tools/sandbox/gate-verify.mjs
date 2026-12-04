#!/usr/bin/env node
// Verifies a sandbox gate result (SB1, SB14; plans/research/area-isolation-sandbox-gate.md section 5.2).
// Plain Node, no install. The gate itself runs only on the owner's machine (Windows Sandbox does not
// exist on hosted runners); CI only reads the file it left behind. A person can fabricate the file:
// this is a safety net against a forgotten or stale gate, not against a hostile maintainer.
//
//   node tools/sandbox/gate-verify.mjs release-gates/<tag>.json --commit <sha> [--commit-time <iso>]
//        [--tag <tag>] [--artifact name=sha256 ...] [--expected tools/sandbox/expected.json]
//        [--min-guest-build 10.0.22621]
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const SCHEMA = 1;
export const MAX_AGE_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;
const NON_PASS = new Set(["fail", "skip", "na"]);
const SHA256 = /^[0-9a-f]{64}$/;
const BUILD = /^\d+\.\d+\.\d+(\.\d+)?$/;

/** Compares two dotted Windows build strings numerically: negative, zero or positive. */
export function compareBuilds(a, b) {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

function isoTime(value) {
  const t = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isNaN(t) ? undefined : t;
}

function checkWaiverEntries(expected, now) {
  const problems = [];
  for (const w of expected.waivers ?? []) {
    const label = `waiver ${w.id ?? "(no id)"}`;
    if (!w.id || !w.reason || !w.ticket || !Array.isArray(w.statuses))
      problems.push(`${label} needs id, reason, ticket and statuses`);
    const until = isoTime(w.expires);
    if (until === undefined) problems.push(`${label} has no valid expiry date`);
    else if (until < now) problems.push(`${label} expired on ${w.expires}`);
  }
  return problems;
}

function checkResults(result, expected) {
  const problems = [];
  const waivers = new Map((expected.waivers ?? []).map((w) => [w.id, w]));
  const ids = new Set();
  const counts = { pass: 0, fail: 0, na: 0, skip: 0 };
  for (const r of result.results ?? []) {
    if (ids.has(r.id)) problems.push(`test ${r.id} appears twice`);
    ids.add(r.id);
    if (r.status === "pass") counts.pass++;
    else if (NON_PASS.has(r.status)) {
      counts[r.status]++;
      const w = waivers.get(r.id);
      if (!w || !Array.isArray(w.statuses) || !w.statuses.includes(r.status))
        problems.push(`test ${r.id} is ${r.status} and has no waiver for it`);
    } else problems.push(`test ${r.id} has unknown status "${r.status}"`);
  }
  if (!ids.size) problems.push("the result lists no tests");
  for (const k of Object.keys(counts))
    if (result.summary?.[k] !== counts[k])
      problems.push(
        `summary.${k} is ${result.summary?.[k]} but the results count ${counts[k]}`,
      );
  return problems;
}

function checkFidelity(result, minGuestBuild) {
  const problems = [];
  const host = result.host ?? {};
  const guest = result.guest ?? {};
  if (!BUILD.test(host.os_build ?? ""))
    problems.push("host.os_build is missing");
  if (!host.wsb_version) problems.push("host.wsb_version is missing");
  if (!BUILD.test(guest.os_build ?? ""))
    problems.push("guest.os_build is missing");
  else if (minGuestBuild && compareBuilds(guest.os_build, minGuestBuild) < 0)
    problems.push(
      `guest.os_build ${guest.os_build} is older than the oldest supported build ${minGuestBuild}`,
    );
  for (const pin of ["node", "vscode"])
    if (!guest.pins?.[pin]) problems.push(`guest.pins.${pin} is missing`);
  if (guest.networking !== "disabled")
    problems.push(
      `guest.networking is "${guest.networking}", expected "disabled"`,
    );
  return problems;
}

function checkArtifacts(result, wanted) {
  const problems = [];
  const have = new Map((result.artifacts ?? []).map((a) => [a.name, a.sha256]));
  for (const [name, sha] of have)
    if (!SHA256.test(sha ?? ""))
      problems.push(`artifact ${name} has no sha256`);
  for (const [name, sha] of Object.entries(wanted ?? {}))
    if (!have.has(name)) problems.push(`artifact ${name} is not in the result`);
    else if (have.get(name) !== sha)
      problems.push(
        `artifact ${name} hash differs from the one this run built`,
      );
  return problems;
}

function checkFreshness(result, { commitTime, now }) {
  const problems = [];
  const finished = isoTime(result.finished);
  if (finished === undefined) return ["finished is missing or not a date"];
  const started = isoTime(result.started);
  if (started !== undefined && started > finished)
    problems.push("started is after finished");
  if (finished > now) problems.push("finished is in the future");
  if (now - finished > MAX_AGE_DAYS * DAY_MS)
    problems.push(`finished more than ${MAX_AGE_DAYS} days ago`);
  const ct = commitTime === undefined ? undefined : isoTime(commitTime);
  if (commitTime !== undefined && ct === undefined)
    problems.push("the commit time is not a date");
  else if (ct !== undefined && finished < ct)
    problems.push("the gate finished before the commit was made");
  return problems;
}

/**
 * Problems with a gate result, an empty list when it passes.
 * `ctx`: { commit, tag?, commitTime?, artifacts?: {name: sha256}, minGuestBuild?, now? }
 */
export function verifyGate(result, expected, ctx) {
  const now = ctx.now ?? Date.now();
  const problems = [];
  if (result?.schema !== SCHEMA)
    return [`schema is ${result?.schema}, expected ${SCHEMA}`];
  if (result.commit !== ctx.commit)
    problems.push(`commit is ${result.commit}, expected ${ctx.commit}`);
  if (ctx.tag !== undefined && result.tag !== ctx.tag)
    problems.push(`tag is ${result.tag}, expected ${ctx.tag}`);
  return [
    ...problems,
    ...checkArtifacts(result, ctx.artifacts),
    ...checkFidelity(result, ctx.minGuestBuild),
    ...checkFreshness(result, { commitTime: ctx.commitTime, now }),
    ...checkWaiverEntries(expected, now),
    ...checkResults(result, expected),
  ];
}

function parseArgs(argv) {
  const ctx = { artifacts: {} };
  let file;
  let expectedPath = "tools/sandbox/expected.json";
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--commit") ctx.commit = argv[++i];
    else if (a === "--tag") ctx.tag = argv[++i];
    else if (a === "--commit-time") ctx.commitTime = argv[++i];
    else if (a === "--min-guest-build") ctx.minGuestBuild = argv[++i];
    else if (a === "--expected") expectedPath = argv[++i];
    else if (a === "--artifact") {
      const [name, sha] = argv[++i].split("=");
      ctx.artifacts[name] = sha;
    } else if (!file) file = a;
  }
  return { file, expectedPath, ctx };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const { file, expectedPath, ctx } = parseArgs(process.argv.slice(2));
  if (!file || !ctx.commit) {
    console.error(
      "usage: gate-verify.mjs <gate-result.json> --commit <sha> [...]",
    );
    process.exit(2);
  }
  const problems = verifyGate(
    JSON.parse(readFileSync(file, "utf8")),
    JSON.parse(readFileSync(expectedPath, "utf8")),
    ctx,
  );
  if (problems.length) {
    console.error(`gate-verify: ${problems.length} problem(s) in ${file}`);
    for (const p of problems) console.error(`  ${p}`);
    process.exit(1);
  }
  console.log(`gate-verify: ok (${file})`);
}
