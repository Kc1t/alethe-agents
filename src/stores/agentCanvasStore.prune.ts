import type { AgentNode } from './agentCanvasStore'

/** Finished subagents and background shells kept on the canvas; older ones are dropped. */
export const MAX_FINISHED_CANVAS_NODES = 200

/** Teammates are long-lived aggregates that later incarnations reuse, so they are never pruned. */
function isPrunable(node: AgentNode): boolean {
  return node.status === 'done' && node.kind !== 'teammate'
}

/**
 * Keeps at most {@link MAX_FINISHED_CANVAS_NODES} finished nodes, dropping the ones that ended
 * first. Running and idle nodes, teammates and the selected node always stay. Returns `nodes`
 * itself when nothing is dropped.
 */
export function pruneFinishedNodes(
  nodes: AgentNode[],
  keepId: string | null,
  max: number = MAX_FINISHED_CANVAS_NODES,
): AgentNode[] {
  let finished = 0
  for (const node of nodes) if (isPrunable(node)) finished++
  if (finished <= max) return nodes
  const dropped = new Set(
    nodes
      .filter((node) => isPrunable(node) && node.id !== keepId)
      .sort((a, b) => (a.endedAt ?? 0) - (b.endedAt ?? 0))
      .slice(0, finished - max)
      .map((node) => node.id),
  )
  return nodes.filter((node) => !dropped.has(node.id))
}

type CanvasNodesStore = {
  getState: () => { nodes: AgentNode[]; selectedId: string | null }
  setState: (partial: { nodes: AgentNode[] }) => void
  subscribe: (
    listener: (
      state: { nodes: AgentNode[]; selectedId: string | null },
      prev: { nodes: AgentNode[] },
    ) => void,
  ) => () => void
}

/**
 * Prunes the canvas whenever its nodes change. Pruning writes back only when the cap is exceeded,
 * so the extra update is rare: once per node that finishes past the cap.
 */
export function installCanvasNodePruning(store: CanvasNodesStore): () => void {
  return store.subscribe((state, prev) => {
    if (state.nodes === prev.nodes) return
    const nodes = pruneFinishedNodes(state.nodes, state.selectedId)
    if (nodes !== state.nodes) store.setState({ nodes })
  })
}
