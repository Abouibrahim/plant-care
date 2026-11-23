// Handing a kind's list to the share sheet (Phase 13): the text alone, a dismissed sheet changes
// nothing, and a phone with no share sheet, or one that refuses, copies the text instead. And the
// backup handed on as a text file (Phase 19): offered only where the phone can share files.
import { describe, expect, it, vi } from "vitest";
import { canShareFiles, shareFile, shareText, type FileShareTarget, type ShareTarget } from "../src/lib/share";

const failure = (name: string) => Object.assign(new Error(name), { name });

/** A phone with the given share sheet and clipboard, either missing when not given. */
function target(share?: ShareTarget["share"], writeText?: (text: string) => Promise<void>): ShareTarget {
  return { share, clipboard: writeText ? { writeText } : undefined };
}

describe("sharing a kind's list", () => {
  it("opens the share sheet with the text alone", async () => {
    const share = vi.fn(async () => undefined);
    const writeText = vi.fn(async () => undefined);
    expect(await shareText("Water · Farm", target(share, writeText))).toBe("shared");
    expect(share).toHaveBeenCalledTimes(1);
    expect(share).toHaveBeenCalledWith({ text: "Water · Farm" });
    expect(writeText).not.toHaveBeenCalled();
  });

  it("asks for the sheet as the navigator's own method, before anything is awaited, so it runs within the tap", async () => {
    let calls = 0;
    const nav: ShareTarget = {
      share(this: unknown) {
        // Chrome's navigator.share throws "Illegal invocation" when called off its navigator.
        if (this !== nav) return Promise.reject(new TypeError("Illegal invocation"));
        calls += 1;
        return Promise.resolve();
      },
    };
    const pending = shareText("Water · Farm", nav);
    expect(calls).toBe(1);
    expect(await pending).toBe("shared");
  });

  it("does nothing when the sheet is dismissed", async () => {
    const writeText = vi.fn(async () => undefined);
    const nav = target(() => Promise.reject(failure("AbortError")), writeText);
    expect(await shareText("Water · Farm", nav)).toBe("cancelled");
    expect(writeText).not.toHaveBeenCalled();
  });

  it("copies the text where there is no share sheet, or when it refuses", async () => {
    const writeText = vi.fn(async () => undefined);
    expect(await shareText("Water · Farm", target(undefined, writeText))).toBe("copied");
    expect(writeText).toHaveBeenLastCalledWith("Water · Farm");
    const refused = target(() => Promise.reject(failure("NotAllowedError")), writeText);
    expect(await shareText("Prune · Farm", refused)).toBe("copied");
    expect(writeText).toHaveBeenLastCalledWith("Prune · Farm");
  });

  it("fails when neither works", async () => {
    await expect(shareText("Water · Farm", target())).rejects.toThrow();
    const nav = target(
      () => Promise.reject(failure("DataError")),
      () => Promise.reject(failure("NotAllowedError")),
    );
    await expect(shareText("Water · Farm", nav)).rejects.toThrow();
  });
});

const BACKUP_TXT = "plant-care-backup-2026-11-17.txt";
const BACKUP_TEXT = '{"app":"plant-care","format":1,"tables":{"species":[{"id":"sp1","common_names":{"ar":"زيتون"}}]}}';

describe("sharing the backup as a file", () => {
  it("can share files where canShare accepts a tiny text file, asked as the navigator's own method", () => {
    const probes: Array<{ files: File[] }> = [];
    const nav: FileShareTarget = {
      share: async () => undefined,
      canShare(this: unknown, data: { files: File[] }) {
        // Chrome's navigator.canShare throws "Illegal invocation" when called off its navigator.
        if (this !== nav) throw new TypeError("Illegal invocation");
        probes.push(data);
        return true;
      },
    };
    expect(canShareFiles(nav)).toBe(true);
    expect(probes).toHaveLength(1);
    expect(probes[0].files).toHaveLength(1);
    const [probe] = probes[0].files;
    expect(probe).toBeInstanceOf(File);
    expect(probe.type).toBe("text/plain");
    expect(probe.name.endsWith(".txt")).toBe(true);
    expect(probe.size).toBeLessThan(16);
  });

  it("cannot share files where canShare refuses them, or where canShare or share is missing", () => {
    const share = async () => undefined;
    expect(canShareFiles({ share, canShare: () => false })).toBe(false);
    expect(canShareFiles({ share })).toBe(false);
    expect(canShareFiles({ canShare: () => true })).toBe(false);
    expect(canShareFiles({})).toBe(false);
  });

  it("hands the sheet one text file, named as given and holding the text", async () => {
    const share = vi.fn<(data: { files: File[] }) => Promise<void>>(async () => undefined);
    expect(await shareFile(BACKUP_TXT, BACKUP_TEXT, { share, canShare: () => true })).toBe("shared");
    expect(share).toHaveBeenCalledTimes(1);
    const { files } = share.mock.calls[0][0];
    expect(files).toHaveLength(1);
    expect(files[0]).toBeInstanceOf(File);
    expect(files[0].name).toBe(BACKUP_TXT);
    expect(files[0].type).toBe("text/plain");
    expect(await files[0].text()).toBe(BACKUP_TEXT);
  });

  it("asks for the sheet as the navigator's own method, before anything is awaited, so it runs within the tap", async () => {
    let calls = 0;
    const nav: FileShareTarget = {
      share(this: unknown) {
        if (this !== nav) return Promise.reject(new TypeError("Illegal invocation"));
        calls += 1;
        return Promise.resolve();
      },
    };
    const pending = shareFile(BACKUP_TXT, BACKUP_TEXT, nav);
    expect(calls).toBe(1);
    expect(await pending).toBe("shared");
  });

  it("is cancelled, not failed, when the sheet is dismissed", async () => {
    expect(await shareFile(BACKUP_TXT, BACKUP_TEXT, { share: () => Promise.reject(failure("AbortError")) })).toBe("cancelled");
  });

  it("throws on any other refusal, and where there is no share sheet", async () => {
    await expect(shareFile(BACKUP_TXT, BACKUP_TEXT, { share: () => Promise.reject(failure("NotAllowedError")) })).rejects.toMatchObject({ name: "NotAllowedError" });
    await expect(shareFile(BACKUP_TXT, BACKUP_TEXT, { share: () => Promise.reject(failure("DataError")) })).rejects.toMatchObject({ name: "DataError" });
    await expect(shareFile(BACKUP_TXT, BACKUP_TEXT, {})).rejects.toThrow();
  });
});
