/**
 * Dependency graph utilities. Takes a task list with `dependencies`
 * fields and produces parallel-executable batches via topological sort.
 */

import type { Task } from "./state-manager.ts";
import { isTaskComplete } from "./state-manager.ts";

export interface TaskNode {
  task: Task;
  /** Task IDs that must complete before this one. */
  dependsOn: string[];
}

export interface DAG {
  nodes: TaskNode[];
  /** [from, to] meaning "from depends on to". */
  edges: Array<[string, string]>;
}

/** Build a DAG from a task list. Throws if a dependency references an unknown task. */
export function buildDAG(tasks: Task[]): DAG {
  const ids = new Set(tasks.map((t) => t.id));
  const edges: Array<[string, string]> = [];

  for (const task of tasks) {
    for (const dep of task.dependencies) {
      if (!ids.has(dep)) {
        throw new Error(
          `Task "${task.id}" depends on unknown task "${dep}"`,
        );
      }
      edges.push([task.id, dep]);
    }
  }

  // Cycle detection via DFS.
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (id: string): void => {
    if (visited.has(id)) return;
    if (visiting.has(id)) {
      throw new Error(`Dependency cycle detected at task "${id}"`);
    }
    visiting.add(id);
    for (const [from, to] of edges) {
      if (from === id) visit(to);
    }
    visiting.delete(id);
    visited.add(id);
  };
  for (const t of tasks) visit(t.id);

  return { nodes: tasks.map((t) => ({ task: t, dependsOn: t.dependencies })), edges };
}

/**
 * Topological sort into batches. Each batch is a list of task IDs that
 * can run in parallel (all their dependencies are satisfied by earlier batches).
 */
export function topoSort(tasks: Task[]): string[][] {
  const dag = buildDAG(tasks);
  const remaining = new Map(dag.nodes.map((n) => [n.task.id, [...n.dependsOn]]));
  const batches: string[][] = [];
  const done = new Set<string>();

  while (remaining.size > 0) {
    const ready = [...remaining.entries()]
      .filter(([, deps]) => deps.every((d) => done.has(d)))
      .map(([id]) => id);
    if (ready.length === 0) {
      throw new Error("DAG has a cycle or unresolvable dependency");
    }
    batches.push(ready);
    for (const id of ready) {
      done.add(id);
      remaining.delete(id);
    }
  }
  return batches;
}

/**
 * Tasks whose dependencies are all satisfied given the completed set.
 * Used by the orchestrator for incremental dispatch.
 */
export function nextBatch(tasks: Task[], completed: Set<string>): Task[] {
  return tasks.filter(
    (t) =>
      !completed.has(t.id) &&
      !isTaskComplete(t.status) &&
      t.dependencies.every((d) => completed.has(d)),
  );
}

export function isComplete(tasks: Task[]): boolean {
  return tasks.every((t) => isTaskComplete(t.status));
}
