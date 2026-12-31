// Pure prerequisite graph DAG validation — Module AC-M5 LearnMap

export interface GraphEdge {
  from: string;
  to: string;
}

export interface CycleCheckResult {
  hasCycle: boolean;
  cyclePath: string[];
}

/**
 * Checks a directed prerequisite graph for cycles and returns the exact cycle path if found.
 */
export function detectPrerequisiteCycle(nodes: string[], edges: GraphEdge[]): CycleCheckResult {
  const adj = new Map<string, string[]>();
  for (const n of nodes) adj.set(n, []);
  for (const e of edges) {
    if (!adj.has(e.from)) adj.set(e.from, []);
    adj.get(e.from)!.push(e.to);
  }

  const state = new Map<string, 'unvisited' | 'visiting' | 'visited'>();
  const stack: string[] = [];

  const dfs = (u: string): string[] | null => {
    state.set(u, 'visiting');
    stack.push(u);

    for (const v of adj.get(u) ?? []) {
      const vState = state.get(v) ?? 'unvisited';
      if (vState === 'visiting') {
        const startIdx = stack.indexOf(v);
        return [...stack.slice(startIdx), v];
      }
      if (vState === 'unvisited') {
        const found = dfs(v);
        if (found) return found;
      }
    }

    stack.pop();
    state.set(u, 'visited');
    return null;
  };

  for (const node of adj.keys()) {
    if ((state.get(node) ?? 'unvisited') === 'unvisited') {
      const found = dfs(node);
      if (found) {
        return { hasCycle: true, cyclePath: found };
      }
    }
  }

  return { hasCycle: false, cyclePath: [] };
}

export const ELECTRICITY_COMPETENCY_EDGES: GraphEdge[] = [
  { from: 'PHY10-ELE-01', to: 'PHY10-ELE-02' },
  { from: 'PHY10-ELE-01', to: 'PHY10-ELE-03' },
  { from: 'PHY10-ELE-02', to: 'PHY10-ELE-04' },
  { from: 'PHY10-ELE-04', to: 'PHY10-ELE-06' },
  { from: 'PHY10-ELE-05', to: 'PHY10-ELE-06' }
];
