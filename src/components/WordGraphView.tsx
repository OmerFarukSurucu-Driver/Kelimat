import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Simulation } from 'd3-force';
import {
  Crosshair,
  Expand,
  ExternalLink,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type { WordEntry } from '../types/kelimat';
import {
  formatMeaningsInline,
  getMatchCore,
  highlightArabicSentence,
  parseMeanings,
  stripHarakat,
} from '../utils/arabic';
import { isPredominantlyArabic } from '../utils/normalizeEntry';
import {
  createWordGraphSimulation,
  measureHubPlaque,
  measureSwissWordCard,
  type HubKind,
  type LayoutLink,
  type LayoutNode,
  type LinkKind,
} from '../utils/graphLayoutEngine';
import { getSRSStatusLabel } from '../utils/srs';
import { useI18n } from '../i18n/I18nContext';
import type { TranslationKey } from '../i18n/translations';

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
  cardFill: string;
  cardBorder: string;
  cardShadow: string;
  hubBg: string;
}

function readThemePalette(darkMode: boolean): ThemePalette {
  if (darkMode) {
    return {
      bg: '#0D0E12',
      gridDot: 'rgba(255, 255, 255, 0.05)',
      ink: '#F4F4F0',
      muted: '#8D919C',
      accent: '#4F7CFF',
      accentSoft: 'rgba(79, 124, 255, 0.24)',
      red: '#FF4554',
      rootGold: '#D9A441',
      prepTeal: '#2DD4BF',
      skeletonLine: 'rgba(255, 255, 255, 0.08)',
      cardFill: '#161820',
      cardBorder: 'rgba(244, 244, 240, 0.24)',
      cardShadow: 'rgba(0, 0, 0, 0.42)',
      hubBg: '#181B24',
    };
  }
  return {
    bg: '#FAF9F5',
    gridDot: 'rgba(15, 17, 21, 0.06)',
    ink: '#0F1115',
    muted: '#6B7280',
    accent: '#0033FF',
    accentSoft: 'rgba(0, 51, 255, 0.14)',
    red: '#E11D2E',
    rootGold: '#B47A14',
    prepTeal: '#0F766E',
    skeletonLine: 'rgba(15, 17, 21, 0.085)',
    cardFill: '#FFFFFF',
    cardBorder: 'rgba(15, 17, 21, 0.22)',
    cardShadow: 'rgba(15, 17, 21, 0.08)',
    hubBg: '#FFFFFF',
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

  // Selected node for floating Pop-up Görüntüleyici & true Cinema Fullscreen toggle
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(focusEntryId);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [mobileLayersOpen, setMobileLayersOpen] = useState(false);
  const [fontsTick, setFontsTick] = useState(0);
  const activeLayerCount =
    Number(showSkeleton) +
    Number(showRoot) +
    Number(showSynonym) +
    Number(showAntonym) +
    Number(showPrep);

  // Re-measure Amiri Arabic bounding boxes once webfont finishes loading on cold visit
  useEffect(() => {
    let active = true;
    if (typeof document !== 'undefined' && 'fonts' in document) {
      document.fonts.ready.then(() => {
        if (active) setFontsTick((v) => v + 1);
      });
    }
    return () => {
      active = false;
    };
  }, []);

  // Sync selection when jumping from Detail Card ("Ağda Gör")
  useEffect(() => {
    if (focusEntryId) {
      setSelectedNodeId(focusEntryId);
    }
  }, [focusEntryId]);

  // Allow Esc to exit cinema fullscreen cleanly
  useEffect(() => {
    if (!isFullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (document.querySelector('.z-40, .z-50')) return;
        setIsFullscreen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFullscreen]);

  const activeSourceEntries = useMemo(
    () => (focusEntryId ? allEntries : entries),
    [focusEntryId, allEntries, entries]
  );

  // Build linguistic graph & exact measured Swiss card dimensions
  const graphData = useMemo(() => {
    void fontsTick; // re-compute exact Amiri bounding boxes after webfont load
    const baseEntries = activeSourceEntries;
    if (baseEntries.length === 0) {
      return {
        nodes: [] as LayoutNode[],
        links: [] as LayoutLink[],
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

    const allLinks: LayoutLink[] = [];
    const seenEdge = new Set<string>();
    const addEdge = (a: string, b: string, kind: LinkKind, meta?: string) => {
      if (a === b) return;
      const key = a < b ? `${kind}|${a}|${b}` : `${kind}|${b}|${a}`;
      if (seenEdge.has(key)) return;
      seenEdge.add(key);
      allLinks.push({ source: a, target: b, sourceId: a, targetId: b, kind, meta });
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
          if (showRoot && (sorted.length <= 5 || i === 0 || j === i + 1)) {
            addEdge(a.id, b.id, 'root', rootKey);
          }
        }
      }
    }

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

    let visibleEntries = baseEntries;
    let visibleLinks = [...allLinks];

    if (focusEntryId && entryById.has(focusEntryId)) {
      const focusEntry = entryById.get(focusEntryId)!;
      const focusHub = classifyPrimaryHub(focusEntry);
      const keepIds = new Set<string>([focusEntryId]);

      const rel = relationsByEntry.get(focusEntryId);
      if (rel) {
        for (const n of [...rel.synonyms, ...rel.antonyms, ...rel.sameRoot, ...rel.samePrep]) {
          keepIds.add(n.id);
        }
      }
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
      if (keepIds.size <= 2) {
        const sameCluster = hubEntries.get(focusHub) || [];
        for (const peer of sameCluster.slice(0, 12)) {
          keepIds.add(peer.id);
        }
      }

      visibleEntries = baseEntries.filter((e) => keepIds.has(e.id));
      visibleLinks = allLinks.filter((l) => keepIds.has(l.sourceId) && keepIds.has(l.targetId));
    }

    const visibleHubCounts = new Map<HubKind, number>();
    for (const e of visibleEntries) {
      const hk = classifyPrimaryHub(e);
      visibleHubCounts.set(hk, (visibleHubCounts.get(hk) || 0) + 1);
    }
    const activeHubs = HUB_ORDER.filter((h) => (visibleHubCounts.get(h) || 0) > 0);

    // Generous rectangular-card-aware constellation radii so every Swiss card has room!
    const CARD_SPIRAL_STEP = 92;
    const clusterRadiusMap = new Map<HubKind, number>();
    for (const hk of activeHubs) {
      const c = visibleHubCounts.get(hk) || 1;
      clusterRadiusMap.set(hk, Math.max(175, 115 + Math.sqrt(c) * CARD_SPIRAL_STEP));
    }

    const nodes: LayoutNode[] = [];
    const hubAnchorMap = new Map<HubKind, { x: number; y: number }>();
    const totalVisible = visibleEntries.length;

    if (focusEntryId) {
      const focusRing = Math.max(360, 210 + Math.sqrt(totalVisible) * 62);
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
      const sortedBySize = [...activeHubs].sort(
        (a, b) => (visibleHubCounts.get(b) || 0) - (visibleHubCounts.get(a) || 0)
      );
      const dominantHub = sortedBySize[0];
      const dominantShare = (visibleHubCounts.get(dominantHub) || 0) / Math.max(1, totalVisible);

      if (dominantShare >= 0.42 && activeHubs.length >= 2) {
        hubAnchorMap.set(dominantHub, { x: 0, y: 0 });
        const domR = clusterRadiusMap.get(dominantHub) || 260;
        const satellites = activeHubs.filter((h) => h !== dominantHub);
        const satGap = 150;
        const satCircumferenceNeeded = satellites.reduce(
          (sum, h) => sum + (clusterRadiusMap.get(h) || 175) * 2 + satGap,
          0
        );
        const minOrbitFromPerimeter = satCircumferenceNeeded / (2 * Math.PI);

        const weights = satellites.map((h) => (clusterRadiusMap.get(h) || 175) + satGap * 0.5);
        const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;
        let cursorAngle = -Math.PI / 2;

        satellites.forEach((hk, i) => {
          const slice = (weights[i] / totalWeight) * Math.PI * 2;
          const midAngle = cursorAngle + slice / 2;
          cursorAngle += slice;
          const satR = clusterRadiusMap.get(hk) || 175;
          const orbitDist = Math.max(domR + satR + 130, minOrbitFromPerimeter);
          hubAnchorMap.set(hk, {
            x: Math.cos(midAngle) * orbitDist,
            y: Math.sin(midAngle) * orbitDist,
          });
        });
      } else {
        const gap = 155;
        const perimeterNeeded = activeHubs.reduce(
          (sum, h) => sum + (clusterRadiusMap.get(h) || 175) * 2 + gap,
          0
        );
        const ringR = Math.max(300, perimeterNeeded / (2 * Math.PI));
        const weights = activeHubs.map((h) => (clusterRadiusMap.get(h) || 175) + gap * 0.5);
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
        const hubLabel = t(HUB_LABEL_KEYS[hk]);
        const plaque = measureHubPlaque(hubLabel);
        nodes.push({
          id: `hub:${hk}`,
          kind: 'hub',
          hubKind: hk,
          label: hubLabel,
          sublabel: String(count),
          x: pos.x,
          y: pos.y,
          vx: 0,
          vy: 0,
          anchorX: pos.x,
          anchorY: pos.y,
          hubCenterX: pos.x,
          hubCenterY: pos.y,
          boxW: plaque.boxW,
          boxH: plaque.boxH,
          lines: [hubLabel],
          fontSize: 15,
          lineHeight: 20,
          opticalOffsetY: 0,
          radius: 30,
          degree: count,
        });
      }
    });

    const finalLinks: LayoutLink[] = [...visibleLinks];
    if (showSkeleton) {
      for (const e of visibleEntries) {
        const hk = classifyPrimaryHub(e);
        finalLinks.push({
          source: `hub:${hk}`,
          target: e.id,
          sourceId: `hub:${hk}`,
          targetId: e.id,
          kind: 'skeleton',
        });
      }
    }

    const adjacency = new Map<string, Set<string>>();
    const degreeMap = new Map<string, number>();
    const touchAdj = (u: string, v: string) => {
      if (!adjacency.has(u)) adjacency.set(u, new Set());
      adjacency.get(u)!.add(v);
    };
    for (const l of finalLinks) {
      touchAdj(l.sourceId, l.targetId);
      touchAdj(l.targetId, l.sourceId);
      if (l.kind !== 'skeleton') {
        degreeMap.set(l.sourceId, (degreeMap.get(l.sourceId) || 0) + 1);
        degreeMap.set(l.targetId, (degreeMap.get(l.targetId) || 0) + 1);
      }
    }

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

    // Golden-angle phyllotaxis initial slots with slightly wider horizontal aspect (1.28x)
    // to match horizontal Arabic rectangular Swiss word cards!
    const GOLDEN_ANGLE = 2.399963229728653;

    for (const hk of activeHubs) {
      const list = entriesByHubSorted.get(hk) || [];
      const hubPos = hubAnchorMap.get(hk) || { x: 0, y: 0 };

      list.forEach((e, idxInHub) => {
        const isFocusCenter = focusEntryId === e.id;
        const deg = degreeMap.get(e.id) || 0;
        const metrics = measureSwissWordCard(e.word, isFocusCenter);

        let sx: number;
        let sy: number;

        if (isFocusCenter) {
          sx = 0;
          sy = 0;
        } else if (focusEntryId) {
          const r = 135 + Math.sqrt(idxInHub + 0.5) * 86;
          const a = idxInHub * GOLDEN_ANGLE;
          sx = Math.cos(a) * r * 1.24;
          sy = Math.sin(a) * r * 0.92;
        } else {
          const r = 104 + Math.sqrt(idxInHub + 0.6) * CARD_SPIRAL_STEP;
          const a = idxInHub * GOLDEN_ANGLE;
          sx = hubPos.x + Math.cos(a) * r * 1.24;
          sy = hubPos.y + Math.sin(a) * r * 0.92;
        }

        nodes.push({
          id: e.id,
          kind: 'entry',
          hubKind: hk,
          label: e.word,
          sublabel: formatMeaningsInline(e.meaning),
          entry: e,
          x: sx,
          y: sy,
          vx: 0,
          vy: 0,
          anchorX: sx,
          anchorY: sy,
          hubCenterX: hubPos.x,
          hubCenterY: hubPos.y,
          boxW: metrics.boxW,
          boxH: metrics.boxH,
          lines: metrics.lines,
          fontSize: metrics.fontSize,
          lineHeight: metrics.lineHeight,
          opticalOffsetY: metrics.opticalOffsetY,
          radius: isFocusCenter ? 14 : Math.min(10, 5.2 + Math.sqrt(deg) * 1.4),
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
  }, [
    activeSourceEntries,
    focusEntryId,
    showSkeleton,
    showRoot,
    showSynonym,
    showAntonym,
    showPrep,
    t,
    fontsTick,
  ]);

  // Canvas, Simulation & Camera Refs
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const simRef = useRef<Simulation<LayoutNode, LayoutLink> | null>(null);
  const nodesRef = useRef<LayoutNode[]>([]);
  const linksRef = useRef<LayoutLink[]>([]);
  const adjacencyRef = useRef<Map<string, Set<string>>>(new Map());
  const cameraRef = useRef({ x: 0, y: 0, scale: 1 });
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

  const fitCameraToNodes = useCallback(() => {
    const el = containerRef.current;
    const list = nodesRef.current;
    if (!el || list.length === 0) return;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const n of list) {
      const halfW = n.boxW * 0.5;
      const halfH = n.boxH * 0.5;
      if (n.x - halfW < minX) minX = n.x - halfW;
      if (n.x + halfW > maxX) maxX = n.x + halfW;
      if (n.y - halfH < minY) minY = n.y - halfH;
      if (n.y + halfH > maxY) maxY = n.y + halfH;
    }
    const w = Math.max(320, el.clientWidth);
    const h = Math.max(360, el.clientHeight);
    // Reserve breathing room for floating top HUD
    const spanX = Math.max(260, maxX - minX + 120);
    const spanY = Math.max(260, maxY - minY + 180);
    cameraRef.current = {
      x: -(minX + maxX) / 2,
      y: -(minY + maxY) / 2 + 18,
      scale: Math.max(0.18, Math.min(1.25, Math.min(w / spanX, h / spanY))),
    };
    renderNowRef.current();
  }, []);

  // Build & pre-warm d3-force layout whenever graphData changes
  useEffect(() => {
    if (simRef.current) {
      simRef.current.stop();
      simRef.current = null;
    }

    const clonedNodes: LayoutNode[] = graphData.nodes.map((n) => ({ ...n }));
    const clonedLinks: LayoutLink[] = graphData.links.map((l) => ({
      ...l,
      source: l.sourceId,
      target: l.targetId,
    }));

    nodesRef.current = clonedNodes;
    linksRef.current = clonedLinks;
    adjacencyRef.current = graphData.adjacency;

    if (clonedNodes.length > 0) {
      simRef.current = createWordGraphSimulation(clonedNodes, clonedLinks, focusEntryId);
      fitCameraToNodes();
    } else {
      renderNowRef.current();
    }

    return () => {
      if (simRef.current) {
        simRef.current.stop();
      }
    };
  }, [graphData, focusEntryId, fitCameraToNodes]);

  // Trigger clean redraw on selection/theme change
  useEffect(() => {
    renderNowRef.current();
  }, [selectedNodeId, darkMode, lang]);

  // Refit smoothly when toggling cinema fullscreen
  useEffect(() => {
    const id = window.setTimeout(() => {
      fitCameraToNodes();
    }, 60);
    return () => window.clearTimeout(id);
  }, [isFullscreen, fitCameraToNodes]);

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

  const hitTestNode = useCallback((wx: number, wy: number): LayoutNode | null => {
    const cam = cameraRef.current;
    const list = nodesRef.current;
    const nodeById = new Map(list.map((n) => [n.id, n]));

    // 1. Exact rendered Swiss card / hub plaque hit-test (top-most drawn last!)
    const boxes = renderedBoxesRef.current;
    const boxPad = 4 / Math.max(0.35, cam.scale);
    for (let i = boxes.length - 1; i >= 0; i--) {
      const b = boxes[i];
      if (wx >= b.x1 - boxPad && wx <= b.x2 + boxPad && wy >= b.y1 - boxPad && wy <= b.y2 + boxPad) {
        const found = nodeById.get(b.id);
        if (found) return found;
      }
    }

    // 2. Fallback dot hit-test in far-zoom overview mode
    const hitPad = 12 / Math.max(0.35, cam.scale);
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

  const centerOnNode = useCallback((nodeId: string) => {
    const node = nodesRef.current.find((n) => n.id === nodeId);
    if (!node) return;
    cameraRef.current = {
      x: -node.x,
      y: -node.y,
      scale: Math.max(cameraRef.current.scale, 1.05),
    };
    renderNowRef.current();
  }, []);

  const handleZoomBy = useCallback((factor: number) => {
    const cam = cameraRef.current;
    cam.scale = Math.max(0.16, Math.min(3.2, cam.scale * factor));
    renderNowRef.current();
  }, []);

  // Main High-DPI Canvas Renderer + On-Demand Interactive d3-force Ticker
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
      height = Math.max(320, container.clientHeight);
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      draw();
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

      // 1. Drafting Paper Background
      ctx.fillStyle = p.bg;
      ctx.fillRect(0, 0, width, height);

      // 2. Subtle Swiss Micro-Grid Dots
      const gridStep = 40 * cam.scale;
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

      // World Transform
      ctx.translate(width / 2, height / 2);
      ctx.scale(cam.scale, cam.scale);
      ctx.translate(cam.x, cam.y);

      const nodeMap = new Map<string, LayoutNode>();
      for (const n of nodes) nodeMap.set(n.id, n);

      // Viewport culling bounds in world space
      const viewHalfW = width / (2 * cam.scale) + 220;
      const viewHalfH = height / (2 * cam.scale) + 220;
      const viewMinX = -cam.x - viewHalfW;
      const viewMaxX = -cam.x + viewHalfW;
      const viewMinY = -cam.y - viewHalfH;
      const viewMaxY = -cam.y + viewHalfH;

      // 3. Draw Edges
      for (const l of links) {
        const a = typeof l.source === 'string' ? nodeMap.get(l.source) : l.source;
        const b = typeof l.target === 'string' ? nodeMap.get(l.target) : l.target;
        if (!a || !b) continue;

        const touchesActive =
          !activeId || l.sourceId === activeId || l.targetId === activeId;

        if (l.kind === 'skeleton') {
          ctx.globalAlpha = activeId ? (touchesActive ? 0.5 : 0.05) : 0.55;
          ctx.strokeStyle = p.skeletonLine;
          ctx.lineWidth = (touchesActive && activeId ? 1.4 : 0.9) / Math.max(0.55, cam.scale);
          ctx.setLineDash([]);
        } else if (l.kind === 'synonym') {
          ctx.globalAlpha = activeId ? (touchesActive ? 0.95 : 0.08) : 0.68;
          ctx.strokeStyle = p.accent;
          ctx.lineWidth = (touchesActive && activeId ? 2.2 : 1.35) / Math.max(0.55, cam.scale);
          ctx.setLineDash([]);
        } else if (l.kind === 'antonym') {
          ctx.globalAlpha = activeId ? (touchesActive ? 0.95 : 0.08) : 0.72;
          ctx.strokeStyle = p.red;
          ctx.lineWidth = (touchesActive && activeId ? 2.2 : 1.35) / Math.max(0.55, cam.scale);
          ctx.setLineDash([6 / Math.max(0.55, cam.scale), 4 / Math.max(0.55, cam.scale)]);
        } else if (l.kind === 'root') {
          ctx.globalAlpha = activeId ? (touchesActive ? 0.92 : 0.07) : 0.52;
          ctx.strokeStyle = p.rootGold;
          ctx.lineWidth = (touchesActive && activeId ? 1.9 : 1.15) / Math.max(0.55, cam.scale);
          ctx.setLineDash([]);
        } else {
          ctx.globalAlpha = activeId ? (touchesActive ? 0.85 : 0.06) : 0.4;
          ctx.strokeStyle = p.prepTeal;
          ctx.lineWidth = (touchesActive && activeId ? 1.6 : 1.0) / Math.max(0.55, cam.scale);
          ctx.setLineDash([2.5 / Math.max(0.55, cam.scale), 3.5 / Math.max(0.55, cam.scale)]);
        }

        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
      ctx.setLineDash([]);

      // 4. Semantic-Zoom World-Space Swiss Cards (100% overlap-free from d3-force boxCollide!)
      const renderedBoxes: Array<{ id: string; x1: number; y1: number; x2: number; y2: number }> = [];
      const showAllCards =
        cam.scale >= 0.42 || nodes.length <= 55 || Boolean(focusIdRef.current);

      const drawSwissWordCard = (
        n: LayoutNode,
        isPriority: boolean,
        isFocus: boolean,
        dimmed: boolean,
        scaleBoost = 1
      ) => {
        const cardW = n.boxW * scaleBoost;
        const cardH = n.boxH * scaleBoost;
        const x1 = n.x - cardW / 2;
        const y1 = n.y - cardH / 2;

        if (x1 + cardW < viewMinX || x1 > viewMaxX || y1 + cardH < viewMinY || y1 > viewMaxY) {
          return;
        }

        renderedBoxes.push({ id: n.id, x1, y1, x2: x1 + cardW, y2: y1 + cardH });

        ctx.save();
        ctx.globalAlpha = dimmed ? 0.22 : 1;

        // Crisp subtle elevation shadow (keeps cards distinct above crossing edges)
        if (!dimmed) {
          ctx.fillStyle = p.cardShadow;
          const off = (isPriority ? 3.5 : 2) / Math.max(0.75, cam.scale);
          ctx.fillRect(x1 + off, y1 + off, cardW, cardH);
        }

        // Subtle electric glow for active/selected/focused card
        if (isPriority) {
          const glow = 4 / Math.max(0.7, cam.scale);
          ctx.fillStyle = p.accentSoft;
          ctx.fillRect(x1 - glow, y1 - glow, cardW + glow * 2, cardH + glow * 2);
        }

        // Opaque 0px Swiss Architectural Card Fill
        ctx.fillStyle = isPriority ? p.accent : p.cardFill;
        ctx.fillRect(x1, y1, cardW, cardH);

        // Crisp Hairline Border
        ctx.strokeStyle = isFocus
          ? p.red
          : isPriority
          ? p.accent
          : p.cardBorder;
        ctx.lineWidth = (isPriority || isFocus ? 1.8 : 1.0) / Math.max(0.65, cam.scale);
        ctx.strokeRect(x1, y1, cardW, cardH);

        // Clean 2.5px TOP Swiss Status Strip (never crowds RTL Arabic letters on left/right!)
        if (!isPriority) {
          const barH = 2.6;
          if (n.srsStatus === 'learning' || n.srsStatus === 'relearning') {
            ctx.fillStyle = p.red;
            ctx.fillRect(x1, y1, cardW, barH);
          } else if (n.srsStatus === 'review') {
            ctx.fillStyle = p.ink;
            ctx.fillRect(x1, y1, cardW, barH);
          } else if (n.degree > 0) {
            ctx.fillStyle = p.accent;
            ctx.fillRect(x1, y1, cardW, barH);
          }
        }

        // Pixel-Perfect RTL Arabic Typography (Amiri) centered optically inside card
        ctx.direction = 'rtl';
        ctx.fillStyle = isPriority ? '#FFFFFF' : p.ink;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'alphabetic';
        const drawFont = n.fontSize * scaleBoost;
        ctx.font = `${isPriority || isFocus ? '700' : '600'} ${drawFont}px "Amiri", serif`;

        const lines = n.lines;
        if (lines.length === 1) {
          ctx.fillText(lines[0], n.x, n.y + n.opticalOffsetY * scaleBoost);
        } else {
          const lh = n.lineHeight * scaleBoost;
          const totalBlockH = lh * (lines.length - 1);
          const firstLineCenterY = n.y - totalBlockH / 2 + n.opticalOffsetY * scaleBoost;
          for (let i = 0; i < lines.length; i++) {
            ctx.fillText(lines[i], n.x, firstLineCenterY + i * lh);
          }
        }

        ctx.restore();
      };

      const drawDotNode = (n: LayoutNode, dimmed: boolean) => {
        if (n.x < viewMinX || n.x > viewMaxX || n.y < viewMinY || n.y > viewMaxY) return;
        ctx.save();
        ctx.globalAlpha = dimmed ? 0.16 : 1;
        const r = Math.max(n.radius, 4.5 / Math.max(0.22, cam.scale));
        ctx.beginPath();
        ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
        if (n.srsStatus === 'review') {
          ctx.fillStyle = p.ink;
          ctx.fill();
        } else if (n.srsStatus === 'learning' || n.srsStatus === 'relearning') {
          ctx.fillStyle = p.cardFill;
          ctx.fill();
          ctx.strokeStyle = p.red;
          ctx.lineWidth = 2 / Math.max(0.35, cam.scale);
          ctx.stroke();
        } else {
          ctx.fillStyle = p.cardFill;
          ctx.fill();
          ctx.strokeStyle = n.degree > 0 ? p.accent : p.cardBorder;
          ctx.lineWidth = 1.4 / Math.max(0.35, cam.scale);
          ctx.stroke();
        }
        ctx.restore();
      };

      // Step 4A: Category Hub Plaques (always legible, gently readable even when zoomed far out!)
      const hubNodes = nodes.filter((n) => n.kind === 'hub');
      for (const n of hubNodes) {
        const isActive = n.id === activeId;
        const isSelected = n.id === selectedIdRef.current;
        const isNeighbor = Boolean(activeNeighbors && activeNeighbors.has(n.id));
        const dimmed = Boolean(activeId && !isActive && !isNeighbor);

        // Keep hubs readable at far zoom without getting huge when zoomed in
        const hubScale = cam.scale < 0.65 ? Math.min(1.65, 0.65 / Math.max(0.25, cam.scale)) : 1;
        const plaqueW = n.boxW * hubScale;
        const plaqueH = n.boxH * hubScale;
        const x1 = n.x - plaqueW / 2;
        const y1 = n.y - plaqueH / 2;

        renderedBoxes.push({ id: n.id, x1, y1, x2: x1 + plaqueW, y2: y1 + plaqueH });

        ctx.save();
        ctx.globalAlpha = dimmed ? 0.22 : 1;

        if (!dimmed) {
          ctx.fillStyle = p.cardShadow;
          ctx.fillRect(x1 + 3 * hubScale, y1 + 3 * hubScale, plaqueW, plaqueH);
        }

        ctx.fillStyle = isActive || isSelected ? p.accent : p.hubBg;
        ctx.fillRect(x1, y1, plaqueW, plaqueH);

        ctx.strokeStyle = isActive || isSelected ? p.accent : p.ink;
        ctx.lineWidth = 1.5 * hubScale;
        ctx.strokeRect(x1, y1, plaqueW, plaqueH);

        // Signature top Swiss split bar (80% Electric Blue + 20% Signal Red!)
        if (!isActive && !isSelected) {
          const topBarH = 3 * hubScale;
          ctx.fillStyle = p.accent;
          ctx.fillRect(x1, y1, plaqueW * 0.8, topBarH);
          ctx.fillStyle = p.red;
          ctx.fillRect(x1 + plaqueW * 0.8, y1, plaqueW * 0.2, topBarH);
        }

        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = isActive || isSelected ? '#FFFFFF' : p.ink;
        ctx.font = `700 ${14.5 * hubScale}px "IBM Plex Sans Arabic", "IBM Plex Sans", sans-serif`;
        ctx.fillText(n.label, n.x, n.y - 6 * hubScale);

        ctx.fillStyle = isActive || isSelected ? 'rgba(255,255,255,0.85)' : p.muted;
        ctx.font = `600 ${11 * hubScale}px "IBM Plex Mono", monospace`;
        ctx.fillText(n.sublabel || '', n.x, n.y + 11 * hubScale);
        ctx.restore();
      }

      // Step 4B: Layer Word Entries (Normal -> Connected Neighbors -> Hovered/Selected/Focused on top!)
      const entryNodes = nodes.filter((n) => n.kind === 'entry');
      const normalEntries: LayoutNode[] = [];
      const neighborEntries: LayoutNode[] = [];
      const priorityEntries: LayoutNode[] = [];

      for (const n of entryNodes) {
        const isPriority =
          n.id === activeId || n.id === selectedIdRef.current || n.id === focusIdRef.current;
        const isNeighbor = Boolean(activeNeighbors && activeNeighbors.has(n.id));
        if (isPriority) priorityEntries.push(n);
        else if (activeId && isNeighbor) neighborEntries.push(n);
        else normalEntries.push(n);
      }

      // Normal entries: STAY AS CARDS (dimmed softly when hovering another card — ZERO hover collapse!)
      for (const n of normalEntries) {
        const dimmed = Boolean(activeId);
        if (showAllCards) {
          drawSwissWordCard(n, false, false, dimmed, 1);
        } else {
          drawDotNode(n, dimmed);
        }
      }

      // Connected neighbors of active card: always crisp full-opacity Swiss cards
      const farCardBoost = !showAllCards ? Math.min(1.8, 0.72 / Math.max(0.25, cam.scale)) : 1;
      for (const n of neighborEntries) {
        drawSwissWordCard(n, false, n.id === focusIdRef.current, false, farCardBoost);
      }

      // Hovered / Selected / Focused cards on very top layer
      for (const n of priorityEntries) {
        const priorityBoost = !showAllCards
          ? Math.min(2.0, 0.82 / Math.max(0.25, cam.scale))
          : 1.06;
        drawSwissWordCard(n, true, n.id === focusIdRef.current, false, priorityBoost);
      }

      renderedBoxesRef.current = renderedBoxes;
      ctx.restore();
    };

    renderNowRef.current = draw;

    const tick = () => {
      const sim = simRef.current;
      if (sim && sim.alpha() > 0.008) {
        sim.tick();
        draw();
      }
      rafId = window.requestAnimationFrame(tick);
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(container);
    rafId = window.requestAnimationFrame(tick);

    // Non-passive silky wheel zoom anchored under cursor
    const onNativeWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const cam = cameraRef.current;
      const mx = e.clientX - rect.left - rect.width / 2;
      const my = e.clientY - rect.top - rect.height / 2;

      const worldXBefore = mx / cam.scale - cam.x;
      const worldYBefore = my / cam.scale - cam.y;

      let delta = e.deltaY;
      if (e.deltaMode === 1) delta *= 20;
      else if (e.deltaMode === 2) delta *= 180;
      const clamped = Math.max(-110, Math.min(110, delta));

      const sensitivity = e.ctrlKey ? 0.0045 : 0.00115;
      const zoomFactor = Math.exp(-clamped * sensitivity);
      const nextScale = Math.max(0.16, Math.min(3.2, cam.scale * zoomFactor));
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

  // Pointer & Touch Handlers (Smooth Pan + Live d3-force Dragging)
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
        node.fx = w.x;
        node.fy = w.y;
        if (simRef.current) {
          simRef.current.alpha(0.28);
        }
        renderNowRef.current();
      }
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (drag.mode === 'node' && drag.nodeId) {
      const node = nodesRef.current.find((n) => n.id === drag.nodeId);
      if (node && node.kind !== 'hub' && node.id !== focusIdRef.current) {
        // Keep dragged card gracefully where user dropped it if moved, letting neighbors stay clear
        if (drag.moved) {
          node.anchorX = node.x;
          node.anchorY = node.y;
        }
        node.fx = null;
        node.fy = null;
      }
    }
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
      cameraRef.current.scale = Math.max(0.16, Math.min(3.2, pinchRef.current.scale * ratio));
      renderNowRef.current();
    }
  };

  const handleTouchEnd = () => {
    pinchRef.current = null;
  };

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
      <div className="flex-1 flex items-center justify-center p-6">
        <div className="max-w-lg w-full border-t-2 border-t-[var(--accent)] border-x border-b border-x-[var(--border-subtle)] border-b-[var(--border-subtle)] p-12 sm:p-16 text-center bg-[var(--bg-elevated)]">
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
      </div>
    );
  }

  return (
    <div
      className={
        isFullscreen
          ? 'fixed inset-0 z-[35] bg-[var(--bg-app)] flex flex-col pt-safe pb-safe'
          : 'relative w-full flex-1 min-h-0 flex flex-col bg-[var(--bg-app)] overflow-hidden'
      }
    >
      {/* FULL-VIEWPORT EDGE-TO-EDGE INTERACTIVE CONSTELLATION STAGE */}
      <div
        ref={containerRef}
        className="relative w-full flex-1 min-h-0 bg-[var(--bg-app)] overflow-hidden select-none"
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

        {/* FLOATING TOP-START SWISS HUD: Title, Counts & Layer Toggles */}
        <div className="absolute top-2.5 sm:top-3 start-[max(0.75rem,var(--safe-left))] end-[calc(3.25rem+var(--safe-right))] lg:end-auto z-10 flex flex-col gap-2 pointer-events-none">
          <div className="pointer-events-auto inline-flex flex-wrap items-center gap-2 px-2.5 sm:px-3 py-1.5 lg:py-2 bg-[var(--bg-elevated)]/92 backdrop-blur-sm border border-[var(--border-strong)] shadow-sm">
            <div className="flex items-baseline gap-2 lg:gap-2.5 lg:pe-2 lg:border-e border-[var(--border-subtle)]">
              <h1 className="font-display text-sm lg:text-base font-bold tracking-[-0.02em] text-[var(--text-primary)]">
                {t('graphTitle')}
              </h1>
              <span className="font-mono-swiss text-[11px] text-[var(--text-secondary)]">
                {t('graphSubtitle', {
                  nodes: graphData.nodes.filter((n) => n.kind === 'entry').length,
                  links: graphData.links.length,
                })}
                {linguisticLinkCount > 0 ? ` (${linguisticLinkCount})` : ''}
              </span>
            </div>

            <button
              type="button"
              onClick={() => setMobileLayersOpen((v) => !v)}
              aria-expanded={mobileLayersOpen}
              className={`lg:hidden ms-auto h-7 px-2 text-[11px] font-medium border inline-flex items-center gap-1.5 transition-colors ${
                mobileLayersOpen
                  ? 'border-[var(--accent)] bg-[var(--accent)] text-white'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-app)] text-[var(--text-primary)]'
              }`}
            >
              <SlidersHorizontal className="w-3 h-3" aria-hidden="true" />
              <span>{t('graphFiltersToggle')}</span>
              <span className="font-mono-swiss text-[10px] opacity-80">{activeLayerCount}/5</span>
            </button>

            <div
              className={`${
                mobileLayersOpen ? 'flex' : 'hidden'
              } lg:flex flex-wrap items-center gap-1 pt-1.5 lg:pt-0 w-full lg:w-auto border-t lg:border-t-0 border-[var(--border-subtle)]`}
            >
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
                  className={`h-7 px-2 text-[11px] font-medium border inline-flex items-center gap-1.5 transition-colors ${
                    layer.active
                      ? 'border-[var(--border-strong)] bg-[var(--bg-app)] text-[var(--text-primary)]'
                      : 'border-[var(--border-subtle)] bg-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <span
                    className={`w-2 h-2 shrink-0 ${layer.active ? layer.swatch : 'bg-[var(--border-subtle)]'}`}
                    aria-hidden="true"
                  />
                  {layer.label}
                </button>
              ))}
            </div>
          </div>

          {/* Floating Focus Banner (when inspecting a word's neighborhood) */}
          {focusEntry && (
            <div className="pointer-events-auto px-3 py-2 bg-[var(--bg-elevated)]/95 backdrop-blur-sm border border-[var(--accent)] border-s-[3px] flex flex-wrap items-center justify-between gap-2 text-xs shadow-sm max-w-xl">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-mono-swiss text-[10px] uppercase tracking-wider text-[var(--accent-text)] font-semibold">
                  {t('graphFocusModeLabel')}
                </span>
                <span dir="rtl" className="font-arabic text-lg font-bold text-[var(--text-primary)]">
                  {focusEntry.word}
                </span>
                <span className="text-[var(--text-secondary)]">({focusEntry.meaning})</span>
                <span className="font-mono-swiss text-[10px] px-1.5 py-0.5 bg-[var(--bg-surface)] text-[var(--text-secondary)]">
                  {t('graphNeighborsCount', {
                    count: Math.max(0, graphData.nodes.filter((n) => n.kind === 'entry').length - 1),
                  })}
                </span>
              </div>
              <button
                type="button"
                onClick={() => onFocusEntry(null)}
                className="h-7 px-2.5 border border-[var(--border-strong)] bg-[var(--bg-app)] hover:bg-[var(--bg-ink)] hover:text-[var(--text-on-ink)] text-[11px] font-medium inline-flex items-center gap-1 transition-colors"
              >
                <RotateCcw className="w-3 h-3" aria-hidden="true" />
                {t('graphBackToGlobal')}
              </button>
            </div>
          )}
        </div>

        {/* FLOATING TOP-END ZOOM, FIT & CINEMA FULLSCREEN CONTROLS */}
        <div className="absolute top-2.5 sm:top-3 end-[max(0.75rem,var(--safe-right))] z-10 flex flex-col border border-[var(--border-strong)] divide-y divide-[var(--border-subtle)] bg-[var(--bg-elevated)]/92 backdrop-blur-sm shadow-sm">
          <button
            type="button"
            onClick={() => handleZoomBy(1.18)}
            className="h-8 w-8 flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)] transition-colors"
            title={t('graphZoomIn')}
            aria-label={t('graphZoomIn')}
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => handleZoomBy(0.84)}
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
            className={`h-8 w-8 flex items-center justify-center transition-colors ${
              isFullscreen
                ? 'bg-[var(--bg-ink)] text-[var(--text-on-ink)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--accent-text)] hover:bg-[var(--bg-surface)]'
            }`}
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

        {/* SUBTLE BOTTOM-START LEGEND & HINT */}
        <div className="hidden lg:flex [@media(max-height:520px)]:hidden absolute bottom-3 start-[max(0.75rem,var(--safe-left))] items-center gap-3 px-3 py-1.5 bg-[var(--bg-elevated)]/90 backdrop-blur-sm border border-[var(--border-subtle)] font-mono-swiss text-[10px] text-[var(--text-secondary)] pointer-events-none">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-[3px] bg-[var(--text-primary)]" />
            {t('graphLegendReviewed')}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-[3px] bg-[var(--accent)]" />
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
            className="absolute inset-x-3 bottom-3 sm:inset-x-auto sm:end-[max(0.75rem,var(--safe-right))] sm:bottom-3 sm:w-[340px] md:w-[370px] max-h-[62%] sm:max-h-[calc(100%-24px)] bg-[var(--bg-elevated)] border-t-2 border-t-[var(--accent)] border-x border-b border-x-[var(--border-strong)] border-b-[var(--border-strong)] shadow-xl flex flex-col overflow-hidden z-20"
          >
            <div className="px-4 py-3 [@media(max-height:520px)]:py-2 border-b border-[var(--border-subtle)] flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 font-mono-swiss text-[10px] text-[var(--text-muted)]">
                  <span>{selectedEntry.dateKey}</span>
                  <span>/</span>
                  <span>{getSRSStatusLabel(selectedEntry.srs?.status, lang)}</span>
                </div>
                <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
                  <div
                    dir="auto"
                    className={`font-semibold text-[var(--text-primary)] leading-snug min-w-0 break-words ${
                      isPredominantlyArabic(selectedEntry.meaning)
                        ? 'font-arabic-ui text-base'
                        : 'text-sm'
                    }`}
                  >
                    {formatMeaningsInline(selectedEntry.meaning)}
                  </div>
                  <div
                    dir="rtl"
                    className="font-arabic text-xl sm:text-2xl font-bold text-[var(--accent-text)] break-words leading-snug max-w-full"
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

            <div className="p-4 overflow-y-auto overscroll-contain space-y-3 text-xs flex-1">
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

              {parseMeanings(selectedEntry.meaning).length > 1 && (
                <ol className="divide-y divide-[var(--border-subtle)] border border-[var(--border-subtle)] bg-[var(--bg-app)]">
                  {parseMeanings(selectedEntry.meaning).map((m, idx) => (
                    <li key={idx} className="px-2.5 py-1.5 flex items-baseline gap-2">
                      <span className="font-mono-swiss text-[10px] font-semibold text-[var(--accent-text)] shrink-0">
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      <span
                        dir="auto"
                        className={`flex-1 text-[var(--text-primary)] ${
                          isPredominantlyArabic(m) ? 'font-arabic-ui text-sm' : 'text-xs'
                        }`}
                      >
                        {m}
                      </span>
                    </li>
                  ))}
                </ol>
              )}

              {selectedEntry.nuance && (
                <p
                  dir="auto"
                  className={`text-[var(--text-secondary)] leading-relaxed ${
                    isPredominantlyArabic(selectedEntry.nuance) ? 'font-arabic-ui text-sm' : ''
                  }`}
                >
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

            <div className="px-4 py-2.5 [@media(max-height:520px)]:py-2 border-t border-[var(--border-subtle)] bg-[var(--bg-app)] flex items-center gap-2">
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
            className="absolute inset-x-3 bottom-3 sm:inset-x-auto sm:end-[max(0.75rem,var(--safe-right))] sm:bottom-3 sm:w-[340px] max-h-[58%] sm:max-h-[calc(100%-24px)] bg-[var(--bg-elevated)] border-t-2 border-t-[var(--border-strong)] border-x border-b border-x-[var(--border-strong)] border-b-[var(--border-strong)] shadow-xl flex flex-col overflow-hidden z-20"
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
                  <div className="p-4 overflow-y-auto overscroll-contain space-y-2">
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
