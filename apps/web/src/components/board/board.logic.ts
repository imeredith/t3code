import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";

import type { SidebarThreadSummary } from "../../types";
import { resolveSidebarRowStatus } from "../Sidebar.logic";

export const BOARD_COLUMNS = ["snoozed", "working", "attention", "ready", "done"] as const;
export type BoardColumn = (typeof BOARD_COLUMNS)[number];

/** Settled threads load newest first; the board shows this many before saying how many more. */
export const BOARD_DONE_LIMIT = 50;

type BoardThread = Parameters<typeof resolveSidebarRowStatus>[0] &
  Pick<SidebarThreadSummary, "settledOverride" | "snoozedUntil" | "updatedAt">;

export function resolveBoardColumn(
  thread: BoardThread,
  input: { readonly now: string; readonly configLoaded: boolean },
): BoardColumn {
  // Without the server config the sidebar treats settled and snoozed as unknown; so does the board.
  // Snooze outranks settle, as in the sidebar: snoozing a settled thread keeps it settled.
  if (input.configLoaded && effectiveSnoozed(thread, { now: input.now })) return "snoozed";
  if (input.configLoaded && thread.settledOverride === "settled") return "done";
  switch (resolveSidebarRowStatus(thread)) {
    case "approval":
    case "input":
    case "request":
    case "failed":
    case "limited":
      return "attention";
    case "preparing":
    case "working":
    case "waiting":
      return "working";
    default:
      return "ready";
  }
}

export function bucketBoardThreads<T extends BoardThread>(
  threads: readonly T[],
  input: { readonly now: string; readonly isConfigLoaded: (thread: T) => boolean },
): Record<BoardColumn, T[]> {
  const columns: Record<BoardColumn, T[]> = {
    snoozed: [],
    working: [],
    attention: [],
    ready: [],
    done: [],
  };
  for (const thread of threads) {
    columns[
      resolveBoardColumn(thread, { now: input.now, configLoaded: input.isConfigLoaded(thread) })
    ].push(thread);
  }
  const newestFirst = (left: T, right: T) => right.updatedAt.localeCompare(left.updatedAt);
  for (const column of BOARD_COLUMNS) columns[column].sort(newestFirst);
  return columns;
}

export type BoardDropAction = "settle" | "unsettle" | "wake" | "snooze";

/**
 * What dropping a card from one column on another does. Working and Needs you follow the agent,
 * so they take no drops; Ready is "back in the inbox", which reverses Done and Snoozed.
 */
export function resolveBoardDrop(from: BoardColumn, to: BoardColumn): BoardDropAction | null {
  if (from === to) return null;
  if (to === "done") return "settle";
  if (to === "snoozed") return from === "working" ? null : "snooze";
  if (to === "ready") {
    if (from === "done") return "unsettle";
    if (from === "snoozed") return "wake";
  }
  return null;
}
