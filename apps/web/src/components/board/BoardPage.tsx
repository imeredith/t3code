import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { canSnooze } from "@t3tools/client-runtime/state/thread-settled";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import {
  AlarmClockIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  GitBranchIcon,
  InboxIcon,
  LoaderIcon,
} from "lucide-react";
import { useState, type DragEvent, type ReactNode } from "react";

import { isElectron } from "../../env";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useClientSettings } from "../../hooks/useSettings";
import { useThreadActions } from "../../hooks/useThreadActions";
import { m } from "../../i18n/messages";
import { cn } from "../../lib/utils";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import {
  useDelegatedUnderParent,
  useProjects,
  useQuietThreadShells,
  useServerConfigs,
} from "../../state/entities";
import { buildThreadRouteParams } from "../../threadRoutes";
import type { SidebarThreadSummary } from "../../types";
import { RelativeTime } from "../RelativeTime";
import { filterSidebarV2VisibleThreads } from "../Sidebar.logic";
import { pickSnoozePreset, resolveSnoozePresets, type SnoozePreset } from "../Sidebar.snooze";
import { ThreadRowLeadingStatus } from "../ThreadStatusIndicators";
import { Button } from "../ui/button";
import { SidebarInset } from "../ui/sidebar";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import {
  BOARD_COLUMNS,
  BOARD_DONE_LIMIT,
  bucketBoardThreads,
  resolveBoardDrop,
  type BoardColumn,
} from "./board.logic";

const DRAG_TYPE = "application/x-t3-board-thread";

interface Dragging {
  readonly key: string;
  readonly from: BoardColumn;
}

export function BoardPage() {
  const gt = useGT();
  const navigate = useNavigate();
  const threads = useQuietThreadShells();
  const delegatedUnderParent = useDelegatedUnderParent();
  const serverConfigs = useServerConfigs();
  const projects = useProjects();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const { settleThread, unsettleThread, snoozeThread, unsnoozeThread } = useThreadActions();
  // Re-bucket each minute so snoozes that wake move back without other activity.
  const nowMinute = useNowMinute();
  const [dragging, setDragging] = useState<Dragging | null>(null);
  const [overColumn, setOverColumn] = useState<BoardColumn | null>(null);
  const [snoozing, setSnoozing] = useState<{
    readonly thread: SidebarThreadSummary;
    readonly presets: ReadonlyArray<SnoozePreset>;
  } | null>(null);

  const visible = filterSidebarV2VisibleThreads(threads, null, delegatedUnderParent);
  const columns = bucketBoardThreads(visible, {
    now: `${nowMinute}:00.000Z`,
    isConfigLoaded: (thread) => serverConfigs.has(thread.environmentId),
  });
  const threadByKey = new Map(
    visible.map((thread) => [scopedThreadKey(threadRef(thread)), thread] as const),
  );
  const projectTitleByKey = new Map(
    projects.map((project) => [`${project.environmentId}:${project.id}`, project.title] as const),
  );

  const report = async (pending: Promise<AtomCommandResult<unknown, unknown>>, title: string) => {
    const result = await pending;
    if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title,
        description:
          thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt("An error occurred."),
      }),
    );
  };

  const drop = (to: BoardColumn) => {
    const current = dragging;
    setDragging(null);
    setOverColumn(null);
    if (current === null) return;
    const thread = threadByKey.get(current.key);
    if (thread === undefined) return;
    const ref = threadRef(thread);
    switch (resolveBoardDrop(current.from, to)) {
      case "settle":
        return void report(settleThread(ref), gt("Failed to settle thread"));
      case "unsettle":
        return void report(unsettleThread(ref), gt("Failed to un-settle thread"));
      case "wake":
        return void report(unsnoozeThread(ref), gt("Failed to wake thread"));
      case "snooze":
        if (!canSnooze(thread, { now: new Date().toISOString() })) {
          toastManager.add({
            type: "warning",
            title: gt("Could not snooze thread"),
            description: gt("Answer what the thread is waiting on first."),
          });
          return;
        }
        return setSnoozing({
          thread,
          presets: resolveSnoozePresets(new Date(), timestampFormat, thread.environmentId),
        });
      case null:
        return;
    }
  };

  const snoozeUntil = (presetId: string) => {
    if (snoozing === null) return;
    const { thread, presets } = snoozing;
    setSnoozing(null);
    const preset = pickSnoozePreset(presets, presetId, timestampFormat, thread.environmentId);
    if (preset === undefined) return;
    void report(
      snoozeThread(threadRef(thread), preset.snoozedUntil),
      gt("Failed to snooze thread"),
    );
  };

  const openThread = (thread: SidebarThreadSummary) =>
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(threadRef(thread)),
    });

  const columnMeta: Record<BoardColumn, { label: string; icon: ReactNode; empty: string }> = {
    snoozed: {
      label: gt("Snoozed", { $context: "board column of threads put away until later" }),
      icon: <AlarmClockIcon className="size-3.5 text-muted-foreground" />,
      empty: gt("Drop a thread here to snooze it"),
    },
    working: {
      label: gt("Working", { $context: "board column of threads an agent is running" }),
      icon: <LoaderIcon className="size-3.5 text-info" />,
      empty: gt("No agents are working"),
    },
    attention: {
      label: gt("Needs you", { $context: "board column of threads waiting on the user" }),
      icon: <CircleAlertIcon className="size-3.5 text-warning" />,
      empty: gt("Nothing is waiting on you"),
    },
    ready: {
      label: gt("Ready", { $context: "board column of finished threads to review" }),
      icon: <InboxIcon className="size-3.5 text-success" />,
      empty: gt("No threads to review"),
    },
    done: {
      label: gt("Done", { $context: "board column of settled threads" }),
      icon: <CircleCheckIcon className="size-3.5 text-muted-foreground" />,
      empty: gt("Drop a thread here to settle it"),
    },
  };

  return (
    <SidebarInset
      {...workspaceAreaProps("board", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <WorkspacePageHeader electron={isElectron} className="border-b">
        <h1 className="truncate text-sm font-medium">
          <T context="kanban board of threads">Board</T>
        </h1>
      </WorkspacePageHeader>
      <div className="min-h-0 flex-1 overflow-x-auto">
        <div className="flex h-full w-max min-w-full gap-3 p-4">
          {BOARD_COLUMNS.map((column) => {
            const items = columns[column];
            const shown = column === "done" ? items.slice(0, BOARD_DONE_LIMIT) : items;
            const accepts = dragging !== null && resolveBoardDrop(dragging.from, column) !== null;
            const onDragOver = (event: DragEvent) => {
              if (!accepts) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = "move";
              if (overColumn !== column) setOverColumn(column);
            };
            return (
              <section
                key={column}
                aria-label={columnMeta[column].label}
                onDragOver={onDragOver}
                onDragLeave={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                    setOverColumn((current) => (current === column ? null : current));
                  }
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  drop(column);
                }}
                className={cn(
                  "flex w-60 min-w-60 flex-1 flex-col rounded-xl border bg-muted/30",
                  accepts && "border-dashed",
                  overColumn === column && accepts && "border-solid border-ring bg-accent/40",
                )}
              >
                <header className="flex items-center gap-2 px-3 pt-3 pb-2 text-xs font-medium">
                  {columnMeta[column].icon}
                  <span className="truncate">{columnMeta[column].label}</span>
                  <span className="text-muted-foreground/70 tabular-nums">{items.length}</span>
                </header>
                <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-2 pb-2">
                  {column === "snoozed" && snoozing !== null ? (
                    <div className="space-y-2 rounded-lg border border-ring bg-background p-2.5 text-xs">
                      <p className="line-clamp-2">
                        <T>
                          Snooze{" "}
                          <span className="font-medium">
                            <Var>{snoozing.thread.title}</Var>
                          </span>{" "}
                          until
                        </T>
                      </p>
                      <div className="flex flex-wrap gap-1">
                        {snoozing.presets.map((preset) => (
                          <Button
                            key={preset.id}
                            size="xs"
                            variant="outline"
                            onClick={() => snoozeUntil(preset.id)}
                          >
                            {preset.label}
                          </Button>
                        ))}
                        <Button size="xs" variant="ghost" onClick={() => setSnoozing(null)}>
                          <T>Cancel</T>
                        </Button>
                      </div>
                    </div>
                  ) : null}
                  {shown.length === 0 && !(column === "snoozed" && snoozing !== null) ? (
                    <p className="px-1 py-6 text-center text-xs text-muted-foreground/70">
                      {columnMeta[column].empty}
                    </p>
                  ) : null}
                  {shown.map((thread) => {
                    const key = scopedThreadKey(threadRef(thread));
                    return (
                      <BoardCard
                        key={key}
                        thread={thread}
                        projectTitle={
                          projectTitleByKey.get(`${thread.environmentId}:${thread.projectId}`) ??
                          null
                        }
                        dragging={dragging?.key === key}
                        onOpen={() => openThread(thread)}
                        onDragStart={(event) => {
                          event.dataTransfer.effectAllowed = "move";
                          event.dataTransfer.setData(DRAG_TYPE, key);
                          setDragging({ key, from: column });
                        }}
                        onDragEnd={() => {
                          setDragging(null);
                          setOverColumn(null);
                        }}
                      />
                    );
                  })}
                  {items.length > shown.length ? (
                    <p className="px-1 py-2 text-center text-xs text-muted-foreground/70">
                      {gt("{count} more", {
                        $context: "more settled threads than the board shows",
                        count: items.length - shown.length,
                      })}
                    </p>
                  ) : null}
                </div>
              </section>
            );
          })}
        </div>
      </div>
    </SidebarInset>
  );
}

function BoardCard({
  thread,
  projectTitle,
  dragging,
  onOpen,
  onDragStart,
  onDragEnd,
}: {
  readonly thread: SidebarThreadSummary;
  readonly projectTitle: string | null;
  readonly dragging: boolean;
  readonly onOpen: () => void;
  readonly onDragStart: (event: DragEvent) => void;
  readonly onDragEnd: () => void;
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      draggable
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onOpen();
        }
      }}
      className={cn(
        "block w-full cursor-pointer rounded-lg border bg-background p-2.5 text-left shadow-xs/5 transition-colors hover:bg-accent/40 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        dragging && "opacity-50",
      )}
    >
      <div className="flex min-w-0 items-center gap-1.5 text-2xs text-muted-foreground">
        <span className="min-w-0 flex-1 truncate">{projectTitle}</span>
        <ThreadRowLeadingStatus thread={thread} />
      </div>
      <div className="mt-1 line-clamp-2 text-sm leading-snug text-foreground">{thread.title}</div>
      <div className="mt-1.5 flex min-w-0 items-center gap-1 text-2xs text-muted-foreground/80">
        {thread.branch ? (
          <>
            <GitBranchIcon className="size-3 shrink-0" />
            <span className="min-w-0 truncate font-mono">{thread.branch}</span>
          </>
        ) : null}
        <span className="ml-auto shrink-0 pl-2">
          <RelativeTime timestamp={thread.updatedAt} />
        </span>
      </div>
    </div>
  );
}

function threadRef(thread: Pick<SidebarThreadSummary, "environmentId" | "id">): ScopedThreadRef {
  return scopeThreadRef(thread.environmentId, thread.id);
}
