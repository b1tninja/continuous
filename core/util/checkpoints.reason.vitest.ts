import { describe, expect, it } from "vitest";
import type { FileCheckpoint, IDE } from "..";
import {
  addFileSnapshot,
  checkpointSkipNotice,
  checkpointUnrestorableReason,
  confirmedRestore,
  MAX_SKIP_REASON_CHARS,
  planRestore,
  previewRestore,
  restoreItemReason,
  snapshotFile,
  type RestoreItem,
} from "./checkpoints";
import { canarySecrets } from "./secretScan/canary";

/* ROADMAP UR11: a snapshot that could not be taken keeps the reason. */

const uri = "file:///w/a.ts";

function failing(error: unknown, at: "readFile" | "fileExists" = "readFile") {
  const ide = {
    fileExists: async () => true,
    readFile: async () => "x",
    getFileStats: async () => ({}),
    [at]: async () => {
      throw error;
    },
  };
  return ide as unknown as IDE;
}

const OLD: FileCheckpoint = { uri, existed: true, skipped: "unreadable" };

describe("the reason a snapshot failed", () => {
  it("is kept, and shown in the notice and the preview", async () => {
    const file = await snapshotFile(failing(new Error("EBUSY: locked")), uri);
    expect(file).toEqual({
      uri,
      existed: true,
      skipped: "unreadable",
      skipReason: "EBUSY: locked",
    });
    const why = "it could not be read (EBUSY: locked)";
    expect(checkpointSkipNotice(file)).toContain(why);
    expect(checkpointUnrestorableReason(file)).toBe(why);
  });

  it("names the check that failed when the file was never read", async () => {
    const ide = failing(undefined, "none" as never);
    const judged = await snapshotFile(ide, uri, () => {
      throw new TypeError("os.homedir is not a function");
    });
    expect(judged.skipReason).toBe(
      "checking whether the file can hold credentials failed: os.homedir is not a function",
    );
    expect(checkpointUnrestorableReason(judged)).toContain(
      "its copy could not be taken",
    );
    expect(checkpointSkipNotice(judged)).not.toContain("another program");
    const exists = await snapshotFile(failing("offline", "fileExists"), uri);
    expect(exists.skipReason).toBe(
      "checking whether the file exists failed: offline",
    );
  });

  it("is one bounded, masked line and never empty", async () => {
    const long = await snapshotFile(failing(new Error("a\n".repeat(900))), uri);
    expect(long.skipReason!.length).toBeLessThanOrEqual(MAX_SKIP_REASON_CHARS);
    expect(long.skipReason).not.toContain("\n");
    const secret = canarySecrets().githubToken;
    const masked = await snapshotFile(failing(new Error(`no ${secret}`)), uri);
    expect(masked.skipReason).not.toContain(secret);
    for (const odd of [undefined, "", new Error(""), Object.create(null)]) {
      expect((await snapshotFile(failing(odd), uri)).skipReason).toBeTruthy();
    }
  });

  it("an empty read of a file with bytes is a failure, not an empty copy", async () => {
    const sized = (size: number) =>
      ({
        fileExists: async () => true,
        readFile: async () => "",
        getFileStats: async () => ({ [uri]: { size, lastModified: 0 } }),
      }) as unknown as IDE;
    expect(await snapshotFile(sized(1200), uri)).toEqual({
      uri,
      existed: true,
      skipped: "unreadable",
      skipReason: "the editor returned no text for a file of 1200 bytes",
    });
    for (const size of [0, 3]) {
      expect(await snapshotFile(sized(size), uri)).toEqual({
        uri,
        existed: true,
        content: "",
      });
    }
  });

  it("is absent for a skip made on purpose", async () => {
    const ide = failing(new Error("never read"));
    expect(await snapshotFile(ide, "file:///w/.env")).toEqual({
      uri: "file:///w/.env",
      existed: true,
      skipped: "secret",
    });
  });
});

describe("why a file cannot be restored", () => {
  it.each(["secret", "too_large", "evicted"] as const)(
    "uses the notice's words for %s",
    (skipped) => {
      const file = { uri, existed: true, skipped };
      expect(checkpointSkipNotice(file)).toContain(
        `${checkpointUnrestorableReason(file)}.`,
      );
    },
  );

  it("says an older checkpoint has no reason and cannot be recovered", async () => {
    const saved = JSON.parse(JSON.stringify(addFileSnapshot([], "t1", OLD, 0)));
    const [item] = await previewRestore(
      failing(new Error("unused")),
      planRestore(saved, ["t1"], "t1"),
    );
    expect(item.action).toBe("unrestorable");
    expect(checkpointUnrestorableReason(item.snapshot)).toContain(
      "cannot be recovered",
    );
  });

  it("copes with a saved snapshot of an odd shape", () => {
    expect(checkpointUnrestorableReason({ uri, existed: true })).toBe(
      "no copy of it was kept",
    );
    expect(
      checkpointUnrestorableReason({ ...OLD, skipReason: 7 as never }),
    ).toContain("cannot be recovered");
  });
});

describe("a file that cannot be read when restoring", () => {
  const kept: FileCheckpoint = { uri, existed: true, content: "before" };
  const other: FileCheckpoint = {
    uri: "file:///w/b.ts",
    existed: true,
    content: "before",
  };
  const ide = {
    fileExists: async () => true,
    readFile: async (u: string) => {
      if (u === uri) throw new Error("EBUSY: locked.");
      return "now";
    },
  } as unknown as IDE;

  it("is listed with the error, and the other files are still compared", async () => {
    const items = await previewRestore(ide, [kept, other]);
    expect(items).toEqual([
      {
        uri,
        action: "unrestorable",
        snapshot: kept,
        readError: "EBUSY: locked",
      },
      { uri: other.uri, action: "restore", snapshot: other },
    ]);
    expect(restoreItemReason(items[0])).toBe(
      "it cannot be read now (EBUSY: locked). Its copy is kept, so you can try again",
    );
  });

  it("is listed when its existence cannot be checked", async () => {
    const created = { uri, existed: false };
    const [item] = await previewRestore(failing("offline", "fileExists"), [
      created,
    ]);
    expect(item).toMatchObject({
      action: "unrestorable",
      readError: "offline",
    });
  });

  it("keeps its copy and is left alone on confirm, even if readable again", async () => {
    const shown = await previewRestore(ide, [kept, other]);
    const again: RestoreItem = { uri, action: "restore", snapshot: kept };
    const { apply, heldBack, keep } = confirmedRestore(shown, [
      again,
      shown[1],
    ]);
    expect(apply).toEqual([shown[1]]);
    expect(heldBack).toEqual([]);
    expect([...keep]).toEqual([uri]);
  });

  it("is reported when it became unreadable after the preview", async () => {
    const fresh = await previewRestore(ide, [kept]);
    const { apply, heldBack, keep } = confirmedRestore(
      [{ uri, action: "restore", snapshot: kept }],
      fresh,
    );
    expect(apply).toEqual([]);
    expect(heldBack).toEqual([
      { uri, error: "it cannot be read now (EBUSY: locked)" },
    ]);
    expect(keep.has(uri)).toBe(true);
  });

  it("a change the preview did not show is held back", () => {
    const item: RestoreItem = { uri, action: "restore", snapshot: kept };
    expect(confirmedRestore([], [item]).heldBack).toHaveLength(1);
    const moved: RestoreItem = { ...item, action: "recreate" };
    expect(confirmedRestore([item], [moved]).apply).toEqual([moved]);
    const lost: RestoreItem = { uri, action: "unrestorable", snapshot: OLD };
    expect(confirmedRestore([lost], [lost])).toEqual({
      apply: [],
      heldBack: [],
      keep: new Set(),
    });
  });
});
