import {
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type Force,
  type Simulation,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from 'd3-force';
import type { WordEntry } from '../types/kelimat';

export type HubKind = 'kelime' | 'tabir' | 'kalip' | 'mesel' | 'dua';
export type LinkKind = 'skeleton' | 'root' | 'synonym' | 'antonym' | 'prep';

export interface CardMetrics {
  lines: string[];
  fontSize: number;
  lineHeight: number;
  boxW: number;
  boxH: number;
  opticalOffsetY: number;
}

export interface LayoutNode extends SimulationNodeDatum {
  id: string;
  kind: 'hub' | 'entry';
  hubKind: HubKind;
  label: string;
  sublabel?: string;
  entry?: WordEntry;
  x: number;
  y: number;
  vx: number;
  vy: number;
  fx?: number | null;
  fy?: number | null;
  anchorX: number;
  anchorY: number;
  hubCenterX: number;
  hubCenterY: number;
  boxW: number;
  boxH: number;
  lines: string[];
  fontSize: number;
  lineHeight: number;
  opticalOffsetY: number;
  radius: number;
  degree: number;
  srsStatus?: WordEntry['srs']['status'];
}

export interface LayoutLink extends SimulationLinkDatum<LayoutNode> {
  source: string | LayoutNode;
  target: string | LayoutNode;
  sourceId: string;
  targetId: string;
  kind: LinkKind;
  meta?: string;
}

let measureCtxCache: CanvasRenderingContext2D | null | undefined;

function getMeasureCtx(): CanvasRenderingContext2D | null {
  if (measureCtxCache !== undefined) return measureCtxCache;
  if (typeof document === 'undefined') {
    measureCtxCache = null;
    return null;
  }
  const c = document.createElement('canvas');
  measureCtxCache = c.getContext('2d');
  return measureCtxCache;
}

function measureLineVisualWidth(ctx: CanvasRenderingContext2D, text: string): number {
  const m = ctx.measureText(text);
  const bboxW =
    typeof m.actualBoundingBoxLeft === 'number' && typeof m.actualBoundingBoxRight === 'number'
      ? Math.abs(m.actualBoundingBoxLeft) + Math.abs(m.actualBoundingBoxRight)
      : 0;
  return Math.max(m.width, bboxW);
}

/**
 * Wraps long Arabic expressions (mesel / kalip / tabir) into at most 2 balanced RTL lines
 * so wide proverbs never create huge horizontal bars that push neighboring cards far away.
 */
function wrapArabicForCard(
  ctx: CanvasRenderingContext2D | null,
  rawWord: string,
  maxLineWidth: number
): string[] {
  const clean = rawWord.replace(/\s+/g, ' ').trim();
  if (!clean) return ['—'];

  const measure = (s: string) => (ctx ? measureLineVisualWidth(ctx, s) : s.length * 8.5);
  if (measure(clean) <= maxLineWidth) return [clean];

  const words = clean.split(' ').filter(Boolean);
  if (words.length <= 1) {
    // Very long single token -> gentle truncation
    let cut = clean;
    while (cut.length > 6 && measure(`${cut}…`) > maxLineWidth) {
      cut = cut.slice(0, -1);
    }
    return [`${cut}…`];
  }

  // Find the most visually balanced 2-line split point
  let bestSplit = 1;
  let bestMaxW = Infinity;
  for (let i = 1; i < words.length; i++) {
    const l1 = words.slice(0, i).join(' ');
    const l2 = words.slice(i).join(' ');
    const wMax = Math.max(measure(l1), measure(l2));
    if (wMax < bestMaxW) {
      bestMaxW = wMax;
      bestSplit = i;
    }
  }

  let line1 = words.slice(0, bestSplit).join(' ');
  let line2 = words.slice(bestSplit).join(' ');

  // Cap line 2 gracefully if the proverb is extraordinarily long
  const capW = maxLineWidth + 16;
  if (measure(line1) > capW) {
    const w1 = line1.split(' ');
    while (w1.length > 1 && measure(w1.join(' ')) > capW) {
      w1.pop();
    }
    line1 = w1.join(' ');
  }
  if (measure(line2) > capW) {
    const w2 = line2.split(' ');
    while (w2.length > 1 && measure(`${w2.join(' ')}…`) > capW) {
      w2.pop();
    }
    let trimmed = w2.join(' ');
    while (trimmed.length > 6 && measure(`${trimmed}…`) > capW) {
      trimmed = trimmed.slice(0, -1);
    }
    line2 = `${trimmed}…`;
  }

  return [line1, line2];
}

/**
 * Measures exact world-space Swiss Word Card geometry for Arabic "Amiri" typography,
 * guaranteeing ample room for top harakat (َ ِ ُ ّ) and deep descenders (ي ج ح خ م ق).
 */
export function measureSwissWordCard(word: string, isFocus = false): CardMetrics {
  const ctx = getMeasureCtx();
  const fontSize = isFocus ? 18 : 15.5;
  const maxLineWidth = isFocus ? 176 : 148;
  const padX = isFocus ? 16 : 13;
  const padY = isFocus ? 10 : 8.5;
  const topBarExtra = 3; // 2.5px Swiss accent top bar clearance

  let lines: string[];
  let maxW = 0;
  let ascent = fontSize * 0.88;
  let descent = fontSize * 0.48;

  if (ctx) {
    ctx.save();
    ctx.direction = 'rtl';
    ctx.font = `${isFocus ? '700' : '600'} ${fontSize}px "Amiri", serif`;
    lines = wrapArabicForCard(ctx, word, maxLineWidth);
    for (const ln of lines) {
      const w = measureLineVisualWidth(ctx, ln);
      if (w > maxW) maxW = w;
      const m = ctx.measureText(ln);
      if (typeof m.actualBoundingBoxAscent === 'number' && m.actualBoundingBoxAscent > 0) {
        ascent = Math.max(ascent, m.actualBoundingBoxAscent);
      }
      if (typeof m.actualBoundingBoxDescent === 'number' && m.actualBoundingBoxDescent > 0) {
        descent = Math.max(descent, m.actualBoundingBoxDescent);
      }
    }
    ctx.restore();
  } else {
    lines = wrapArabicForCard(null, word, maxLineWidth);
    maxW = Math.max(...lines.map((l) => l.length * 8.5));
  }

  // Generous Arabic harakat + descender safety margin so glyphs NEVER clip card borders
  const safeAscent = Math.max(ascent + 2, fontSize * 0.92);
  const safeDescent = Math.max(descent + 2, fontSize * 0.52);
  const lineHeight = Math.ceil(safeAscent + safeDescent + 2);
  const boxW = Math.max(isFocus ? 76 : 62, Math.ceil(maxW + padX * 2));
  const boxH = Math.ceil(
    lines.length === 1
      ? Math.max(isFocus ? 44 : 38, safeAscent + safeDescent + padY * 2 + topBarExtra)
      : lineHeight * lines.length + padY * 2 + topBarExtra
  );

  // Optical vertical offset when using textBaseline = 'alphabetic' inside a centered box:
  // places the visual midpoint of [ascent, descent] dead-center inside the card body below the top bar!
  const opticalOffsetY = (safeAscent - safeDescent) / 2 + topBarExtra * 0.35;

  return {
    lines,
    fontSize,
    lineHeight,
    boxW,
    boxH,
    opticalOffsetY,
  };
}

export function measureHubPlaque(label: string): { boxW: number; boxH: number } {
  const ctx = getMeasureCtx();
  let labelW = label.length * 9;
  if (ctx) {
    ctx.save();
    ctx.font = '700 15px "IBM Plex Sans Arabic", "IBM Plex Sans", sans-serif';
    labelW = Math.max(labelW, ctx.measureText(label).width);
    ctx.restore();
  }
  return {
    boxW: Math.max(96, Math.ceil(labelW + 34)),
    boxH: 48,
  };
}

/**
 * Custom d3-force Rectangular AABB Collision Force.
 * Uses a fast O(N) spatial hash grid to enforce ZERO overlap between actual Swiss card rectangles!
 */
export function forceBoxCollide(
  entryPadding = 14,
  hubPadding = 26,
  iterations = 3
): Force<LayoutNode, undefined> {
  let simNodes: LayoutNode[] = [];

  function force(alpha: number) {
    const nCount = simNodes.length;
    if (nCount < 2) return;

    // Spatial hash bucket size large enough to span the widest card + padding
    const cellSize = 190;
    const strength = Math.min(1, 0.72 + alpha * 0.28);

    for (let iter = 0; iter < iterations; iter++) {
      const grid = new Map<string, LayoutNode[]>();
      for (let i = 0; i < nCount; i++) {
        const n = simNodes[i];
        const cx = Math.floor(n.x / cellSize);
        const cy = Math.floor(n.y / cellSize);
        const key = `${cx},${cy}`;
        let bucket = grid.get(key);
        if (!bucket) {
          bucket = [];
          grid.set(key, bucket);
        }
        bucket.push(n);
      }

      for (let i = 0; i < nCount; i++) {
        const a = simNodes[i];
        const cx = Math.floor(a.x / cellSize);
        const cy = Math.floor(a.y / cellSize);

        for (let ox = -1; ox <= 1; ox++) {
          for (let oy = -1; oy <= 1; oy++) {
            const bucket = grid.get(`${cx + ox},${cy + oy}`);
            if (!bucket) continue;

            for (let j = 0; j < bucket.length; j++) {
              const b = bucket[j];
              if (b === a || b.id < a.id) continue;

              const pad = a.kind === 'hub' || b.kind === 'hub' ? hubPadding : entryPadding;
              const minX = (a.boxW + b.boxW) * 0.5 + pad;
              const minY = (a.boxH + b.boxH) * 0.5 + pad;

              let dx = b.x - a.x;
              let dy = b.y - a.y;
              const absX = Math.abs(dx);
              const absY = Math.abs(dy);

              if (absX < minX && absY < minY) {
                if (absX < 0.01 && absY < 0.01) {
                  dx = 1;
                  dy = 0.5;
                }
                const overlapX = minX - absX;
                const overlapY = minY - absY;

                const aPinned = a.fx != null || a.kind === 'hub';
                const bPinned = b.fx != null || b.kind === 'hub';

                let pushX = 0;
                let pushY = 0;
                // Separate cleanly along the minimum penetration axis for crisp Swiss mosaic packing
                if (overlapX < overlapY) {
                  pushX = (dx >= 0 ? 1 : -1) * overlapX * 0.5 * strength;
                } else {
                  pushY = (dy >= 0 ? 1 : -1) * overlapY * 0.5 * strength;
                }

                if (!aPinned && !bPinned) {
                  a.x -= pushX;
                  a.y -= pushY;
                  b.x += pushX;
                  b.y += pushY;
                } else if (!aPinned && bPinned) {
                  a.x -= pushX * 1.95;
                  a.y -= pushY * 1.95;
                } else if (aPinned && !bPinned) {
                  b.x += pushX * 1.95;
                  b.y += pushY * 1.95;
                }
              }
            }
          }
        }
      }
    }
  }

  force.initialize = (nodes: LayoutNode[]) => {
    simNodes = nodes;
  };

  return force;
}

/**
 * Creates & pre-warms a d3-force simulation tailored for rectangular Arabic Swiss word cards.
 * Returns the live simulation (paused after pre-warm for 0% idle CPU, re-heated on node drag).
 */
export function createWordGraphSimulation(
  nodes: LayoutNode[],
  links: LayoutLink[],
  focusEntryId: string | null
): Simulation<LayoutNode, LayoutLink> {
  // Pin hubs and focus center gently so constellations stay anchored and readable
  for (const n of nodes) {
    if (n.kind === 'hub' || n.id === focusEntryId) {
      n.fx = n.anchorX;
      n.fy = n.anchorY;
    } else {
      n.fx = null;
      n.fy = null;
    }
  }

  const linguisticLinks = links.filter((l) => l.kind !== 'skeleton');

  const sim = forceSimulation<LayoutNode, LayoutLink>(nodes)
    .velocityDecay(0.42)
    .alphaDecay(0.032)
    .force(
      'link',
      forceLink<LayoutNode, LayoutLink>(linguisticLinks)
        .id((d) => d.id)
        .distance((l) => {
          const s = l.source as LayoutNode;
          const t = l.target as LayoutNode;
          const base = ((s?.boxW || 80) + (t?.boxW || 80)) * 0.5;
          if (l.kind === 'synonym' || l.kind === 'antonym') return base + 36;
          if (l.kind === 'root') return base + 28;
          return base + 64;
        })
        .strength((l) => {
          if (l.kind === 'synonym' || l.kind === 'antonym') return 0.24;
          if (l.kind === 'root') return 0.2;
          return 0.08;
        })
    )
    .force(
      'charge',
      forceManyBody<LayoutNode>()
        .strength((n) => (n.kind === 'hub' ? -260 : -115))
        .distanceMax(340)
    )
    .force(
      'x',
      forceX<LayoutNode>((n) => n.anchorX).strength((n) =>
        n.kind === 'hub' ? 0.8 : n.degree > 0 ? 0.085 : 0.16
      )
    )
    .force(
      'y',
      forceY<LayoutNode>((n) => n.anchorY).strength((n) =>
        n.kind === 'hub' ? 0.8 : n.degree > 0 ? 0.085 : 0.16
      )
    )
    .force('boxCollide', forceBoxCollide(14, 28, 3));

  // Synchronously pre-warm layout so the graph opens INSTANTLY settled & overlap-free!
  sim.stop();
  const warmTicks = nodes.length > 180 ? 110 : 150;
  for (let i = 0; i < warmTicks; i++) {
    sim.tick();
  }
  sim.alpha(0);

  return sim;
}
