import type { AgentNode } from './agentCanvasStore'

type NodeIndex = {
  nodes: AgentNode[]
  selectedId: string | null
  incarnations: Record<string, string>
}

export function withoutNodes(state: NodeIndex, nodeIds: ReadonlySet<string>): NodeIndex {
  return {
    nodes: state.nodes.filter((node) => !nodeIds.has(node.id)),
    selectedId: state.selectedId && nodeIds.has(state.selectedId) ? null : state.selectedId,
    incarnations: Object.fromEntries(
      Object.entries(state.incarnations).filter(([, nodeId]) => !nodeIds.has(nodeId)),
    ),
  }
}
