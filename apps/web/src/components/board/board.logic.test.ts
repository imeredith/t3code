import { ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadFixture } from "../../test-fixtures";
import { bucketBoardThreads, resolveBoardColumn, resolveBoardDrop } from "./board.logic";

const now = "2026-03-09T12:00:00.000Z";
const loaded = { now, configLoaded: true };

function runtime(status: "running" | "failed") {
  return {
    status,
    activeRunId: null,
    providerInstanceId: ProviderInstanceId.make("codex"),
    providerName: "Codex",
    lastError: status === "failed" ? "Provider turn failed." : null,
    updatedAt: "2026-03-09T10:05:00.000Z",
  };
}

describe("resolveBoardColumn", () => {
  it("places a thread by what it is doing", () => {
    expect(resolveBoardColumn(makeThreadFixture(), loaded)).toBe("ready");
    expect(resolveBoardColumn(makeThreadFixture({ runtime: runtime("running") }), loaded)).toBe(
      "working",
    );
    expect(resolveBoardColumn(makeThreadFixture({ hasPendingApprovals: true }), loaded)).toBe(
      "attention",
    );
    expect(resolveBoardColumn(makeThreadFixture({ runtime: runtime("failed") }), loaded)).toBe(
      "attention",
    );
  });

  it("puts settled and snoozed threads aside, once the server config says what they are", () => {
    const settled = makeThreadFixture({ settledOverride: "settled", settledAt: now });
    const snoozed = makeThreadFixture({
      snoozedAt: now,
      snoozedUntil: "2099-01-01T00:00:00.000Z",
    });
    expect(resolveBoardColumn(settled, loaded)).toBe("done");
    expect(resolveBoardColumn(snoozed, loaded)).toBe("snoozed");
    expect(resolveBoardColumn(settled, { now, configLoaded: false })).toBe("ready");
    expect(resolveBoardColumn(snoozed, { now, configLoaded: false })).toBe("ready");
  });

  it("shows a snoozed settled thread as snoozed, as the sidebar does", () => {
    const settledSnoozed = makeThreadFixture({
      settledOverride: "settled",
      settledAt: now,
      snoozedAt: now,
      snoozedUntil: "2099-01-01T00:00:00.000Z",
    });
    expect(resolveBoardColumn(settledSnoozed, loaded)).toBe("snoozed");
  });

  it("wakes a snooze whose time has passed", () => {
    const woke = makeThreadFixture({ snoozedAt: now, snoozedUntil: "2026-03-09T11:00:00.000Z" });
    expect(resolveBoardColumn(woke, loaded)).toBe("ready");
  });
});

describe("bucketBoardThreads", () => {
  it("lists each column newest first", () => {
    const older = makeThreadFixture({
      id: ThreadId.make("older"),
      updatedAt: "2026-03-09T10:00:00.000Z",
    });
    const newer = makeThreadFixture({
      id: ThreadId.make("newer"),
      updatedAt: "2026-03-09T11:00:00.000Z",
    });
    const columns = bucketBoardThreads([older, newer], { now, isConfigLoaded: () => true });
    expect(columns.ready.map((thread) => thread.id)).toEqual(["newer", "older"]);
    expect(columns.done).toEqual([]);
  });
});

describe("resolveBoardDrop", () => {
  it("has a way back out of every column a drop puts a thread in", () => {
    expect(resolveBoardDrop("ready", "done")).toBe("settle");
    expect(resolveBoardDrop("done", "ready")).toBe("unsettle");
    expect(resolveBoardDrop("ready", "snoozed")).toBe("snooze");
    expect(resolveBoardDrop("snoozed", "ready")).toBe("wake");
  });

  it("leaves the columns the agent drives alone", () => {
    expect(resolveBoardDrop("ready", "working")).toBeNull();
    expect(resolveBoardDrop("ready", "attention")).toBeNull();
    expect(resolveBoardDrop("working", "snoozed")).toBeNull();
    expect(resolveBoardDrop("done", "done")).toBeNull();
  });
});
