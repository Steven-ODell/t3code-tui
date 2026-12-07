import { TASK_FOLDER_DEFAULT_REPOSITORIES_MAX, type ProjectId, type WorkspaceFolder } from "@t3tools/contracts";
import { isMultiRepo } from "./repositories";
import { theme } from "./theme";
import type { ColorInput } from "@opentui/core";
import { useEffect, useState } from "react";
import { useKeyboard, useTerminalDimensions } from "@opentui/react";
import {
  rowText,
  useWheelTop,
  windowWithHint,
  wrapWords,
} from "./model-picker";
import { useLayout } from "./layout-context";
import type { OrchestrationV2ThreadShell, VcsRef } from "@t3tools/contracts";
import type { Client } from "./runtime";
import { useClientAtom } from "./screen";
import type { createThreadActions } from "./thread-actions";

export interface WorkspaceChoice {
  branch: string | null;
  worktreePath: string | null;
  /** Ask the server for fresh worktrees of these repositories (multi-repository projects). */
  newWorktree?: { baseRef: string; repositories: { path: string }[] };
  /** The picker row that leads to choosing them. */
  chooseRepositories?: true;
}
const NEW_WORKTREE: WorkspaceChoice = { branch: null, worktreePath: null, chooseRepositories: true };
const choiceLabel = (row: WorkspaceChoice, root?: string) =>
  row.chooseRepositories
    ? "New worktree… (choose repositories)"
    : `${row.branch ?? "Project root"} · ${row.worktreePath ?? root}`;
/** Thread bindings are historical hints, not proof that a worktree still exists. */
export async function verifiedWorkspaceChoices(
  root: string,
  refs: readonly VcsRef[],
  known: readonly WorkspaceChoice[],
  status: (cwd: string) => Promise<{ isRepo: boolean; refName: string | null }>,
): Promise<WorkspaceChoice[]> {
  const live = workspaceChoices(root, refs);
  const paths = new Set(live.map((row) => row.worktreePath ?? root));
  const candidates = known.filter((row) => {
    if (!row.worktreePath || paths.has(row.worktreePath)) return false;
    paths.add(row.worktreePath);
    return true;
  });
  const checked = await Promise.all(
    candidates.map(async (row) => {
      try {
        const value = await status(row.worktreePath!);
        return value.isRepo
          ? { branch: value.refName, worktreePath: row.worktreePath }
          : undefined;
      } catch {
        return undefined;
      }
    }),
  );
  return workspaceChoices(
    root,
    refs,
    checked.filter((row): row is WorkspaceChoice => row !== undefined),
  );
}
export function workspaceChoices(
  root: string,
  refs: readonly VcsRef[],
  known: readonly WorkspaceChoice[] = [],
): WorkspaceChoice[] {
  const current =
    refs.find((ref) => ref.worktreePath === root) ??
    refs.find((ref) => ref.current && !ref.worktreePath);
  const choices = new Map<string, WorkspaceChoice>();
  choices.set(root, { branch: current?.name ?? null, worktreePath: null });
  for (const row of [
    ...refs.map((ref) => ({
      branch: ref.name,
      worktreePath: ref.worktreePath ?? null,
    })),
    ...known,
  ]) {
    if (
      row.worktreePath &&
      row.worktreePath !== root &&
      !choices.has(row.worktreePath)
    )
      choices.set(row.worktreePath, row);
  }
  return [...choices.values()];
}
/** The current project first, so Enter alone starts where you already are. */
export function projectChoices<P extends { id: string }>(
  projects: readonly P[],
  currentId: string | undefined,
): P[] {
  return [...projects].sort(
    (a, b) => Number(b.id === currentId) - Number(a.id === currentId),
  );
}
/**
 * Phone sizes: a full-screen list. Title, status and rows are wrapped whole and counted, so at
 * least three rows and the button line always show; the hint drops first when space is short.
 */
function CompactList({
  width,
  height,
  title,
  sub,
  subColor,
  texts,
  cursor,
  empty,
  hint,
  buttons,
  onRow,
}: {
  width: number;
  height: number;
  title: string;
  sub: string;
  subColor: ColorInput;
  texts: readonly string[];
  cursor: number;
  empty?: string;
  hint?: string;
  buttons: { label: string; onClick: () => void }[];
  onRow: (index: number) => void;
}) {
  const { top: wheelTop, onWheel } = useWheelTop(cursor, texts.length);
  const inner = width - 2;
  const titleLines = wrapWords(title, inner);
  const subLines = sub ? wrapWords(sub, inner) : [];
  const emptyLines = empty && !texts.length ? wrapWords(empty, inner) : [];
  const hintLines = hint ? wrapWords(hint, inner) : [];
  const fixed = titleLines.length + subLines.length + emptyLines.length + 1;
  const { win, hint: showHint } = windowWithHint(
    texts,
    cursor,
    inner - 2,
    Math.max(1, height - 2 - fixed),
    hintLines.length,
    wheelTop,
  );
  return (
    <box
      position="absolute"
      left={0}
      top={0}
      width="100%"
      height="100%"
      backgroundColor={theme.canvas}
      border
      borderColor={theme.accent}
      flexDirection="column"
      onMouseScroll={onWheel(win.start, win.last)}
    >
      <text fg={theme.accent} height={titleLines.length} wrapMode="none">
        {titleLines.join("\n")}
      </text>
      {subLines.length > 0 && (
        <text fg={subColor} height={subLines.length} wrapMode="none">
          {subLines.join("\n")}
        </text>
      )}
      <box flexGrow={1} flexDirection="column">
        {win.rows.map((lines, offset) => (
          <text
            key={win.start + offset}
            height={lines.length}
            wrapMode="none"
            fg={win.start + offset === cursor ? theme.strong : theme.text}
            bg={win.start + offset === cursor ? theme.highlight : undefined}
            onMouseUp={(event) => {
              if (event.button === 0) onRow(win.start + offset);
            }}
          >
            {rowText(lines, win.start + offset === cursor)}
          </text>
        ))}
        {emptyLines.length > 0 && (
          <text fg={theme.plain} height={emptyLines.length} wrapMode="none">
            {emptyLines.join("\n")}
          </text>
        )}
      </box>
      {showHint && (
        <text fg={theme.muted} height={hintLines.length} wrapMode="none">
          {hintLines.join("\n")}
        </text>
      )}
      <box flexDirection="row">
        {buttons.map((b, i) => (
          <text
            key={b.label}
            fg={theme.plain}
            onMouseUp={(event) => {
              if (event.button === 0) b.onClick();
            }}
          >
            {i ? " " : ""}
            {b.label}
          </text>
        ))}
      </box>
    </box>
  );
}
/**
 * Ctrl+n: j/k or arrows pick the project, l or Enter continues. A project with other worktrees
 * then asks which one; a project with only its root creates the thread straight away. There is no
 * name prompt: the first message names the thread.
 */
export function NewThreadPicker({
  client,
  target,
  actions,
  close,
  created,
}: {
  client: Client;
  target?: OrchestrationV2ThreadShell;
  actions: ReturnType<typeof createThreadActions>;
  close: () => void;
  created?: () => void;
}) {
  const { width, height } = useTerminalDimensions();
  const compact = useLayout().compact;
  const snapshot = useClientAtom(client, client.snapshot);
  const projects = projectChoices(snapshot?.projects ?? [], target?.projectId);
  const [cursor, setCursor] = useState(0);
  const [picked, setPicked] = useState<(typeof projects)[number]>();
  const next = (index: number) => {
    if (projects[index]) setPicked(projects[index]);
  };
  useKeyboard((key) => {
    if (picked || key.defaultPrevented) return;
    if (key.name === "escape") {
      key.preventDefault();
      close();
    }
    if (key.name === "return" || key.name === "l") {
      key.preventDefault();
      next(cursor);
    }
    const step =
      key.name === "up" || key.name === "k"
        ? -1
        : key.name === "down" || key.name === "j"
          ? 1
          : 0;
    if (step) {
      key.preventDefault();
      setCursor((n) => Math.max(0, Math.min(projects.length - 1, n + step)));
    }
  });
  if (picked)
    return (
      <WorkspacePicker
        client={client}
        target={target}
        actions={actions}
        close={() => setPicked(undefined)}
        created={created ?? close}
        projectId={picked.id}
        chooseSoleRow
      />
    );
  if (compact)
    return (
      <CompactList
        width={width}
        height={height}
        title="New thread"
        sub="Project"
        subColor={theme.muted}
        texts={projects.map(
          (project) => `${project.title} · ${project.workspaceRoot}`,
        )}
        cursor={cursor}
        empty="No projects on this server yet. Add one in the T3 web app or with `t3 project add <folder>`; it shows up here."
        hint="j/k project · l/Enter next · Esc close"
        buttons={[
          { label: "[l next]", onClick: () => next(cursor) },
          { label: "[Esc close]", onClick: close },
        ]}
        onRow={next}
      />
    );
  return (
    <box
      position="absolute"
      left={0}
      top={0}
      width="100%"
      height="100%"
      backgroundColor={theme.canvas}
      border
      borderColor={theme.accent}
      flexDirection="column"
    >
      <text fg={theme.accent}>New thread</text>
      <text fg={theme.muted}>Project</text>
      <scrollbox flexGrow={1} scrollY scrollX={false}>
        {projects.map((project, index) => (
          <text
            key={project.id}
            fg={index === cursor ? theme.strong : theme.text}
            bg={index === cursor ? theme.highlight : undefined}
            onMouseUp={(event) => {
              if (event.button === 0) next(index);
            }}
          >
            {`${index === cursor ? "› " : "  "}${project.title} · ${project.workspaceRoot}`}
          </text>
        ))}
        {!projects.length && (
          <text fg={theme.plain}>
            {
              "No projects on this server yet. Add one in the T3 web app or with `t3 project add <folder>`; it shows up here."
            }
          </text>
        )}
      </scrollbox>
      <text fg={theme.muted}>j/k project · l/Enter next · Esc close</text>
      <box flexDirection="row">
        <text
          fg={theme.plain}
          onMouseUp={(event) => {
            if (event.button === 0) next(cursor);
          }}
        >
          [l next]
        </text>
        <text
          fg={theme.plain}
          onMouseUp={(event) => {
            if (event.button === 0) close();
          }}
        >
          {" "}
          [Esc close]
        </text>
      </box>
    </box>
  );
}
/** Which repositories get their own worktree. All start ticked unless there are more than 8. */
function RepositoryChecklist({
  client,
  projectId,
  status,
  create,
  back,
}: {
  client: Client;
  projectId: ProjectId;
  status: string;
  create: (repositories: { path: string }[]) => void;
  back: () => void;
}) {
  const { width, height } = useTerminalDimensions();
  const [folders, setFolders] = useState<readonly WorkspaceFolder[]>();
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [cursor, setCursor] = useState(0);
  const [error, setError] = useState("");
  useEffect(() => {
    let stale = false;
    client.repositories.folders({ projectId }).then(
      (result) => {
        if (stale) return;
        const usable = result.folders.filter((f) => f.state === "git" && f.hasCommits !== false);
        setFolders(usable);
        if (usable.length <= TASK_FOLDER_DEFAULT_REPOSITORIES_MAX)
          setTicked(new Set(usable.map((f) => f.path)));
      },
      () => !stale && setError("Could not list repositories. Esc back, then retry."),
    );
    return () => {
      stale = true;
    };
  }, [client, projectId]);
  const pick = (index: number) => {
    setCursor(index);
    if (!folders) return;
    if (index === 0) {
      create(folders.filter((f) => ticked.has(f.path)).map((f) => ({ path: f.path })));
      return;
    }
    const path = folders[index - 1]!.path;
    setTicked((old) => {
      const next = new Set(old);
      if (!next.delete(path)) next.add(path);
      return next;
    });
  };
  useKeyboard((key) => {
    if (key.defaultPrevented) return;
    key.preventDefault();
    if (key.name === "escape" || key.name === "h") back();
    if (key.name === "up" || key.name === "k") setCursor((n) => Math.max(0, n - 1));
    if (key.name === "down" || key.name === "j")
      setCursor((n) => Math.min(folders?.length ?? 0, n + 1));
    if (key.name === "return" || key.name === "l" || key.name === "space") pick(cursor);
  });
  return (
    <CompactList
      width={width}
      height={height}
      title="New worktree · repositories"
      sub={error || status || (folders ? "Space/Enter ticks · Enter on Create starts the thread" : "Loading repositories…")}
      subColor={theme.plain}
      texts={
        folders
          ? [
              `Create thread (${ticked.size} of ${folders.length} repositories)`,
              ...folders.map((f) => `[${ticked.has(f.path) ? "x" : " "}] ${f.name} · ${f.path}`),
            ]
          : []
      }
      cursor={cursor}
      buttons={[{ label: "[Esc back]", onClick: back }]}
      onRow={pick}
    />
  );
}
export function WorkspacePicker({
  client,
  target,
  actions,
  close,
  created,
  projectId,
  chooseSoleRow = false,
}: {
  client: Client;
  target?: OrchestrationV2ThreadShell;
  actions: ReturnType<typeof createThreadActions>;
  close: () => void;
  /** Runs once the thread exists. Defaults to `close`. */
  created?: () => void;
  projectId?: OrchestrationV2ThreadShell["projectId"];
  /** Create without asking when the project has only its root to offer. */
  chooseSoleRow?: boolean;
}) {
  const { width, height } = useTerminalDimensions();
  const compact = useLayout().compact;
  const wanted = projectId ?? target?.projectId;
  const project =
    client.registry
      .get(client.snapshot)
      ?.projects.find((p) => p.id === wanted) ??
    client.registry.get(client.snapshot)?.projects[0];
  const root = project?.workspaceRoot;
  const [rows, setRows] = useState<WorkspaceChoice[]>([]);
  const [cursor, setCursor] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const multi = isMultiRepo(project);
  const [choosing, setChoosing] = useState(false);
  useEffect(() => {
    let stale = false;
    setLoading(true);
    setError("");
    if (!root) {
      setError("No project available.");
      setLoading(false);
      return;
    }
    void client
      .workspaceRefs(root)
      .then(async (refs) => {
        const choices = await verifiedWorkspaceChoices(
          root,
          refs,
          client.registry
            .get(client.snapshot)
            ?.threads.filter((t) => t.projectId === project?.id) ?? [],
          (cwd) => client.git("status", { cwd, localOnly: true }),
        );
        if (!stale) {
          setRows(multi ? [choices[0]!, NEW_WORKTREE, ...choices.slice(1)] : choices);
          setCursor(0);
          if (chooseSoleRow && !multi && choices.length === 1) void create(choices[0]!);
        }
      })
      .catch(() => {
        // Folders outside git have no refs at all, and they can still hold a thread.
        if (!stale) {
          const projectRoot = { branch: null, worktreePath: null };
          setRows(multi ? [projectRoot, NEW_WORKTREE] : [projectRoot]);
          setError(
            "Workspace list unavailable. r Retry, Enter uses the project root.",
          );
          if (chooseSoleRow && !multi) void create(projectRoot);
        }
      })
      .finally(() => {
        if (!stale) setLoading(false);
      });
    return () => {
      stale = true;
    };
  }, [client, root, attempt]);
  function choose(index: number) {
    if (loading || !rows[index]) return;
    if (rows[index].chooseRepositories) setChoosing(true);
    else void create(rows[index]);
  }
  async function create(choice: WorkspaceChoice) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await actions.run("new", target, undefined, false, choice, projectId);
      (created ?? close)();
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : "";
      setError(
        `Thread creation failed${reason ? `: ${reason}` : ". Retry when connected."}`,
      );
    } finally {
      setBusy(false);
    }
  }
  useKeyboard((key) => {
    if (choosing || key.defaultPrevented) return;
    key.preventDefault();
    if ((key.name === "escape" || key.name === "h") && !busy) close();
    if (key.name === "r" && !busy) setAttempt((n) => n + 1);
    if (key.name === "up" || key.name === "k")
      setCursor((n) => Math.max(0, n - 1));
    if (key.name === "down" || key.name === "j")
      setCursor((n) => Math.min(rows.length - 1, n + 1));
    if (key.name === "return" || key.name === "l") choose(cursor);
  });
  if (choosing && project)
    return (
      <RepositoryChecklist
        client={client}
        projectId={project.id}
        status={busy ? "Creating…" : error}
        back={() => !busy && setChoosing(false)}
        create={(repositories) =>
          void create({
            branch: null,
            worktreePath: null,
            newWorktree: { baseRef: rows[0]?.branch ?? "HEAD", repositories },
          })
        }
      />
    );
  if (compact)
    return (
      <CompactList
        width={width}
        height={height}
        title="New thread · choose workspace"
        sub={
          loading
            ? "Loading workspaces…"
            : busy
              ? "Creating…"
              : error || "j/k · l/Enter choose · h/Esc back · r Retry"
        }
        subColor={theme.plain}
        texts={
          loading
            ? []
            : rows.map((row) => choiceLabel(row, root))
        }
        cursor={cursor}
        buttons={[
          {
            label: "[r Retry]",
            onClick: () => !busy && setAttempt((n) => n + 1),
          },
          { label: "[Esc close]", onClick: () => !busy && close() },
        ]}
        onRow={choose}
      />
    );
  return (
    <box
      position="absolute"
      left={0}
      top={0}
      width="100%"
      height="100%"
      backgroundColor={theme.canvas}
      border
      borderColor={theme.accent}
      flexDirection="column"
    >
      <text fg={theme.accent}>New thread · choose workspace</text>
      <text fg={theme.plain}>
        {loading
          ? "Loading workspaces…"
          : busy
            ? "Creating…"
            : error || "j/k · l/Enter choose · h/Esc back · r Retry"}
      </text>
      <scrollbox flexGrow={1} scrollY scrollX={false}>
        {!loading &&
          rows.map((row, index) => (
            <text
              key={row.chooseRepositories ? "new" : (row.worktreePath ?? "root")}
              fg={index === cursor ? theme.accent : theme.text}
              onMouseUp={(event) => {
                if (event.button === 0) choose(index);
              }}
            >
              {`${index === cursor ? "› " : "  "}${choiceLabel(row, root)}`}
            </text>
          ))}
      </scrollbox>
      <box flexDirection="row">
        <text
          fg={theme.plain}
          onMouseUp={() => {
            if (!busy) setAttempt((n) => n + 1);
          }}
        >
          [r Retry]
        </text>
        <text
          fg={theme.plain}
          onMouseUp={() => {
            if (!busy) close();
          }}
        >
          {" "}
          [Esc close]
        </text>
      </box>
    </box>
  );
}
