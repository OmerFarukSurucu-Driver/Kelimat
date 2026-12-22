import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Crosshair,
  Expand,
  ExternalLink,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  RotateCcw,
  X,
} from 'lucide-react';
import type { WordEntry } from '../types/kelimat';
import { getMatchCore, highlightArabicSentence, stripHarakat } from '../utils/arabic';
import { getSRSStatusLabel } from '../utils/srs';
import { useI18n } from '../i18n/I18nContext';
import type { TranslationKey } from '../i18n/translations';

type HubKind = 'kelime' | 'tabir' | 'kalip' | 'mesel' | 'dua';
type LinkKind = 'skeleton' | 'root' | 'synonym' | 'antonym' | 'prep';

interface GraphNode {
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
  anchorX: number;
  anchorY: number;
  hubCenterX: number;
  hubCenterY: number;
  targetDist: number;
  radius: number;
  degree: number;
  srsStatus?: WordEntry['srs']['status'];
}

interface GraphLink {
  source: string;
  target: string;
  kind: LinkKind;
  meta?: string;
}

interface WordGraphViewProps {
  allEntries: WordEntry[];
  entries: WordEntry[];
  darkMode: boolean;
  focusEntryId: string | null;
  onFocusEntry: (id: string | null) => void;
  onOpenDetailCard: (id: string) => void;
  onCreateNew?: () => void;
}

const HUB_ORDER: readonly HubKind[] = ['kelime', 'tabir', 'kalip', 'mesel', 'dua'];

const HUB_LABEL_KEYS: Record<HubKind, TranslationKey> = {
  kelime: 'graphHubKelime',
  tabir: 'graphHubTabir',
  kalip: 'graphHubKalip',
  mesel: 'graphHubMesel',
  dua: 'graphHubDua',
};

function classifyPrimaryHub(entry: WordEntry): HubKind {
  const tags = entry.typeTags || [];
  if (tags.includes('Dua / Nezaket')) return 'dua';
  if (tags.includes('Mesel')) return 'mesel';
  if (tags.includes('Kalıp')) return 'kalip';
  if (tags.includes('Tabir') || tags.includes('Eşdizim')) return 'tabir';
  return 'kelime';
}

function normalizeRootKey(raw?: string): string {
  if (!raw) return '';
  const cleaned = stripHarakat(raw)
    .replace(/[^ء-ي]/g, '')
    .trim();
  return cleaned.length >= 3 && cleaned.length <= 5 ? cleaned : '';
}

function extractPrepKeys(entry: WordEntry): string[] {
  const out = new Set<string>();
  const addRaw = (raw?: string) => {
    if (!raw) return;
    for (const part of raw.split(/[/،,\s]+/)) {
      const clean = stripHarakat(part).replace(/ـ/g, '').trim();
      if (['ب', 'في', 'على', 'عن', 'الى', 'إلى', 'من', 'ل', 'مع', 'ضد', 'بين'].includes(clean)) {
        out.add(clean === 'إلى' ? 'الى' : clean);
      }
    }
  };
  addRaw(entry.morphology?.preposition);
  for (const u of entry.prepositionUsages || []) {
    addRaw(u.preposition);
  }
  return Array.from(out);
}

function formatCardLabel(word: string): string {
  const trimmed = word.trim();
  if (trimmed.length <= 24) return trimmed;
  const parts = trimmed.split(/\s+/);
  if (parts.length <= 3) return `${trimmed.slice(0, 22)}…`;
  return `${parts.slice(0, 3).join(' ')}…`;
}

interface ThemePalette {
  bg: string;
  gridDot: string;
  ink: string;
  muted: string;
  accent: string;
  accentSoft: string;
  red: string;
  rootGold: string;
  prepTeal: string;
  skeletonLine: string;
  nodeFill: string;
  nodeStroke: string;
  hubBg: string;
  labelHalo: string;
}

function readThemePalette(darkMode: boolean): ThemePalette {
  if (darkMode) {
    return {
      bg: '#0D0E12',
      gridDot: 'rgba(255, 255, 255, 0.055)',
      ink: '#F4F4F0',
      muted: '#8D919C',
      accent: '#4F7CFF',
      accentSoft: 'rgba(79, 124, 255, 0.22)',
      red: '#FF4554',
      rootGold: '#D9A441',
      prepTeal: '#2DD4BF',
      skeletonLine: 'rgba(255, 255, 255, 0.085)',
      nodeFill: '#171920',
      nodeStroke: 'rgba(244, 244, 240, 0.42)',
      hubBg: '#171920',
      labelHalo: 'rgba(13, 14, 18, 0.88)',
    };
  }
  return {
    bg: '#FAF9F5',
    gridDot: 'rgba(15, 17, 21, 0.065)',
    ink: '#0F1115',
    muted: '#6B7280',
    accent: '#0033FF',
    accentSoft: 'rgba(0, 51, 255, 0.14)',
    red: '#E11D2E',
    rootGold: '#B47A14',
    prepTeal: '#0F766E',
    skeletonLine: 'rgba(15, 17, 21, 0.085)',
    nodeFill: '#FFFFFF',
    nodeStroke: 'rgba(15, 17, 21, 0.36)',
    hubBg: '#FFFFFF',
    labelHalo: 'rgba(250, 249, 245, 0.92)',
  };
}

export default function WordGraphView({
  allEntries,
  entries,
  darkMode,
  focusEntryId,
  onFocusEntry,
  onOpenDetailCard,
  onCreateNew,
}: WordGraphViewProps) {
  const { t, tTag, lang } = useI18n();

  // Interactive Layer Toggles
  const [showSkeleton, setShowSkeleton] = useState(true);
  const [showRoot, setShowRoot] = useState(true);
  const [showSynonym, setShowSynonym] = useState(true);
  const [showAntonym, setShowAntonym] = useState(true);
  const [showPrep, setShowPrep] = useState(false);

  // Selected node for floating Pop-up Görüntüleyici & Fullscreen toggle
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(focusEntryId);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Sync selection when jumping from Detail Card ("Ağda Gör")
  useEffect(() => {
    if (focusEntryId) {
      setSelectedNodeId(focusEntryId);
    }
  }, [focusEntryId]);

  // Lock body scroll and allow Esc to exit fullscreen cleanly
  useEffect(() => {
    if (!isFullscreen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // If a higher modal (Detail Card / Form / Lightbox) is open above fullscreen, let it close first
        if (document.querySelector('.z-40, .z-50')) return;
        setIsFullscreen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isFullscreen]);

  const activeSourceEntries = useMemo(
    () => (focusEntryId ? allEntries : entries),
    [focusEntryId, allEntries, entries]
  );

  // Build full linguistic graph (both relations & topology)
  const graphData = useMemo(() => {
    const baseEntries = activeSourceEntries;
    if (baseEntries.length === 0) {
      return {
        nodes: [] as GraphNode[],
        links: [] as GraphLink[],
        adjacency: new Map<string, Set<string>>(),
        entryById: new Map<string, WordEntry>(),
        relationsByEntry: new Map<
          string,
          {
            sameRoot: WordEntry[];
            synonyms: WordEntry[];
            antonyms: WordEntry[];
            samePrep: WordEntry[];
          }
        >(),
        hubEntries: new Map<HubKind, WordEntry[]>(),
      };
    }

    const entryById = new Map<string, WordEntry>(baseEntries.map((e) => [e.id, e]));
    const coreIndex = new Map<string, WordEntry>();
    for (const e of baseEntries) {
      const c = getMatchCore(e.word);
      if (c && !coreIndex.has(c)) coreIndex.set(c, e);
      if (e.wordPlain && !coreIndex.has(e.wordPlain)) coreIndex.set(e.wordPlain, e);
    }

    const findLinked = (arabic: string, selfId: string): WordEntry | null => {
      const c = getMatchCore(arabic);
      const hit = (c && coreIndex.get(c)) || coreIndex.get(stripHarakat(arabic));
      return hit && hit.id !== selfId ? hit : null;
    };

    // Group by root, preposition, and primary hub
    const byRoot = new Map<string, WordEntry[]>();
    const byPrep = new Map<string, WordEntry[]>();
    const hubEntries = new Map<HubKind, WordEntry[]>();
    for (const h of HUB_ORDER) hubEntries.set(h, []);

    for (const e of baseEntries) {
      const hk = classifyPrimaryHub(e);
      hubEntries.get(hk)!.push(e);

      const rk = normalizeRootKey(e.morphology?.root);
      if (rk) {
        if (!byRoot.has(rk)) byRoot.set(rk, []);
        byRoot.get(rk)!.push(e);
      }

      for (const pk of extractPrepKeys(e)) {
        if (!byPrep.has(pk)) byPrep.set(pk, []);
        byPrep.get(pk)!.push(e);
      }
    }

    // Build linguistic edges across all entries first (so focus mode knows exact neighbors!)
    const allLinks: GraphLink[] = [];
    const seenEdge = new Set<string>();
    const addEdge = (a: string, b: string, kind: LinkKind, meta?: string) => {
      if (a === b) return;
      const key = a < b ? `${kind}|${a}|${b}` : `${kind}|${b}|${a}`;
      if (seenEdge.has(key)) return;
      seenEdge.add(key);
      allLinks.push({ source: a, target: b, kind, meta });
    };

    const relationsByEntry = new Map<
      string,
      {
        sameRoot: WordEntry[];
        synonyms: WordEntry[];
        antonyms: WordEntry[];
        samePrep: WordEntry[];
      }
    >();
    for (const e of baseEntries) {
      relationsByEntry.set(e.id, {
        sameRoot: [],
        synonyms: [],
        antonyms: [],
        samePrep: [],
      });
    }

    // Synonym & Antonym links
    for (const e of baseEntries) {
      for (const syn of e.synonyms || []) {
        const target = findLinked(syn, e.id);
        if (target) {
          if (showSynonym) addEdge(e.id, target.id, 'synonym');
          const rA = relationsByEntry.get(e.id)!;
          if (!rA.synonyms.some((x) => x.id === target.id)) rA.synonyms.push(target);
          const rB = relationsByEntry.get(target.id)!;
          if (!rB.synonyms.some((x) => x.id === e.id)) rB.synonyms.push(e);
        }
      }
      for (const ant of e.antonyms || []) {
        const target = findLinked(ant, e.id);
        if (target) {
          if (showAntonym) addEdge(e.id, target.id, 'antonym');
          const rA = relationsByEntry.get(e.id)!;
          if (!rA.antonyms.some((x) => x.id === target.id)) rA.antonyms.push(target);
          const rB = relationsByEntry.get(target.id)!;
          if (!rB.antonyms.some((x) => x.id === e.id)) rB.antonyms.push(e);
        }
      }
    }

    // Shared Root links (star/chain to avoid O(k^2) explosion on huge root families)
    for (const [rootKey, group] of byRoot.entries()) {
      if (group.length < 2) continue;
      const sorted = [...group].sort((a, b) => a.createdAt - b.createdAt);
      for (let i = 0; i < sorted.length; i++) {
        for (let j = i + 1; j < sorted.length; j++) {
          const a = sorted[i];
          const b = sorted[j];
          const rA = relationsByEntry.get(a.id)!;
          if (rA.sameRoot.length < 16 && !rA.sameRoot.some((x) => x.id === b.id)) {
            rA.sameRoot.push(b);
          }
          const rB = relationsByEntry.get(b.id)!;
          if (rB.sameRoot.length < 16 && !rB.sameRoot.some((x) => x.id === a.id)) {
            rB.sameRoot.push(a);
          }
          // Connect clique for small families (<=5), or hub-star + chain for larger ones
          if (showRoot && (sorted.length <= 5 || i === 0 || j === i + 1)) {
            addEdge(a.id, b.id, 'root', rootKey);
          }
        }
      }
    }

    // Optional Shared Preposition links (capped so it never creates a hairball)
    if (showPrep) {
      for (const [prepKey, group] of byPrep.entries()) {
        if (group.length < 2) continue;
        const capped = group.slice(0, 20);
        for (let i = 0; i < capped.length - 1; i++) {
          addEdge(capped[i].id, capped[i + 1].id, 'prep', prepKey);
          const rA = relationsByEntry.get(capped[i].id)!;
          const rB = relationsByEntry.get(capped[i + 1].id)!;
          if (rA.samePrep.length < 8 && !rA.samePrep.some((x) => x.id === capped[i + 1].id)) {
            rA.samePrep.push(capped[i + 1]);
          }
          if (rB.samePrep.length < 8 && !rB.samePrep.some((x) => x.id === capped[i].id)) {
            rB.samePrep.push(capped[i]);
          }
        }
      }
    }

    // Determine visible entries (either full set OR focused local neighborhood!)
    let visibleEntries = baseEntries;
    let visibleLinks = [...allLinks];

    if (focusEntryId && entryById.has(focusEntryId)) {
      const focusEntry = entryById.get(focusEntryId)!;
      const focusHub = classifyPrimaryHub(focusEntry);
      const keepIds = new Set<string>([focusEntryId]);

      // 1st-degree linguistic neighbors
      const rel = relationsByEntry.get(focusEntryId);
      if (rel) {
        for (const n of [...rel.synonyms, ...rel.antonyms, ...rel.sameRoot, ...rel.samePrep]) {
          keepIds.add(n.id);
        }
      }
      // 2nd-degree linguistic neighbors (capped at 18 so focus view stays crisp and airy)
      const firstHop = Array.from(keepIds);
      for (const hopId of firstHop) {
        if (hopId === focusEntryId) continue;
        const hopRel = relationsByEntry.get(hopId);
        if (!hopRel) continue;
        for (const n of [...hopRel.synonyms, ...hopRel.antonyms, ...hopRel.sameRoot]) {
          if (keepIds.size >= 34) break;
          keepIds.add(n.id);
        }
      }
      // If isolated word (no root/syn/ant yet), include up to 10 closest peers from same category hub
      if (keepIds.size <= 2) {
        const sameCluster = hubEntries.get(focusHub) || [];
        for (const peer of sameCluster.slice(0, 12)) {
          keepIds.add(peer.id);
        }
      }

      visibleEntries = baseEntries.filter((e) => keepIds.has(e.id));
      visibleLinks = allLinks.filter((l) => keepIds.has(l.source) && keepIds.has(l.target));
    }

    // Build active hubs & non-overlapping proportional galaxy layout
    const visibleHubCounts = new Map<HubKind, number>();
    for (const e of visibleEntries) {
      const hk = classifyPrimaryHub(e);
      visibleHubCounts.set(hk, (visibleHubCounts.get(hk) || 0) + 1);
    }
    const activeHubs = HUB_ORDER.filter((h) => (visibleHubCounts.get(h) || 0) > 0);

    // Compute exact disk radius each cluster needs so NO two nodes ever overlap
    const NODE_SPIRAL_STEP = 44;
    const clusterRadiusMap = new Map<HubKind, number>();
    for (const hk of activeHubs) {
      const c = visibleHubCounts.get(hk) || 1;
      clusterRadiusMap.set(hk, Math.max(108, 70 + Math.sqrt(c) * NODE_SPIRAL_STEP));
    }

    const nodes: GraphNode[] = [];
    const hubAnchorMap = new Map<HubKind, { x: number; y: number }>();
    const totalVisible = visibleEntries.length;

    if (focusEntryId) {
      // Focus mode: center word sits at (0,0), active hubs sit quietly on outer ring
      const focusRing = Math.max(260, 140 + Math.sqrt(totalVisible) * 34);
      activeHubs.forEach((hk, idx) => {
        const angle = -Math.PI / 2 + (idx * 2 * Math.PI) / Math.max(1, activeHubs.length);
        hubAnchorMap.set(hk, {
          x: Math.cos(angle) * focusRing,
          y: Math.sin(angle) * focusRing,
        });
      });
    } else if (activeHubs.length === 1) {
      hubAnchorMap.set(activeHubs[0], { x: 0, y: 0 });
    } else {
      // Check if one dominant hub holds >42% of entries (e.g. Kelime):
      // place dominant galaxy at (0,0) and orbit the other constellations outside its boundary!
      const sortedBySize = [...activeHubs].sort(
        (a, b) => (visibleHubCounts.get(b) || 0) - (visibleHubCounts.get(a) || 0)
      );
      const dominantHub = sortedBySize[0];
      const dominantShare = (visibleHubCounts.get(dominantHub) || 0) / Math.max(1, totalVisible);

      if (dominantShare >= 0.42 && activeHubs.length >= 2) {
        hubAnchorMap.set(dominantHub, { x: 0, y: 0 });
        const domR = clusterRadiusMap.get(dominantHub) || 180;
        const satellites = activeHubs.filter((h) => h !== dominantHub);
        const satGap = 115;
        // Ensure satellites also don't collide with each other on the outer orbit
        const satCircumferenceNeeded = satellites.reduce(
          (sum, h) => sum + (clusterRadiusMap.get(h) || 110) * 2 + satGap,
          0
        );
        const minOrbitFromPerimeter = satCircumferenceNeeded / (2 * Math.PI);

        // Assign angular share proportional to each satellite's visual width
        const weights = satellites.map((h) => (clusterRadiusMap.get(h) || 110) + satGap * 0.5);
        const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;
        let cursorAngle = -Math.PI / 2;

        satellites.forEach((hk, i) => {
          const slice = (weights[i] / totalWeight) * Math.PI * 2;
          const midAngle = cursorAngle + slice / 2;
          cursorAngle += slice;
          const satR = clusterRadiusMap.get(hk) || 110;
          const orbitDist = Math.max(domR + satR + 105, minOrbitFromPerimeter);
          hubAnchorMap.set(hk, {
            x: Math.cos(midAngle) * orbitDist,
            y: Math.sin(midAngle) * orbitDist,
          });
        });
      } else {
        // Balanced distribution: weighted non-overlapping ring
        const gap = 120;
        const perimeterNeeded = activeHubs.reduce(
          (sum, h) => sum + (clusterRadiusMap.get(h) || 110) * 2 + gap,
          0
        );
        const ringR = Math.max(220, perimeterNeeded / (2 * Math.PI));
        const weights = activeHubs.map((h) => (clusterRadiusMap.get(h) || 110) + gap * 0.5);
        const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;
        let cursorAngle = -Math.PI / 2;

        activeHubs.forEach((hk, i) => {
          const slice = (weights[i] / totalWeight) * Math.PI * 2;
          const midAngle = cursorAngle + slice / 2;
          cursorAngle += slice;
          hubAnchorMap.set(hk, {
            x: Math.cos(midAngle) * ringR,
            y: Math.sin(midAngle) * ringR,
          });
        });
      }
    }

    activeHubs.forEach((hk) => {
      const pos = hubAnchorMap.get(hk) || { x: 0, y: 0 };
      if (showSkeleton) {
        const count = visibleHubCounts.get(hk) || 0;
        nodes.push({
          id: `hub:${hk}`,
          kind: 'hub',
          hubKind: hk,
          label: t(HUB_LABEL_KEYS[hk]),
          sublabel: String(count),
          x: pos.x,
          y: pos.y,
          vx: 0,
          vy: 0,
          anchorX: pos.x,
          anchorY: pos.y,
          hubCenterX: pos.x,
          hubCenterY: pos.y,
          targetDist: 0,
          radius: 25,
          degree: count,
        });
      }
    });

    // Add skeleton edges if enabled
    const finalLinks: GraphLink[] = [...visibleLinks];
    if (showSkeleton) {
      for (const e of visibleEntries) {
        const hk = classifyPrimaryHub(e);
        finalLinks.push({
          source: `hub:${hk}`,
          target: e.id,
          kind: 'skeleton',
        });
      }
    }

    // Compute degree & adjacency
    const adjacency = new Map<string, Set<string>>();
    const degreeMap = new Map<string, number>();
    const touchAdj = (u: string, v: string) => {
      if (!adjacency.has(u)) adjacency.set(u, new Set());
      adjacency.get(u)!.add(v);
    };
    for (const l of finalLinks) {
      touchAdj(l.source, l.target);
      touchAdj(l.target, l.source);
      if (l.kind !== 'skeleton') {
        degreeMap.set(l.source, (degreeMap.get(l.source) || 0) + 1);
        degreeMap.set(l.target, (degreeMap.get(l.target) || 0) + 1);
      }
    }

    // Sort entries inside each hub by shared root (so root families sit side-by-side!) then degree
    const entriesByHubSorted = new Map<HubKind, WordEntry[]>();
    for (const hk of activeHubs) entriesByHubSorted.set(hk, []);
    for (const e of visibleEntries) {
      entriesByHubSorted.get(classifyPrimaryHub(e))?.push(e);
    }
    for (const list of entriesByHubSorted.values()) {
      list.sort((a, b) => {
        const degDiff = (degreeMap.get(b.id) || 0) - (degreeMap.get(a.id) || 0);
        const rootA = normalizeRootKey(a.morphology?.root);
        const rootB = normalizeRootKey(b.morphology?.root);
        if (rootA && rootB && rootA !== rootB) return rootA.localeCompare(rootB);
        if (rootA && !rootB) return -1;
        if (!rootA && rootB) return 1;
        return degDiff;
      });
    }

    // Golden-angle phyllotaxis spiral placement with guaranteed non-overlapping spacing!
    const GOLDEN_ANGLE = 2.399963229728653;

    for (const hk of activeHubs) {
      const list = entriesByHubSorted.get(hk) || [];
      const hubPos = hubAnchorMap.get(hk) || { x: 0, y: 0 };

      list.forEach((e, idxInHub) => {
        const isFocusCenter = focusEntryId === e.id;
        const deg = degreeMap.get(e.id) || 0;

        let sx: number;
        let sy: number;
        let targetDist: number;

        if (isFocusCenter) {
          sx = 0;
          sy = 0;
          targetDist = 0;
        } else if (focusEntryId) {
          const r = 115 + Math.sqrt(idxInHub + 0.5) * 44;
          const a = idxInHub * GOLDEN_ANGLE;
          sx = Math.cos(a) * r;
          sy = Math.sin(a) * r;
          targetDist = r;
        } else {
          // Generous phyllotaxis disk starting outside the hub circle (min distance >= 64px)
          const r = 64 + Math.sqrt(idxInHub + 0.6) * NODE_SPIRAL_STEP;
          const a = idxInHub * GOLDEN_ANGLE;
          sx = hubPos.x + Math.cos(a) * r;
          sy = hubPos.y + Math.sin(a) * r;
          targetDist = r;
        }

        nodes.push({
          id: e.id,
          kind: 'entry',
          hubKind: hk,
          label: e.word,
          sublabel: e.meaning,
          entry: e,
          x: sx,
          y: sy,
          vx: 0,
          vy: 0,
          anchorX: sx,
          anchorY: sy,
          hubCenterX: hubPos.x,
          hubCenterY: hubPos.y,
          targetDist,
          radius: isFocusCenter ? 13 : Math.min(9.5, 4.8 + Math.sqrt(deg) * 1.35),
          degree: deg,
          srsStatus: e.srs?.status || 'new',
        });
      });
    }

    return {
      nodes,
      links: finalLinks,
      adjacency,
      entryById,
      relationsByEntry,
      hubEntries,
    };
  }, [activeSourceEntries, focusEntryId, showSkeleton, showRoot, showSynonym, showAntonym, showPrep, t]);

  // Canvas & Camera Refs
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const nodesRef = useRef<GraphNode[]>([]);
  const linksRef = useRef<GraphLink[]>([]);
  const adjacencyRef = useRef<Map<string, Set<string>>>(new Map());
  const cameraRef = useRef({ x: 0, y: 0, scale: 1 });
  const alphaRef = useRef(1);
  const hoveredIdRef = useRef<string | null>(null);
  const selectedIdRef = useRef<string | null>(selectedNodeId);
  const focusIdRef = useRef<string | null>(focusEntryId);
  const paletteRef = useRef<ThemePalette>(readThemePalette(darkMode));
  const dragRef = useRef<{
    mode: 'none' | 'pan' | 'node';
    nodeId: string | null;
    startX: number;
    startY: number;
    camStartX: number;
    camStartY: number;
    moved: boolean;
  }>({
    mode: 'none',
    nodeId: null,
    startX: 0,
    startY: 0,
    camStartX: 0,
    camStartY: 0,
    moved: false,
  });
  const pinchRef = useRef<{ dist: number; scale: number } | null>(null);
  const renderedBoxesRef = useRef<
    Array<{ id: string; x1: number; y1: number; x2: number; y2: number }>
  >([]);
  const renderNowRef = useRef<() => void>(() => {});

  selectedIdRef.current = selectedNodeId;
  focusIdRef.current = focusEntryId;
  paletteRef.current = readThemePalette(darkMode);

  // Sync simulation arrays when graphData changes
  useEffect(() => {
    nodesRef.current = graphData.nodes.map((n) => ({ ...n }));
    linksRef.current = graphData.links;
    adjacencyRef.current = graphData.adjacency;
    alphaRef.current = 1.0;

    // Auto-fit camera cleanly to initial constellation bounds
    const el = containerRef.current;
    if (el && graphData.nodes.length > 0) {
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const n of graphData.nodes) {
        if (n.x < minX) minX = n.x;
        if (n.x > maxX) maxX = n.x;
        if (n.y < minY) minY = n.y;
        if (n.y > maxY) maxY = n.y;
      }
      const w = Math.max(320, el.clientWidth);
      const h = Math.max(360, el.clientHeight);
      const spanX = Math.max(240, maxX - minX + 160);
      const spanY = Math.max(240, maxY - minY + 160);
      const fitScale = Math.max(0.22, Math.min(1.35, Math.min(w / spanX, h / spanY)));
      cameraRef.current = {
        x: -(minX + maxX) / 2,
        y: -(minY + maxY) / 2,
        scale: fitScale,
      };
    }
  }, [graphData]);

  // Trigger clean redraw on selection/theme change even when physics is asleep
  useEffect(() => {
    renderNowRef.current();
  }, [selectedNodeId, darkMode, lang]);

  const screenToWorld = useCallback((clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const cam = cameraRef.current;
    return {
      x: (clientX - rect.left - rect.width / 2) / cam.scale - cam.x,
      y: (clientY - rect.top - rect.height / 2) / cam.scale - cam.y,
    };
  }, []);

  const hitTestNode = useCallback((wx: number, wy: number): GraphNode | null => {
    const cam = cameraRef.current;
    const list = nodesRef.current;
    const nodeById = new Map(list.map((n) => [n.id, n]));

    // 1. Check exact rendered card & hub rectangles first (top-most drawn last!)
    const boxes = renderedBoxesRef.current;
    const boxPad = 4 / Math.max(0.4, cam.scale);
    for (let i = boxes.length - 1; i >= 0; i--) {
      const b = boxes[i];
      if (wx >= b.x1 - boxPad && wx <= b.x2 + boxPad && wy >= b.y1 - boxPad && wy <= b.y2 + boxPad) {
        const found = nodeById.get(b.id);
        if (found) return found;
      }
    }

    // 2. Fallback to dot hit-test for compact nodes in far zoom
    const hitPad = 9 / Math.max(0.45, cam.scale);
    for (let i = list.length - 1; i >= 0; i--) {
      const n = list[i];
      const dx = wx - n.x;
      const dy = wy - n.y;
      const r = n.radius + hitPad;
      if (dx * dx + dy * dy <= r * r) {
        return n;
      }
    }
    return null;
  }, []);

  const fitCameraToNodes = useCallback(() => {
    const el = containerRef.current;
    const list = nodesRef.current;
    if (!el || list.length === 0) return;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const n of list) {
      if (n.x < minX) minX = n.x;
      if (n.x > maxX) maxX = n.x;
      if (n.y < minY) minY = n.y;
      if (n.y > maxY) maxY = n.y;
    }
    const w = Math.max(320, el.clientWidth);
    const h = Math.max(360, el.clientHeight);
    const spanX = Math.max(220, maxX - minX + 140);
    const spanY = Math.max(220, maxY - minY + 140);
    cameraRef.current = {
      x: -(minX + maxX) / 2,
      y: -(minY + maxY) / 2,
      scale: Math.max(0.22, Math.min(1.6, Math.min(w / spanX, h / spanY))),
    };
    renderNowRef.current();
  }, []);

  // Auto-refit camera after toggling fullscreen so constellation fills the viewport
  useEffect(() => {
    const id = window.setTimeout(() => {
      fitCameraToNodes();
    }, 60);
    return () => window.clearTimeout(id);
  }, [isFullscreen, fitCameraToNodes]);

  const centerOnNode = useCallback((nodeId: string) => {
    const node = nodesRef.current.find((n) => n.id === nodeId);
    if (!node) return;
    cameraRef.current = {
      x: -node.x,
      y: -node.y,
      scale: Math.max(cameraRef.current.scale, 1.25),
    };
    renderNowRef.current();
  }, []);

  const handleZoomBy = useCallback((factor: number) => {
    const cam = cameraRef.current;
    cam.scale = Math.max(0.2, Math.min(3.4, cam.scale * factor));
    renderNowRef.current();
  }, []);

  // Main Canvas Animation & Lightweight Force-Directed Physics Loop (auto-sleeps when settled!)
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let width = container.clientWidth;
    let height = container.clientHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      width = Math.max(300, container.clientWidth);
      height = Math.max(380, container.clientHeight);
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      draw();
    };

    const stepPhysics = () => {
      const nodes = nodesRef.current;
      const links = linksRef.current;
      const alpha = alphaRef.current;
      if (alpha < 0.0025 || nodes.length === 0) return false;

      const nodeMap = new Map<string, GraphNode>();
      for (const n of nodes) nodeMap.set(n.id, n);

      const draggedId = dragRef.current.mode === 'node' ? dragRef.current.nodeId : null;
      const focusId = focusIdRef.current;

      // 1. Linguistic link springs ONLY (never pull 200 nodes to the same 88px hub ring!)
      for (const l of links) {
        if (l.kind === 'skeleton') continue;
        const a = nodeMap.get(l.source);
        const b = nodeMap.get(l.target);
        if (!a || !b) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;
        const desired =
          l.kind === 'synonym' || l.kind === 'antonym'
            ? 68
            : l.kind === 'root'
            ? 62
            : 105;
        const stiffness =
          l.kind === 'synonym' || l.kind === 'antonym'
            ? 0.055
            : l.kind === 'root'
            ? 0.045
            : 0.015;
        const force = (dist - desired) * stiffness * alpha;
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;
        if (a.kind !== 'hub' && a.id !== draggedId) {
          a.vx += fx;
          a.vy += fy;
        }
        if (b.kind !== 'hub' && b.id !== draggedId) {
          b.vx -= fx;
          b.vy -= fy;
        }
      }

      // 2. Soft individual phyllotaxis anchor (keeps each galaxy spacious & balanced!)
      for (const n of nodes) {
        if (n.id === draggedId) {
          n.vx = 0;
          n.vy = 0;
          continue;
        }
        if (n.kind === 'hub') {
          n.vx += (n.anchorX - n.x) * 0.2 * alpha;
          n.vy += (n.anchorY - n.y) * 0.2 * alpha;
        } else if (n.id === focusId) {
          n.vx += (0 - n.x) * 0.22 * alpha;
          n.vy += (0 - n.y) * 0.22 * alpha;
        } else {
          // Connected nodes have looser slot pull so root/synonym relatives can cluster tightly;
          // standalone nodes hold their clean phyllotaxis slot gracefully.
          const slotPull = n.degree > 0 ? 0.018 : 0.045;
          n.vx += (n.anchorX - n.x) * slotPull * alpha;
          n.vy += (n.anchorY - n.y) * slotPull * alpha;
        }

        n.vx *= 0.8;
        n.vy *= 0.8;
        n.x += n.vx;
        n.y += n.vy;
      }

      // 3. Hard non-overlapping collision solver (spatial hash grid — O(N), guarantees ZERO overlap!)
      const cellSize = 64;
      const grid = new Map<string, GraphNode[]>();
      for (const n of nodes) {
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

      for (const n of nodes) {
        const cx = Math.floor(n.x / cellSize);
        const cy = Math.floor(n.y / cellSize);
        for (let ox = -1; ox <= 1; ox++) {
          for (let oy = -1; oy <= 1; oy++) {
            const bucket = grid.get(`${cx + ox},${cy + oy}`);
            if (!bucket) continue;
            for (const other of bucket) {
              if (other === n || other.id < n.id) continue;
              let dx = other.x - n.x;
              let dy = other.y - n.y;
              let distSq = dx * dx + dy * dy;
              const pad = n.kind === 'hub' || other.kind === 'hub' ? 38 : 28;
              const minDist = n.radius + other.radius + pad;
              if (distSq < minDist * minDist) {
                if (distSq < 0.01) {
                  dx = 1;
                  dy = 0.5;
                  distSq = 1.25;
                }
                const dist = Math.sqrt(distSq);
                const overlap = (minDist - dist) * 0.55;
                const ux = dx / dist;
                const uy = dy / dist;

                const nPinned = n.kind === 'hub' || n.id === draggedId || n.id === focusId;
                const oPinned = other.kind === 'hub' || other.id === draggedId || other.id === focusId;

                if (!nPinned && !oPinned) {
                  n.x -= ux * overlap;
                  n.y -= uy * overlap;
                  other.x += ux * overlap;
                  other.y += uy * overlap;
                } else if (!nPinned && oPinned) {
                  n.x -= ux * overlap * 1.8;
                  n.y -= uy * overlap * 1.8;
                } else if (nPinned && !oPinned) {
                  other.x += ux * overlap * 1.8;
                  other.y += uy * overlap * 1.8;
                }
              }
            }
          }
        }
      }

      alphaRef.current *= 0.965;
      return true;
    };

    const draw = () => {
      const p = paletteRef.current;
      const cam = cameraRef.current;
      const nodes = nodesRef.current;
      const links = linksRef.current;
      const adj = adjacencyRef.current;
      const activeId = hoveredIdRef.current || selectedIdRef.current;
      const activeNeighbors = activeId ? adj.get(activeId) || new Set<string>() : null;

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // 1. Background
      ctx.fillStyle = p.bg;
      ctx.fillRect(0, 0, width, height);

      // 2. Swiss Drafting Micro-Grid Dots
      const gridStep = 36 * cam.scale;
      if (gridStep >= 14) {
        const offsetX = (((width / 2 + cam.x * cam.scale) % gridStep) + gridStep) % gridStep;
        const offsetY = (((height / 2 + cam.y * cam.scale) % gridStep) + gridStep) % gridStep;
        ctx.fillStyle = p.gridDot;
        for (let gx = offsetX; gx < width; gx += gridStep) {
          for (let gy = offsetY; gy < height; gy += gridStep) {
            ctx.fillRect(gx - 0.75, gy - 0.75, 1.5, 1.5);
          }
        }
      }

      // World transform
      ctx.translate(width / 2, height / 2);
      ctx.scale(cam.scale, cam.scale);
      ctx.translate(cam.x, cam.y);

      const nodeMap = new Map<string, GraphNode>();
      for (const n of nodes) nodeMap.set(n.id, n);

      // 3. Draw Edges (Skeleton first, then Prep, Root, Synonym, Antonym on top)
      for (const l of links) {
        const a = nodeMap.get(l.source);
        const b = nodeMap.get(l.target);
        if (!a || !b) continue;

        const touchesActive =
          !activeId || l.source === activeId || l.target === activeId;

        if (l.kind === 'skeleton') {
          ctx.globalAlpha = activeId ? (touchesActive ? 0.55 : 0.05) : 0.65;
          ctx.strokeStyle = p.skeletonLine;
          ctx.lineWidth = (touchesActive && activeId ? 1.3 : 0.8) / Math.max(0.7, cam.scale);
          ctx.setLineDash([]);
        } else if (l.kind === 'synonym') {
          ctx.globalAlpha = activeId ? (touchesActive ? 0.95 : 0.08) : 0.65;
          ctx.strokeStyle = p.accent;
          ctx.lineWidth = (touchesActive && activeId ? 2.0 : 1.25) / Math.max(0.7, cam.scale);
          ctx.setLineDash([]);
        } else if (l.kind === 'antonym') {
          ctx.globalAlpha = activeId ? (touchesActive ? 0.95 : 0.08) : 0.7;
          ctx.strokeStyle = p.red;
          ctx.lineWidth = (touchesActive && activeId ? 2.0 : 1.25) / Math.max(0.7, cam.scale);
          ctx.setLineDash([5 / Math.max(0.7, cam.scale), 4 / Math.max(0.7, cam.scale)]);
        } else if (l.kind === 'root') {
          ctx.globalAlpha = activeId ? (touchesActive ? 0.9 : 0.07) : 0.48;
          ctx.strokeStyle = p.rootGold;
          ctx.lineWidth = (touchesActive && activeId ? 1.8 : 1.05) / Math.max(0.7, cam.scale);
          ctx.setLineDash([]);
        } else {
          ctx.globalAlpha = activeId ? (touchesActive ? 0.85 : 0.06) : 0.38;
          ctx.strokeStyle = p.prepTeal;
          ctx.lineWidth = (touchesActive && activeId ? 1.5 : 0.95) / Math.max(0.7, cam.scale);
          ctx.setLineDash([2 / Math.max(0.7, cam.scale), 3 / Math.max(0.7, cam.scale)]);
        }

        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
      ctx.setLineDash([]);

      // 4. Semantic-Zoom Swiss Architectural Cards & Nodes (ZERO detached floating labels!)
      const renderedBoxes: Array<{ id: string; x1: number; y1: number; x2: number; y2: number }> = [];
      const occupiedScreenBoxes: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];

      const overlapsScreen = (x1: number, y1: number, x2: number, y2: number) => {
        for (let i = 0; i < occupiedScreenBoxes.length; i++) {
          const b = occupiedScreenBoxes[i];
          if (x1 < b.x2 && x2 > b.x1 && y1 < b.y2 && y2 > b.y1) return true;
        }
        return false;
      };

      const isCardZoomLevel =
        cam.scale >= 0.72 || nodes.length <= 36 || Boolean(focusIdRef.current);

      // Helper: draw a crisp 0px Swiss Word Card with Arabic text INSIDE it
      const drawSwissWordCard = (
        n: GraphNode,
        isPriority: boolean,
        isFocus: boolean,
        dimmed: boolean,
        checkCollision: boolean
      ): boolean => {
        const displayLabel = formatCardLabel(n.label);
        const screenFont = isPriority
          ? 16
          : Math.max(11.5, Math.min(15, 11.5 * Math.pow(cam.scale, 0.35)));
        const worldFont = screenFont / cam.scale;
        ctx.font = `${isPriority ? '700' : '600'} ${worldFont}px "Amiri", serif`;

        const textW = ctx.measureText(displayLabel).width;
        const padX = (isPriority ? 11 : 8) / cam.scale;
        const padY = (isPriority ? 6 : 4.5) / cam.scale;
        const cardW = Math.max(36 / cam.scale, textW + padX * 2);
        const cardH = worldFont + padY * 2;
        const x1 = n.x - cardW / 2;
        const y1 = n.y - cardH / 2;

        // Screen-space bounding box for overlap culling & visibility
        const sx1 = width / 2 + (x1 + cam.x) * cam.scale;
        const sy1 = height / 2 + (y1 + cam.y) * cam.scale;
        const sx2 = sx1 + cardW * cam.scale;
        const sy2 = sy1 + cardH * cam.scale;

        if (sx2 < -20 || sx1 > width + 20 || sy2 < -20 || sy1 > height + 20) {
          return false;
        }

        const margin = 4;
        if (
          checkCollision &&
          !isPriority &&
          overlapsScreen(sx1 - margin, sy1 - margin, sx2 + margin, sy2 + margin)
        ) {
          return false;
        }

        occupiedScreenBoxes.push({
          x1: sx1 - margin,
          y1: sy1 - margin,
          x2: sx2 + margin,
          y2: sy2 + margin,
        });
        renderedBoxes.push({ id: n.id, x1, y1, x2: x1 + cardW, y2: y1 + cardH });

        ctx.globalAlpha = dimmed ? 0.16 : 1;

        // Focus / Selected subtle outer architectural glow
        if (isPriority) {
          const glowPad = 3.5 / cam.scale;
          ctx.fillStyle = p.accentSoft;
          ctx.fillRect(x1 - glowPad, y1 - glowPad, cardW + glowPad * 2, cardH + glowPad * 2);
        }

        // Opaque crisp 0px card body (edges NEVER bleed through Arabic letters!)
        ctx.fillStyle = isPriority ? p.accent : p.hubBg;
        ctx.fillRect(x1, y1, cardW, cardH);

        // Card hairline border
        ctx.strokeStyle = isFocus
          ? p.red
          : isPriority
          ? p.accent
          : n.srsStatus === 'learning' || n.srsStatus === 'relearning'
          ? p.red
          : n.srsStatus === 'review'
          ? p.ink
          : p.nodeStroke;
        ctx.lineWidth = (isPriority || isFocus ? 1.8 : 1.0) / cam.scale;
        ctx.strokeRect(x1, y1, cardW, cardH);

        // Left/top micro status bar inside card (Kelimat signature Swiss coding)
        if (!isPriority) {
          const barW = 2.5 / cam.scale;
          if (n.srsStatus === 'learning' || n.srsStatus === 'relearning') {
            ctx.fillStyle = p.red;
            ctx.fillRect(x1, y1, barW, cardH);
          } else if (n.srsStatus === 'review') {
            ctx.fillStyle = p.ink;
            ctx.fillRect(x1, y1, barW, cardH);
          } else if (n.degree > 0) {
            ctx.fillStyle = p.accent;
            ctx.fillRect(x1, y1, barW, cardH);
          }
        }

        // Centered Arabic word INSIDE the card
        ctx.fillStyle = isPriority ? '#FFFFFF' : p.ink;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(displayLabel, n.x, n.y + 0.5 / cam.scale);
        return true;
      };

      // Step 4A: Draw the 5 Architectural Category Hubs (crisp framed Swiss plaques)
      const hubNodes = nodes.filter((n) => n.kind === 'hub');
      for (const n of hubNodes) {
        const isActive = n.id === activeId;
        const isSelected = n.id === selectedIdRef.current;
        const isNeighbor = Boolean(activeNeighbors && activeNeighbors.has(n.id));
        const dimmed = Boolean(activeId && !isActive && !isNeighbor);

        const titleScreen = Math.max(12, Math.min(15, 13));
        const countScreen = 10;
        const titleFont = titleScreen / cam.scale;
        const countFont = countScreen / cam.scale;
        ctx.font = `700 ${titleFont}px "IBM Plex Sans Arabic", "IBM Plex Sans", sans-serif`;
        const labelW = ctx.measureText(n.label).width;
        const plaqueW = Math.max(66 / cam.scale, labelW + 24 / cam.scale);
        const plaqueH = 38 / cam.scale;
        const x1 = n.x - plaqueW / 2;
        const y1 = n.y - plaqueH / 2;

        // Reserve hub plaque in screen space so word cards never cover a hub
        const sx1 = width / 2 + (x1 + cam.x) * cam.scale;
        const sy1 = height / 2 + (y1 + cam.y) * cam.scale;
        occupiedScreenBoxes.push({
          x1: sx1 - 6,
          y1: sy1 - 6,
          x2: sx1 + plaqueW * cam.scale + 6,
          y2: sy1 + plaqueH * cam.scale + 6,
        });
        renderedBoxes.push({ id: n.id, x1, y1, x2: x1 + plaqueW, y2: y1 + plaqueH });

        ctx.globalAlpha = dimmed ? 0.2 : 1;

        // Solid Gallery Plaque
        ctx.fillStyle = isActive || isSelected ? p.accent : p.hubBg;
        ctx.fillRect(x1, y1, plaqueW, plaqueH);

        // Crisp border
        ctx.strokeStyle = isActive || isSelected ? p.accent : p.ink;
        ctx.lineWidth = 1.4 / cam.scale;
        ctx.strokeRect(x1, y1, plaqueW, plaqueH);

        // Signature top 2.5px Swiss bar (Electric Blue + Signal Red tail!)
        if (!isActive && !isSelected) {
          const topBarH = 2.5 / cam.scale;
          ctx.fillStyle = p.accent;
          ctx.fillRect(x1, y1, plaqueW * 0.8, topBarH);
          ctx.fillStyle = p.red;
          ctx.fillRect(x1 + plaqueW * 0.8, y1, plaqueW * 0.2, topBarH);
        }

        // Hub Title & Count
        ctx.fillStyle = isActive || isSelected ? '#FFFFFF' : p.ink;
        ctx.font = `700 ${titleFont}px "IBM Plex Sans Arabic", "IBM Plex Sans", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(n.label, n.x, n.y - 5.5 / cam.scale);

        ctx.fillStyle = isActive || isSelected ? 'rgba(255,255,255,0.85)' : p.muted;
        ctx.font = `600 ${countFont}px "IBM Plex Mono", monospace`;
        ctx.fillText(n.sublabel || '', n.x, n.y + 9.5 / cam.scale);
      }

      // Step 4B: Sort word entries so priority/connected cards claim clear space first
      const entryNodes = nodes.filter((n) => n.kind === 'entry');
      entryNodes.sort((a, b) => {
        const rank = (n: GraphNode) => {
          if (n.id === activeId || n.id === selectedIdRef.current || n.id === focusIdRef.current) return 3;
          if (activeNeighbors && activeNeighbors.has(n.id)) return 2;
          return 1;
        };
        const rDiff = rank(b) - rank(a);
        if (rDiff !== 0) return rDiff;
        return b.degree - a.degree;
      });

      // Draw regular dots / mid-zoom cards first, then priority cards LAST (always on top!)
      const priorityEntries: GraphNode[] = [];
      const neighborEntries: GraphNode[] = [];
      const normalEntries: GraphNode[] = [];

      for (const n of entryNodes) {
        const isPriority =
          n.id === activeId || n.id === selectedIdRef.current || n.id === focusIdRef.current;
        const isNeighbor = Boolean(activeNeighbors && activeNeighbors.has(n.id));
        if (isPriority) priorityEntries.push(n);
        else if (activeId && isNeighbor) neighborEntries.push(n);
        else normalEntries.push(n);
      }

      // Reserve priority cards in occupiedScreenBoxes first so normal cards never collide with them!
      const drawDotNode = (n: GraphNode, dimmed: boolean) => {
        ctx.globalAlpha = dimmed ? 0.16 : 1;
        const r = Math.max(n.radius, 3.6 / cam.scale);
        ctx.beginPath();
        ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
        if (n.srsStatus === 'review') {
          ctx.fillStyle = p.ink;
          ctx.fill();
        } else if (n.srsStatus === 'learning' || n.srsStatus === 'relearning') {
          ctx.fillStyle = p.nodeFill;
          ctx.fill();
          ctx.strokeStyle = p.red;
          ctx.lineWidth = 1.8 / cam.scale;
          ctx.stroke();
        } else {
          ctx.fillStyle = p.nodeFill;
          ctx.fill();
          ctx.strokeStyle = n.degree > 0 ? p.accent : p.nodeStroke;
          ctx.lineWidth = 1.25 / cam.scale;
          ctx.stroke();
        }
      };

      // Reserve priority card screen rects ahead of time
      for (const n of priorityEntries) {
        const displayLabel = formatCardLabel(n.label);
        const worldFont = 16 / cam.scale;
        ctx.font = `700 ${worldFont}px "Amiri", serif`;
        const textW = ctx.measureText(displayLabel).width;
        const cardW = Math.max(36 / cam.scale, textW + 22 / cam.scale);
        const cardH = worldFont + 12 / cam.scale;
        const sx1 = width / 2 + (n.x - cardW / 2 + cam.x) * cam.scale;
        const sy1 = height / 2 + (n.y - cardH / 2 + cam.y) * cam.scale;
        occupiedScreenBoxes.push({
          x1: sx1 - 6,
          y1: sy1 - 6,
          x2: sx1 + cardW * cam.scale + 6,
          y2: sy1 + cardH * cam.scale + 6,
        });
      }

      // Draw normal entries: Swiss Card when zoomed in & space is clear, crisp dot when far out!
      for (const n of normalEntries) {
        const dimmed = Boolean(activeId);
        if (isCardZoomLevel && !dimmed) {
          const drewCard = drawSwissWordCard(n, false, false, false, true);
          if (!drewCard) drawDotNode(n, false);
        } else {
          drawDotNode(n, dimmed);
        }
      }

      // Draw active node's direct neighbors as crisp Swiss Cards!
      for (const n of neighborEntries) {
        const drewCard = drawSwissWordCard(n, false, n.id === focusIdRef.current, false, true);
        if (!drewCard) drawDotNode(n, false);
      }

      // Draw priority nodes (hovered / selected / focus) LAST on the very top layer!
      for (const n of priorityEntries) {
        drawSwissWordCard(n, true, n.id === focusIdRef.current, false, false);
      }

      renderedBoxesRef.current = renderedBoxes;
      ctx.restore();
    };

    renderNowRef.current = draw;

    const tick = () => {
      const moved = stepPhysics();
      if (moved) {
        draw();
      }
      rafId = window.requestAnimationFrame(tick);
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(container);
    rafId = window.requestAnimationFrame(tick);

    // Non-passive wheel listener for buttery, delta-normalized zoom (smooth on both trackpads & mice!)
    const onNativeWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const cam = cameraRef.current;
      const mx = e.clientX - rect.left - rect.width / 2;
      const my = e.clientY - rect.top - rect.height / 2;

      const worldXBefore = mx / cam.scale - cam.x;
      const worldYBefore = my / cam.scale - cam.y;

      // Normalize across pixel, line, and page wheel modes & clamp spikes
      let delta = e.deltaY;
      if (e.deltaMode === 1) delta *= 20;
      else if (e.deltaMode === 2) delta *= 180;
      const clamped = Math.max(-110, Math.min(110, delta));

      // Gentle exponential zoom: trackpad micro-scroll = ~1%, mouse wheel notch = ~11%
      const sensitivity = e.ctrlKey ? 0.0045 : 0.00115;
      const zoomFactor = Math.exp(-clamped * sensitivity);
      const nextScale = Math.max(0.2, Math.min(3.4, cam.scale * zoomFactor));
      cam.scale = nextScale;
      cam.x = mx / nextScale - worldXBefore;
      cam.y = my / nextScale - worldYBefore;
      renderNowRef.current();
    };
    canvas.addEventListener('wheel', onNativeWheel, { passive: false });

    return () => {
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
      canvas.removeEventListener('wheel', onNativeWheel);
    };
  }, []);

  // Pointer & Wheel Handlers (Desktop + Touch)
  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const w = screenToWorld(e.clientX, e.clientY);
    const hit = hitTestNode(w.x, w.y);
    dragRef.current = {
      mode: hit ? 'node' : 'pan',
      nodeId: hit ? hit.id : null,
      startX: e.clientX,
      startY: e.clientY,
      camStartX: cameraRef.current.x,
      camStartY: cameraRef.current.y,
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (drag.mode === 'none') {
      const w = screenToWorld(e.clientX, e.clientY);
      const hit = hitTestNode(w.x, w.y);
      const nextHover = hit ? hit.id : null;
      if (nextHover !== hoveredIdRef.current) {
        hoveredIdRef.current = nextHover;
        if (canvasRef.current) {
          canvasRef.current.style.cursor = nextHover ? 'pointer' : 'grab';
        }
        renderNowRef.current();
      }
      return;
    }

    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
      drag.moved = true;
    }

    if (drag.mode === 'pan') {
      const cam = cameraRef.current;
      cam.x = drag.camStartX + dx / cam.scale;
      cam.y = drag.camStartY + dy / cam.scale;
      renderNowRef.current();
    } else if (drag.mode === 'node' && drag.nodeId) {
      const w = screenToWorld(e.clientX, e.clientY);
      const node = nodesRef.current.find((n) => n.id === drag.nodeId);
      if (node) {
        node.x = w.x;
        node.y = w.y;
        node.vx = 0;
        node.vy = 0;
        alphaRef.current = Math.max(alphaRef.current, 0.25);
        renderNowRef.current();
      }
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!drag.moved) {
      const w = screenToWorld(e.clientX, e.clientY);
      const hit = hitTestNode(w.x, w.y);
      if (hit) {
        setSelectedNodeId(hit.id);
      } else {
        setSelectedNodeId(null);
      }
    }
    dragRef.current = {
      mode: 'none',
      nodeId: null,
      startX: 0,
      startY: 0,
      camStartX: 0,
      camStartY: 0,
      moved: false,
    };
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLCanvasElement>) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      pinchRef.current = { dist: Math.hypot(dx, dy) || 1, scale: cameraRef.current.scale };
    }
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLCanvasElement>) => {
    if (e.touches.length === 2 && pinchRef.current) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy) || 1;
      const ratio = dist / pinchRef.current.dist;
      cameraRef.current.scale = Math.max(0.2, Math.min(3.4, pinchRef.current.scale * ratio));
      renderNowRef.current();
    }
  };

  const handleTouchEnd = () => {
    pinchRef.current = null;
  };

  // Resolve selected entry or hub for the floating Pop-up Görüntüleyici
  const selectedEntry =
    selectedNodeId && !selectedNodeId.startsWith('hub:')
      ? graphData.entryById.get(selectedNodeId) || null
      : null;
  const selectedHubKind: HubKind | null =
    selectedNodeId && selectedNodeId.startsWith('hub:')
      ? (selectedNodeId.slice(4) as HubKind)
      : null;

  const selectedRelations = selectedEntry
    ? graphData.relationsByEntry.get(selectedEntry.id) || null
    : null;
  const focusEntry = focusEntryId ? graphData.entryById.get(focusEntryId) || null : null;

  const linguisticLinkCount = useMemo(
    () => graphData.links.filter((l) => l.kind !== 'skeleton').length,
    [graphData.links]
  );

  if (allEntries.length === 0) {
    return (
      <div className="border-t-2 border-t-[var(--accent)] border-x border-b border-x-[var(--border-subtle)] border-b-[var(--border-subtle)] p-12 sm:p-16 text-center bg-[var(--bg-elevated)]">
        <div dir="rtl" className="font-arabic text-4xl font-bold text-[var(--text-primary)]">
          شَبَكَةُ الْكَلِمَات
        </div>
        <p className="mt-3 font-display text-lg font-semibold text-[var(--text-primary)]">
          {t('graphEmptyTitle')}
        </p>
        <p className="mt-1.5 text-sm text-[var(--text-secondary)] max-w-md mx-auto">
          {t('graphEmptyDesc')}
        </p>
        {onCreateNew && (
          <button
            type="button"
            onClick={onCreateNew}
            className="mt-6 h-10 px-5 bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-sm font-semibold transition-colors"
          >
            {t('addFirstWord')}
          </button>
        )}
      </div>
    );
  }

  return (
    <div
      className={
        isFullscreen
          ? 'fixed inset-0 z-[35] bg-[var(--bg-app)] flex flex-col pt-safe pb-safe'
          : 'space-y-4'
      }
    >
      {/* Editorial Header & Layer Toggles */}
      <div
        className={
          isFullscreen
            ? 'px-4 sm:px-6 py-3 bg-[var(--bg-elevated)] border-b border-[var(--border-strong)] flex flex-wrap items-center justify-between gap-3 shrink-0'
            : 'flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-5 border-b border-[var(--border-strong)]'
        }
      >
        <div className={isFullscreen ? 'flex items-baseline gap-3 flex-wrap' : ''}>
          <h1
            className={
              isFullscreen
                ? 'font-display text-lg font-bold tracking-[-0.02em] leading-tight text-[var(--text-primary)]'
                : 'font-display text-2xl sm:text-[28px] font-bold tracking-[-0.025em] leading-tight text-[var(--text-primary)]'
            }
          >
            {t('graphTitle')}
          </h1>
          <p className="mt-1 text-xs sm:text-sm text-[var(--text-secondary)] font-mono-swiss">
            {t('graphSubtitle', {
              nodes: graphData.nodes.filter((n) => n.kind === 'entry').length,
              links: graphData.links.length,
            })}
            {linguisticLinkCount > 0 ? ` (${linguisticLinkCount})` : ''}
          </p>
        </div>

        {/* Layer Filter Pills + Fullscreen Toggle */}
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              {
                id: 'skeleton',
                label: t('graphLayerSkeleton'),
                active: showSkeleton,
                toggle: () => setShowSkeleton((v) => !v),
                swatch: 'bg-[var(--text-muted)]',
              },
              {
                id: 'root',
                label: t('graphLayerRoot'),
                active: showRoot,
                toggle: () => setShowRoot((v) => !v),
                swatch: 'bg-[#B47A14] dark:bg-[#D9A441]',
              },
              {
                id: 'synonym',
                label: t('graphLayerSynonym'),
                active: showSynonym,
                toggle: () => setShowSynonym((v) => !v),
                swatch: 'bg-[var(--accent)]',
              },
              {
                id: 'antonym',
                label: t('graphLayerAntonym'),
                active: showAntonym,
                toggle: () => setShowAntonym((v) => !v),
                swatch: 'bg-[var(--signal-red)]',
              },
              {
                id: 'prep',
                label: t('graphLayerPrep'),
                active: showPrep,
                toggle: () => setShowPrep((v) => !v),
                swatch: 'bg-[#0F766E] dark:bg-[#2DD4BF]',
              },
            ] as const
          ).map((layer) => (
            <button
              key={layer.id}
              type="button"
              onClick={layer.toggle}
              aria-pressed={layer.active}
              className={`h-8 px-2.5 text-xs font-medium border inline-flex items-center gap-1.5 transition-colors ${
                layer.active
                  ? 'border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-app)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <span
                className={`w-2 h-2 shrink-0 ${layer.active ? layer.swatch : 'bg-[var(--border-subtle)]'}`}
                aria-hidden="true"
              />
              {layer.label}
            </button>
          ))}

          <button
            type="button"
            onClick={() => setIsFullscreen((v) => !v)}
            className={`h-8 px-2.5 text-xs font-medium border inline-flex items-center gap-1.5 transition-colors ${
              isFullscreen
                ? 'bg-[var(--bg-ink)] text-[var(--text-on-ink)] border-[var(--border-strong)]'
                : 'border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:border-[var(--accent)] hover:text-[var(--accent-text)]'
            }`}
            title={isFullscreen ? t('graphExitFullscreen') : t('graphFullscreen')}
          >
            {isFullscreen ? (
              <Minimize2 className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <Expand className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span className="hidden sm:inline">
              {isFullscreen ? t('graphExitFullscreen') : t('graphFullscreen')}
            </span>
          </button>
        </div>
      </div>

      {/* Focused Word Banner (when jumped via "Ağda Gör" or "Komşulara Odaklan") */}
      {focusEntry && (
        <div
          className={`px-4 py-2.5 bg-[var(--bg-elevated)] border-s-2 border-s-[var(--accent)] flex flex-wrap items-center justify-between gap-2 text-xs shrink-0 ${
            isFullscreen ? 'border-b border-b-[var(--border-subtle)]' : 'border border-[var(--accent)]'
          }`}
        >
          <div className="flex items-center gap-2.5 flex-wrap">
            <span className="font-mono-swiss text-[11px] uppercase tracking-wider text-[var(--accent-text)] font-semibold">
              {t('graphFocusModeLabel')}
            </span>
            <span dir="rtl" className="font-arabic text-xl font-bold text-[var(--text-primary)]">
              {focusEntry.word}
            </span>
            <span className="text-[var(--text-secondary)]">({focusEntry.meaning})</span>
            <span className="font-mono-swiss text-[11px] px-1.5 py-0.5 bg-[var(--bg-surface)] text-[var(--text-secondary)]">
              {t('graphNeighborsCount', {
                count: Math.max(0, graphData.nodes.filter((n) => n.kind === 'entry').length - 1),
              })}
            </span>
          </div>
          <button
            type="button"
            onClick={() => onFocusEntry(null)}
            className="h-8 px-3 border border-[var(--border-strong)] bg-[var(--bg-app)] hover:bg-[var(--bg-ink)] hover:text-[var(--text-on-ink)] text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            {t('graphBackToGlobal')}
          </button>
        </div>
      )}

      {/* Interactive Constellation Stage */}
      <div
        ref={containerRef}
        className={
          isFullscreen
            ? 'relative w-full flex-1 min-h-0 bg-[var(--bg-app)] overflow-hidden select-none'
            : 'relative w-full h-[66vh] min-h-[460px] max-h-[760px] border-t-2 border-t-[var(--accent)] border-x border-b border-x-[var(--border-subtle)] border-b-[var(--border-subtle)] bg-[var(--bg-app)] overflow-hidden select-none'
        }
      >
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={() => {
            if (hoveredIdRef.current) {
              hoveredIdRef.current = null;
              renderNowRef.current();
            }
          }}
          onDoubleClick={fitCameraToNodes}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          className="block w-full h-full touch-none cursor-grab active:cursor-grabbing"
        />

        {/* Top-End Zoom & Fit Controls */}
        <div className="absolute top-3 end-3 flex flex-col border border-[var(--border-subtle)] divide-y divide-[var(--border-subtle)] bg-[var(--bg-elevated)]/95">
          <button
            type="button"
            onClick={() => handleZoomBy(1.16)}
            className="h-8 w-8 flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)] transition-colors"
            title={t('graphZoomIn')}
            aria-label={t('graphZoomIn')}
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => handleZoomBy(0.86)}
            className="h-8 w-8 flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)] transition-colors"
            title={t('graphZoomOut')}
            aria-label={t('graphZoomOut')}
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={fitCameraToNodes}
            className="h-8 w-8 flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--accent-text)] hover:bg-[var(--bg-surface)] transition-colors"
            title={t('graphResetView')}
            aria-label={t('graphResetView')}
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setIsFullscreen((v) => !v)}
            className="h-8 w-8 flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--accent-text)] hover:bg-[var(--bg-surface)] transition-colors"
            title={isFullscreen ? t('graphExitFullscreen') : t('graphFullscreen')}
            aria-label={isFullscreen ? t('graphExitFullscreen') : t('graphFullscreen')}
          >
            {isFullscreen ? (
              <Minimize2 className="w-3.5 h-3.5" />
            ) : (
              <Expand className="w-3.5 h-3.5" />
            )}
          </button>
        </div>

        {/* Subtle Bottom-Start Legend & Hint */}
        <div className="hidden sm:flex absolute bottom-3 start-3 items-center gap-3 px-3 py-1.5 bg-[var(--bg-elevated)]/92 border border-[var(--border-subtle)] font-mono-swiss text-[10px] text-[var(--text-secondary)] pointer-events-none">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[var(--text-primary)]" />
            {t('graphLegendReviewed')}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full border border-[var(--accent)] bg-[var(--bg-elevated)]" />
            {t('graphLegendNew')}
          </span>
          <span className="text-[var(--border-strong)]">|</span>
          <span>{t('graphHintDrag')}</span>
        </div>

        {/* FLOATING POP-UP INSPECTOR FOR SELECTED WORD NODE */}
        {selectedEntry && (
          <aside
            role="dialog"
            aria-label={selectedEntry.word}
            className="absolute inset-x-3 bottom-3 sm:inset-x-auto sm:end-3 sm:bottom-3 sm:w-[370px] max-h-[82%] bg-[var(--bg-elevated)] border-t-2 border-t-[var(--accent)] border-x border-b border-x-[var(--border-strong)] border-b-[var(--border-strong)] shadow-xl flex flex-col overflow-hidden z-20"
          >
            <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 font-mono-swiss text-[10px] text-[var(--text-muted)]">
                  <span>{selectedEntry.dateKey}</span>
                  <span>/</span>
                  <span>{getSRSStatusLabel(selectedEntry.srs?.status, lang)}</span>
                </div>
                <div className="mt-1 flex items-baseline justify-between gap-2">
                  <div className="text-sm font-semibold text-[var(--text-primary)] leading-snug">
                    {selectedEntry.meaning}
                  </div>
                  <div
                    dir="rtl"
                    className="font-arabic text-2xl font-bold text-[var(--accent-text)] shrink-0 leading-snug"
                  >
                    {selectedEntry.word}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedNodeId(null)}
                className="h-7 w-7 flex items-center justify-center border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] shrink-0"
                aria-label={t('detailCloseTitle')}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="p-4 overflow-y-auto space-y-3 text-xs flex-1">
              {/* Tags + Root + Forms */}
              <div className="flex flex-wrap items-center gap-1.5">
                {(selectedEntry.typeTags || []).map((tag) => (
                  <span
                    key={tag}
                    className="text-[11px] px-2 py-0.5 border border-[var(--border-subtle)] bg-[var(--bg-app)] text-[var(--text-secondary)]"
                  >
                    {tTag(tag)}
                  </span>
                ))}
                {selectedEntry.morphology?.root && (
                  <span
                    dir="rtl"
                    className="font-arabic-ui text-[11px] px-2 py-0.5 bg-[var(--bg-surface)] text-[var(--text-primary)] font-medium"
                  >
                    {selectedEntry.morphology.root}
                  </span>
                )}
              </div>

              {selectedEntry.nuance && (
                <p className="text-[var(--text-secondary)] leading-relaxed">
                  {selectedEntry.nuance}
                </p>
              )}

              {selectedEntry.morphology?.forms && (
                <div className="px-2.5 py-1.5 bg-[var(--bg-app)] border border-[var(--border-subtle)]">
                  <span className="font-mono-swiss text-[10px] text-[var(--text-muted)] block">
                    {t('formFormsLabel')}
                  </span>
                  <span dir="rtl" className="font-arabic text-base text-[var(--text-primary)]">
                    {selectedEntry.morphology.forms}
                  </span>
                </div>
              )}

              {/* Connected Neighbors (Clickable to jump right across the graph!) */}
              {selectedRelations && (
                <div className="pt-2 border-t border-[var(--border-subtle)] space-y-2">
                  <div className="font-mono-swiss text-[10px] uppercase tracking-widest text-[var(--text-secondary)] font-semibold">
                    {t('graphPopupRelations')}
                  </div>

                  {selectedRelations.synonyms.length === 0 &&
                  selectedRelations.antonyms.length === 0 &&
                  selectedRelations.sameRoot.length === 0 &&
                  selectedRelations.samePrep.length === 0 ? (
                    <div className="text-[11px] text-[var(--text-muted)]">
                      {t('graphPopupNoRelations')}
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {selectedRelations.synonyms.length > 0 && (
                        <div>
                          <div className="text-[10px] font-mono-swiss text-[var(--accent-text)] mb-1">
                            ≈ {t('graphPopupSynonyms')}
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {selectedRelations.synonyms.map((rel) => (
                              <button
                                key={rel.id}
                                type="button"
                                onClick={() => {
                                  setSelectedNodeId(rel.id);
                                  centerOnNode(rel.id);
                                }}
                                dir="rtl"
                                className="font-arabic text-sm px-2 py-0.5 border border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--text-primary)] hover:bg-[var(--accent)] hover:text-white transition-colors"
                                title={rel.meaning}
                              >
                                {rel.word}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {selectedRelations.antonyms.length > 0 && (
                        <div>
                          <div className="text-[10px] font-mono-swiss text-[var(--signal-red)] mb-1">
                            ≠ {t('graphPopupAntonyms')}
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {selectedRelations.antonyms.map((rel) => (
                              <button
                                key={rel.id}
                                type="button"
                                onClick={() => {
                                  setSelectedNodeId(rel.id);
                                  centerOnNode(rel.id);
                                }}
                                dir="rtl"
                                className="font-arabic text-sm px-2 py-0.5 border border-[var(--signal-red)]/40 bg-[var(--signal-red-soft)] text-[var(--text-primary)] hover:bg-[var(--signal-red)] hover:text-white transition-colors"
                                title={rel.meaning}
                              >
                                {rel.word}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {selectedRelations.sameRoot.length > 0 && (
                        <div>
                          <div className="text-[10px] font-mono-swiss text-[#B47A14] dark:text-[#D9A441] mb-1">
                            جذر · {t('graphPopupSameRoot')}
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {selectedRelations.sameRoot.slice(0, 10).map((rel) => (
                              <button
                                key={rel.id}
                                type="button"
                                onClick={() => {
                                  setSelectedNodeId(rel.id);
                                  centerOnNode(rel.id);
                                }}
                                dir="rtl"
                                className="font-arabic text-sm px-2 py-0.5 border border-[var(--border-subtle)] bg-[var(--bg-app)] text-[var(--text-primary)] hover:border-[var(--accent)] transition-colors"
                                title={rel.meaning}
                              >
                                {rel.word}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* First Context Preview */}
              {selectedEntry.contexts && selectedEntry.contexts.length > 0 && (
                <div className="pt-2 border-t border-[var(--border-subtle)]">
                  <div className="font-mono-swiss text-[10px] text-[var(--text-muted)] mb-1">
                    {selectedEntry.contexts[0].source.replace(/\s*\(YZ\)\s*/g, '').trim()}
                  </div>
                  <p dir="rtl" className="font-arabic text-base text-[var(--text-primary)] leading-relaxed">
                    {highlightArabicSentence(
                      selectedEntry.contexts[0].sentence,
                      selectedEntry.word,
                      selectedEntry.morphology?.forms || ''
                    ).map((seg, i) =>
                      seg.match ? (
                        <mark
                          key={i}
                          className="bg-[var(--accent)]/15 text-[var(--text-primary)] border-b border-[var(--accent)] px-0.5"
                        >
                          {seg.text}
                        </mark>
                      ) : (
                        <span key={i}>{seg.text}</span>
                      )
                    )}
                  </p>
                </div>
              )}
            </div>

            {/* Popup Action Footer */}
            <div className="px-4 py-2.5 border-t border-[var(--border-subtle)] bg-[var(--bg-app)] flex items-center gap-2">
              <button
                type="button"
                onClick={() => onOpenDetailCard(selectedEntry.id)}
                className="flex-1 h-9 px-3 bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                {t('graphOpenFullCard')}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (focusEntryId === selectedEntry.id) {
                    onFocusEntry(null);
                  } else {
                    onFocusEntry(selectedEntry.id);
                  }
                }}
                className="h-9 px-3 border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-ink)] hover:text-[var(--text-on-ink)] text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors"
              >
                <Crosshair className="w-3.5 h-3.5" aria-hidden="true" />
                {focusEntryId === selectedEntry.id
                  ? t('graphBackToGlobal')
                  : t('graphFocusNeighbors')}
              </button>
            </div>
          </aside>
        )}

        {/* FLOATING POP-UP INSPECTOR FOR SELECTED CATEGORY HUB */}
        {selectedHubKind && (
          <aside
            role="dialog"
            aria-label={t(HUB_LABEL_KEYS[selectedHubKind])}
            className="absolute inset-x-3 bottom-3 sm:inset-x-auto sm:end-3 sm:bottom-3 sm:w-[340px] max-h-[70%] bg-[var(--bg-elevated)] border-t-2 border-t-[var(--border-strong)] border-x border-b border-x-[var(--border-strong)] border-b-[var(--border-strong)] shadow-xl flex flex-col overflow-hidden z-20"
          >
            {(() => {
              const list = graphData.hubEntries.get(selectedHubKind) || [];
              const reviewedCount = list.filter((e) => e.srs?.status === 'review').length;
              return (
                <>
                  <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
                    <div>
                      <div className="font-display text-base font-bold text-[var(--text-primary)]">
                        {t(HUB_LABEL_KEYS[selectedHubKind])}
                      </div>
                      <div className="font-mono-swiss text-[11px] text-[var(--text-secondary)]">
                        {t('graphHubSummary', { count: list.length, reviewed: reviewedCount })}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedNodeId(null)}
                      className="h-7 w-7 flex items-center justify-center border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[var(--text-secondary)]"
                      aria-label={t('detailCloseTitle')}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="p-4 overflow-y-auto space-y-2">
                    <div className="font-mono-swiss text-[10px] uppercase tracking-widest text-[var(--text-muted)]">
                      {t('graphHubSampleWords')}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {list.slice(0, 32).map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            setSelectedNodeId(item.id);
                            centerOnNode(item.id);
                          }}
                          dir="rtl"
                          className="font-arabic text-base px-2.5 py-0.5 border border-[var(--border-subtle)] bg-[var(--bg-app)] hover:border-[var(--accent)] hover:text-[var(--accent-text)] transition-colors"
                          title={item.meaning}
                        >
                          {item.word}
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              );
            })()}
          </aside>
        )}
      </div>
    </div>
  );
}
