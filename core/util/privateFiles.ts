/**
 * Owner-only files and folders for the product's own persisted text
 * (ROADMAP X15, X15e). POSIX: 0600 for files, 0700 for folders. Windows
 * ignores the mode bits, so there a folder made here gets an explicit ACL
 * (`icacls`): inheritance from the parent is cut and the user, SYSTEM and
 * Administrators get full control, inherited by everything created inside.
 * Hardening is per folder, once, when it is created: a spawn per file write
 * would be too slow, and files written with a plain `fs` call inherit it too.
 * A folder that already existed is never changed.
 */
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const PRIVATE_FILE_MODE = 0o600;
export const PRIVATE_DIR_MODE = 0o700;

/** Well-known SIDs, so nothing depends on the display language. */
const SID_SYSTEM = "S-1-5-18";
const SID_ADMINISTRATORS = "S-1-5-32-544";
/** SDDL names of the broad groups: Everyone, Authenticated Users, Users, Interactive, Guests, Anonymous, Domain Users. */
const BROAD_TRUSTEES = new Set([
  "WD",
  "AU",
  "BU",
  "IU",
  "BG",
  "AN",
  "DU",
  "S-1-1-0",
  "S-1-5-11",
  "S-1-5-32-545",
  "S-1-5-4",
  "S-1-5-32-546",
  "S-1-5-7",
]);
const ICACLS_TIMEOUT_MS = 10_000;

export interface WindowsAce {
  /** False for a deny entry. */
  allow: boolean;
  /** Came from the parent folder. */
  inherited: boolean;
  /** Applies to children only, not to the object itself. */
  inheritOnly: boolean;
  /** SDDL rights, for example `FA` (full control) or `0x1200a9`. */
  rights: string;
  /** SDDL trustee: an alias such as `SY`, `BA`, `BU`, or a SID. */
  trustee: string;
}

export interface WindowsAcl {
  sddl: string;
  /** Inheritance from the parent is cut. */
  isProtected: boolean;
  entries: WindowsAce[];
}

/** The absolute path of icacls.exe, so PATH and the working directory cannot substitute another program. */
function icaclsPath(): string {
  const root = process.env.SystemRoot || process.env.windir || "C:\\Windows";
  return path.join(root, "System32", "icacls.exe");
}

function icacls(args: string[]): void {
  execFileSync(icaclsPath(), args, {
    windowsHide: true,
    timeout: ICACLS_TIMEOUT_MS,
    stdio: "ignore",
  });
}

/** The account this process runs as, in the form icacls resolves. */
function currentWindowsAccount(): string {
  const name = os.userInfo().username;
  const domain = process.env.USERDOMAIN;
  return domain ? `${domain}\\${name}` : name;
}

/** Folders hardened by this process, with the identity each had at the time. */
const hardened = new Map<string, string>();

function identity(dir: string): string | undefined {
  try {
    const s = fs.statSync(dir, { bigint: true });
    return `${s.dev}:${s.ino}:${s.birthtimeNs}`;
  } catch {
    return undefined;
  }
}

/** True when a folder above `dir` was hardened by this process and is still that same folder, so `dir` inherits its ACL. */
function inheritsHardenedAcl(dir: string): boolean {
  let at = path.dirname(dir);
  for (;;) {
    const was = hardened.get(at.toLowerCase());
    if (was !== undefined && was === identity(at)) return true;
    const up = path.dirname(at);
    if (up === at) return false;
    at = up;
  }
}

/**
 * Windows: give `dir` an ACL of its own that grants only the current user,
 * SYSTEM and Administrators, inherited by what is created inside it. Returns
 * true when the folder is protected (by this call, or by a hardened folder
 * above it). Never throws: on a machine where icacls is missing, blocked or
 * fails, the folder keeps the ACL it inherited and the caller carries on.
 * Does nothing and returns false on other platforms.
 */
export function hardenPrivateDirWindows(dir: string): boolean {
  if (process.platform !== "win32") return false;
  try {
    const full = path.resolve(dir);
    if (inheritsHardenedAcl(full)) return true;
    const fullControl = "(OI)(CI)F";
    icacls([
      full,
      "/inheritance:r",
      "/grant:r",
      `${currentWindowsAccount()}:${fullControl}`,
      `*${SID_SYSTEM}:${fullControl}`,
      `*${SID_ADMINISTRATORS}:${fullControl}`,
    ]);
    const id = identity(full);
    if (id !== undefined) hardened.set(full.toLowerCase(), id);
    return true;
  } catch {
    return false;
  }
}

/** Parse the SDDL text of a DACL, for example `D:P(A;OICI;FA;;;SY)`. */
export function parseSddl(sddl: string): WindowsAcl {
  const dacl = /D:([A-Z]*)((?:\([^)]*\))*)/.exec(sddl);
  const entries: WindowsAce[] = [];
  for (const m of (dacl?.[2] ?? "").matchAll(/\(([^)]*)\)/g)) {
    const [type, flags = "", rights = "", , , trustee = ""] = m[1].split(";");
    const flagSet = new Set(flags.match(/../g) ?? []);
    entries.push({
      allow: type === "A",
      inherited: flagSet.has("ID"),
      inheritOnly: flagSet.has("IO"),
      rights,
      trustee,
    });
  }
  // The flags after `D:` are P, AR and AI, in any combination.
  const isProtected = /^(?:AR|AI)*P/.test(dacl?.[1] ?? "");
  return { sddl, isProtected, entries };
}

function saveAcls(target: string): string[] {
  const out = path.join(
    os.tmpdir(),
    `acl-${process.pid}-${crypto.randomBytes(6).toString("hex")}.txt`,
  );
  try {
    icacls([target, "/save", out]);
    return fs
      .readFileSync(out, "utf16le")
      .replace(/^\uFEFF/, "")
      .split(/\r?\n/);
  } finally {
    fs.rmSync(out, { force: true });
  }
}

/**
 * Windows: the ACL of one file or folder, read with `icacls /save` (which
 * prints SIDs, not localized names). `undefined` off Windows, and when the
 * ACL cannot be read.
 */
export function readWindowsAcl(target: string): WindowsAcl | undefined {
  if (process.platform !== "win32") return undefined;
  try {
    const sddl = saveAcls(path.resolve(target)).find((l) => /^[DOGS]:/.test(l));
    return sddl ? parseSddl(sddl) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Windows: the ACL of every entry directly inside `dir`, by name, from one
 * icacls run. Empty off Windows, and when the folder cannot be read.
 */
export function readWindowsAclsIn(dir: string): Map<string, WindowsAcl> {
  const acls = new Map<string, WindowsAcl>();
  if (process.platform !== "win32") return acls;
  try {
    // The file holds pairs of lines: a name relative to `dir`, then its SDDL.
    const lines = saveAcls(path.join(path.resolve(dir), "*"));
    for (let i = 0; i + 1 < lines.length; i += 2) {
      acls.set(lines[i].toLowerCase(), parseSddl(lines[i + 1]));
    }
  } catch {
    // unreadable: report nothing rather than guess
  }
  return acls;
}

/** True when the ACL lets a broad group (Everyone, Authenticated Users, Users and the like) at the object itself. */
export function aclIsLooselyShared(acl: WindowsAcl): boolean {
  return acl.entries.some(
    (e) => e.allow && !e.inheritOnly && BROAD_TRUSTEES.has(e.trustee),
  );
}

/** Create `dir` (and parents) owner-only. An existing folder is left alone. */
export function ensurePrivateDir(dir: string): void {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: PRIVATE_DIR_MODE });
    hardenPrivateDirWindows(dir);
  }
}

/** Append to a file that is created owner-only. */
export function appendPrivate(file: string, data: string): void {
  fs.appendFileSync(file, data, { mode: PRIVATE_FILE_MODE });
}

/** Write a file owner-only. The mode applies when the file is created. */
export function writePrivate(file: string, data: string): void {
  fs.writeFileSync(file, data, { mode: PRIVATE_FILE_MODE });
}

/**
 * True when group or others can read or write (POSIX mode bits). Windows has
 * no such bits and this returns false there: use `looselySharedFiles`.
 */
export function isLooselyShared(mode: number): boolean {
  return process.platform !== "win32" && (mode & 0o077) !== 0;
}

/**
 * Which of `files` other accounts can reach. POSIX: the mode bits. Windows:
 * the ACL, read with one icacls run per folder. A file that cannot be
 * examined is left out.
 */
export function looselySharedFiles(files: readonly string[]): string[] {
  if (process.platform !== "win32") {
    return files.filter((f) => {
      try {
        return isLooselyShared(fs.statSync(f).mode);
      } catch {
        return false;
      }
    });
  }
  const byDir = new Map<string, Map<string, WindowsAcl>>();
  return files.filter((f) => {
    const full = path.resolve(f);
    const dir = path.dirname(full);
    let acls = byDir.get(dir);
    if (!acls) byDir.set(dir, (acls = readWindowsAclsIn(dir)));
    const acl = acls.get(path.basename(full).toLowerCase());
    return acl !== undefined && aclIsLooselyShared(acl);
  });
}
