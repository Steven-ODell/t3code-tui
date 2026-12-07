import type { ProjectId } from "@t3tools/contracts";
import type { Client } from "./runtime";

/** A project spanning several repositories. Servers before T3 0.1.14 never list tracked folders. */
export const isMultiRepo = (project?: { trackedFolders?: readonly unknown[] | undefined }) =>
  !!project?.trackedFolders?.length;

export type Repository = {
  name: string;
  /** The project's tracked path: the repository's identity on the server. */
  path: string;
  /** Where this thread reaches it: its own worktree when it has one, else the original. */
  cwd: string;
  state: "git" | "plain" | "missing";
  hasCommits: boolean;
  ownWorktree: boolean;
  /** The thread has its own folder of worktrees and this repository is not in it yet. */
  addable: boolean;
};

export async function readRepositories(
  client: Client,
  projectId: ProjectId,
  worktreePath: string | null,
): Promise<Repository[]> {
  const [{ folders }, task] = await Promise.all([
    client.repositories.folders({ projectId }),
    worktreePath ? client.repositories.taskFolder({ worktreePath }) : undefined,
  ]);
  return folders.map((folder) => {
    const own = task?.taskFolder?.repositories.find((r) => r.repositoryPath === folder.path);
    const hasCommits = folder.hasCommits !== false;
    return {
      name: folder.name,
      path: folder.path,
      cwd: own?.worktreePath ?? folder.path,
      state: folder.state,
      hasCommits,
      ownWorktree: !!own,
      addable: !!task?.taskFolder && !own && folder.state === "git" && hasCommits,
    };
  });
}
