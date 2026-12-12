import { toChineseBigrams } from '../../shared/calendar.js';

export interface MemoryGraphRow {
  turnId: string;
  turnIndex: number;
  presentEntities: string[];
  mentionedEntities: string[];
  locations: string[];
  arcTag: string;
  commitments: string[];
  summary: string;
}

export interface StatisticalPmiGraph {
  nodeToNeighbors: Map<string, Map<string, number>>;
  nodeIdf: Map<string, number>;
  nodeToTurns: Map<string, Map<string, number>>;
  turnToNodes: Map<string, Map<string, number>>;
  turnDegree: Map<string, number>;
}

export function buildStatisticalPmiGraph(
  rows: MemoryGraphRow[],
  options?: { protagonistName?: string; excludeEntityNames?: Iterable<string> },
): StatisticalPmiGraph | null {
  const total = rows.length;
  if (total < 6) return null;
  const excluded = new Set<string>();
  for (const name of [options?.protagonistName || '', ...(options?.excludeEntityNames || [])]) {
    if (name.trim()) excluded.add(name.trim().toLowerCase());
  }
  const roleByTurn = new Map<string, Map<string, number>>();
  const documentFrequency = new Map<string, number>();
  for (const row of rows) {
    const roles = new Map<string, number>();
    const add = (node: string, weight: number) => {
      roles.set(node, Math.max(roles.get(node) || 0, weight));
    };
    for (const name of row.presentEntities) {
      if (name.trim() && !excluded.has(name.trim().toLowerCase())) add(`ent:${name}`, 1);
    }
    for (const name of row.mentionedEntities) {
      if (name.trim() && !excluded.has(name.trim().toLowerCase())) add(`ent:${name}`, 0.6);
    }
    for (const location of row.locations) {
      if (location.trim()) add(`loc:${location}`, 0.5);
    }
    if (row.arcTag.trim()) add(`arc:${row.arcTag.trim()}`, 1.2);
    for (const node of roles.keys()) {
      documentFrequency.set(node, (documentFrequency.get(node) || 0) + 1);
    }
    roleByTurn.set(row.turnId, roles);
  }

  const maxFrequency = Math.max(2, Math.floor(0.65 * total));
  const retained = new Map<string, Map<string, number>>();
  const nodeToTurns = new Map<string, Map<string, number>>();
  const turnDegree = new Map<string, number>();
  for (const [turnId, roles] of roleByTurn) {
    const kept = new Map<string, number>();
    for (const [node, weight] of roles) {
      const frequency = documentFrequency.get(node) || 0;
      if (frequency < 2 || frequency > maxFrequency) continue;
      kept.set(node, weight);
      const turns = nodeToTurns.get(node) || new Map<string, number>();
      turns.set(turnId, weight);
      nodeToTurns.set(node, turns);
    }
    if (kept.size > 0) retained.set(turnId, kept);
    turnDegree.set(turnId, Math.max(1, [...kept.values()].reduce((sum, weight) => sum + weight, 0)));
  }

  const pairCounts = new Map<string, { a: string; b: string; count: number }>();
  for (const roles of retained.values()) {
    const nodes = [...roles.keys()].sort();
    for (let i = 0; i < nodes.length; i += 1) {
      for (let j = i + 1; j < nodes.length; j += 1) {
        const key = `${nodes[i]}\u0000${nodes[j]}`;
        const pair = pairCounts.get(key) || { a: nodes[i], b: nodes[j], count: 0 };
        pair.count += 1;
        pairCounts.set(key, pair);
      }
    }
  }
  const edges = new Map<string, Map<string, number>>();
  for (const { a, b, count } of pairCounts.values()) {
    if (count < 2) continue;
    const pmi = Math.log((count * total) / ((documentFrequency.get(a) || 0) * (documentFrequency.get(b) || 0)));
    if (pmi <= 0) continue;
    const confidence = Math.min(1, Math.log2(1 + count) / 3);
    const weight = (pmi / (pmi + 1.5)) * (0.55 + 0.45 * confidence);
    for (const [from, to] of [[a, b], [b, a]]) {
      const neighbors = edges.get(from) || new Map<string, number>();
      neighbors.set(to, weight);
      edges.set(from, neighbors);
    }
  }
  const nodeToNeighbors = new Map<string, Map<string, number>>();
  for (const [node, neighbors] of edges) {
    const top = [...neighbors.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
    const sum = top.reduce((value, [, weight]) => value + weight, 0);
    nodeToNeighbors.set(node, new Map(top.map(([neighbor, weight]) => [neighbor, weight / sum])));
  }
  const nodeIdf = new Map<string, number>();
  for (const [node, frequency] of documentFrequency) {
    if (nodeToTurns.has(node)) {
      nodeIdf.set(node, Math.log(1 + (total - frequency + 0.5) / (frequency + 0.5)));
    }
  }
  return { nodeToNeighbors, nodeIdf, nodeToTurns, turnToNodes: retained, turnDegree };
}

export function runTwoStepHeteroPpr(params: {
  graph: StatisticalPmiGraph;
  seedTurns: Array<{ turnId: string; score: number }>;
  focusEntities?: string[];
  damping?: number;
  topK?: number;
}): Array<{ turnId: string; score: number; rank: number }> {
  const seeds = params.seedTurns.filter((seed) => seed.score > 0)
    .sort((a, b) => b.score - a.score).slice(0, 6);
  if (seeds.length === 0) return [];
  const focusNodes = [...new Set((params.focusEntities || [])
    .map((name) => {
      const exact = `ent:${name}`;
      if (params.graph.nodeToTurns.has(exact)) return exact;
      const lower = exact.toLowerCase();
      return [...params.graph.nodeToTurns.keys()].find((node) => node.toLowerCase() === lower);
    })
    .filter((node): node is string => node !== undefined))];
  const seedMass = focusNodes.length > 0 ? 0.7 : 1;
  const seedTotal = seeds.reduce((sum, seed) => sum + seed.score, 0);
  const initialNodes = new Map<string, number>();
  for (const node of focusNodes) {
    initialNodes.set(node, (initialNodes.get(node) || 0) + 0.3 / focusNodes.length);
  }
  for (const seed of seeds) {
    const nodes = params.graph.turnToNodes.get(seed.turnId);
    if (!nodes) continue;
    const weighted = [...nodes.entries()].map(([node, role]) => [node, role * (params.graph.nodeIdf.get(node) || 0)] as const);
    const total = weighted.reduce((sum, [, weight]) => sum + weight, 0);
    if (total <= 0) continue;
    for (const [node, weight] of weighted) {
      initialNodes.set(node, (initialNodes.get(node) || 0) + seedMass * (seed.score / seedTotal) * (weight / total));
    }
  }
  const damping = params.damping ?? 0.65;
  const diffused = new Map<string, number>();
  for (const [node, value] of initialNodes) diffused.set(node, (1 - damping) * value);
  for (const [node, value] of initialNodes) {
    for (const [neighbor, weight] of params.graph.nodeToNeighbors.get(node) || []) {
      diffused.set(neighbor, (diffused.get(neighbor) || 0) + damping * value * weight);
    }
  }
  const turnScores = new Map<string, number>();
  for (const [node, value] of diffused) {
    for (const [turnId, role] of params.graph.nodeToTurns.get(node) || []) {
      turnScores.set(turnId, (turnScores.get(turnId) || 0) + value * role);
    }
  }
  const excludedSeeds = new Set(seeds.map((seed) => seed.turnId));
  return [...turnScores.entries()]
    .filter(([turnId, score]) => !excludedSeeds.has(turnId) && score > 0)
    .map(([turnId, score]) => ({
      turnId,
      score: score / Math.sqrt(Math.max(1, params.graph.turnDegree.get(turnId) || 1)),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, params.topK ?? 24)
    .map((item, index) => ({ ...item, rank: index + 1 }));
}

export class RecallGraphCache {
  private readonly entries = new Map<string, StatisticalPmiGraph>();
  public constructor(private readonly capacity = 4) {}

  public get(key: string): StatisticalPmiGraph | undefined {
    const value = this.entries.get(key);
    if (!value) return undefined;
    this.entries.delete(key);
    this.entries.set(key, value);
    return value;
  }

  public set(key: string, graph: StatisticalPmiGraph): void {
    this.entries.delete(key);
    this.entries.set(key, graph);
    while (this.entries.size > this.capacity) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) this.entries.delete(oldest);
    }
  }

  public clear(): void {
    this.entries.clear();
  }

  public get size(): number {
    return this.entries.size;
  }
}

function summaryBigrams(summary: string): Set<string> {
  return new Set(toChineseBigrams(summary).split(/\s+/).filter((token) => token.length >= 2));
}

function sameEntities(a: string[], b: string[]): boolean {
  const left = [...new Set(a.map((name) => name.trim().toLowerCase()).filter(Boolean))].sort();
  const right = [...new Set(b.map((name) => name.trim().toLowerCase()).filter(Boolean))].sort();
  return left.length === right.length && left.every((name, index) => name === right[index]);
}

export function applySafeTailDiversity<T>(
  items: T[],
  getMeta: (item: T) => {
    summary: string;
    presentEntities: string[];
    arcTag?: string;
    commitments?: string[];
    singleFloor?: boolean;
    score?: number;
  },
  options: { mode: 'rerank_soft' | 'fallback_filter'; jaccardThreshold?: number; penaltyFactor?: number },
): Array<{ item: T; adjustedScore?: number; demoted: boolean }> {
  const threshold = options.jaccardThreshold ?? 0.78;
  const penalty = options.penaltyFactor ?? 0.85;
  const result: Array<{ item: T; adjustedScore?: number; demoted: boolean }> = [];
  const primaryIndices: number[] = [];
  const bigrams = items.map((item) => summaryBigrams(getMeta(item).summary));
  items.forEach((item, index) => {
    const meta = getMeta(item);
    const exempt = Boolean(meta.arcTag?.trim()) || (meta.commitments?.length || 0) > 0 || meta.singleFloor === true;
    const duplicate = !exempt && primaryIndices.some((otherIndex) => {
      const other = bigrams[otherIndex];
      const union = new Set([...bigrams[index], ...other]);
      const intersection = [...bigrams[index]].filter((token) => other.has(token)).length;
      return sameEntities(meta.presentEntities, getMeta(items[otherIndex]).presentEntities) &&
        union.size > 0 && intersection / union.size >= threshold;
    });
    const demoted = duplicate && (options.mode === 'fallback_filter' || index >= 12);
    if (!demoted) primaryIndices.push(index);
    result.push({
      item,
      demoted,
      adjustedScore: demoted && meta.score !== undefined ? meta.score * penalty : meta.score,
    });
  });
  if (options.mode === 'fallback_filter') {
    return [...result.filter((entry) => !entry.demoted), ...result.filter((entry) => entry.demoted)];
  }
  return result;
}
