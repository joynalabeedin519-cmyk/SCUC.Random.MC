import { useEffect, useRef, useState } from 'react';

type DrawDirection = 0 | 1;

interface SavedElementStyles {
  clipPath: string;
  opacity: string;
  willChange: string;
  transform: string;
}

interface ActiveAgent {
  key: string;
  el: HTMLElement;
  original: SavedElementStyles;
  label: string;
  cursorName: string;
  color: string;
  startX: number;
  startY: number;
  direction: DrawDirection;
  bornAt: number;
}

interface AgentNodes {
  wrapper: HTMLDivElement | null;
  box: HTMLDivElement | null;
  badge: HTMLDivElement | null;
  tipH: HTMLDivElement | null;
  tipV: HTMLDivElement | null;
  anchorH: HTMLDivElement | null;
  anchorV: HTMLDivElement | null;
  cursor: HTMLDivElement | null;
}

const SWARM_AGENTS = [
  { name: 'Aria', color: '#A78BFA' }, // Pastel violet
  { name: 'Rafiq', color: '#FBBF24' }, // Warm amber
  { name: 'Nadia', color: '#67E8F9' }, // Soft cyan
  { name: 'Tanvir', color: '#FB7185' }, // Pastel rose
  { name: 'Mina', color: '#6EE7B7' }, // Soft mint
  { name: 'Sami', color: '#93C5FD' }, // Soft sky
] as const;

// True Swarm Rebuild choreography: real DOM elements & text are masked open live behind each cursor
const MOVE_IN_MS = 115;
const DRAW_MS = 470;
const HOLD_MS = 65;
const FADE_MS = 190;
const TOTAL_MS = MOVE_IN_MS + DRAW_MS + HOLD_MS + FADE_MS;
const STAGGER_MS = 45;
const ELEMENT_COOLDOWN_MS = 2800;
const MAX_CONCURRENT_DESKTOP = 6;
const MAX_CONCURRENT_MOBILE = 3;

function easeOutCubic(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - x, 3);
}

function easeInOutCubic(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function getElementLabel(el: HTMLElement): string {
  const tag = el.tagName.toLowerCase();
  if (tag === 'header') return 'Header';
  if (tag === 'footer') return 'Footer';
  if (tag === 'aside') return 'Sidebar';
  if (tag === 'h1') return 'Headline';
  if (tag === 'h2') return 'Heading';
  if (tag === 'h3') return 'Title';
  if (tag === 'p') return 'Text';
  if (tag === 'form') return 'Form';
  if (tag === 'table') return 'Table';
  if (tag === 'section') return 'Section';
  return 'Block';
}

function restoreElementStyles(el: HTMLElement, original: SavedElementStyles): void {
  if (!el) return;
  el.style.clipPath = original.clipPath;
  el.style.opacity = original.opacity;
  el.style.willChange = original.willChange;
  el.style.transform = original.transform;
}

function getCornerPair(rect: DOMRect, direction: DrawDirection) {
  const left = rect.left;
  const top = rect.top;
  const right = rect.left + rect.width;
  const bottom = rect.top + rect.height;

  if (direction === 0) {
    return { ax: left, ay: top, tx: right, ty: bottom };
  }
  return { ax: right, ay: top, tx: left, ty: bottom };
}

interface SwarmRebuildOverlayProps {
  triggerKey: string;
}

export function SwarmRebuildOverlay({ triggerKey }: SwarmRebuildOverlayProps) {
  const [agents, setAgents] = useState<ActiveAgent[]>([]);
  const agentsRef = useRef<ActiveAgent[]>([]);
  const nodesRef = useRef<Map<string, AgentNodes>>(new Map());
  const lastTriggeredRef = useRef<WeakMap<HTMLElement, number>>(new WeakMap());
  const inViewportSetRef = useRef<Set<HTMLElement>>(new Set());
  const activeElsRef = useRef<Map<HTMLElement, SavedElementStyles>>(new Map());
  const agentCounterRef = useRef<number>(0);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    agentsRef.current = agents;
  }, [agents]);

  // Real-time 60fps engine: moves each cursor AND reveals the actual DOM text/card/element
  // using synchronized clip-path inset() pixel-for-pixel behind the cursor tip.
  useEffect(() => {
    if (agents.length === 0) return;

    function tick(now: number) {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const current = agentsRef.current;
      const expiredKeys: string[] = [];

      for (const item of current) {
        const nodes = nodesRef.current.get(item.key);
        const elapsed = now - item.bornAt;

        if (!item.el.isConnected || elapsed >= TOTAL_MS) {
          expiredKeys.push(item.key);
          restoreElementStyles(item.el, item.original);
          activeElsRef.current.delete(item.el);
          if (nodes?.wrapper) nodes.wrapper.style.visibility = 'hidden';
          continue;
        }

        if (elapsed < 0) {
          // Waiting for stagger beat — keep element cleanly unrevealed so cursor visibly paints it open
          item.el.style.clipPath =
            item.direction === 0 ? 'inset(0% 100% 100% 0%)' : 'inset(0% 0% 100% 100%)';
          item.el.style.opacity = '0.01';
          if (nodes?.wrapper) nodes.wrapper.style.visibility = 'hidden';
          continue;
        }

        const rect = item.el.getBoundingClientRect();
        const offscreen =
          rect.bottom < -40 || rect.top > vh + 40 || rect.right < -40 || rect.left > vw + 40;
        if (offscreen) {
          // Never hide an element that scrolled past — let it stay revealed if past draw start
          if (elapsed > MOVE_IN_MS + DRAW_MS * 0.5) {
            item.el.style.clipPath = item.original.clipPath;
            item.el.style.opacity = item.original.opacity;
          }
          if (nodes?.wrapper) nodes.wrapper.style.visibility = 'hidden';
          continue;
        }

        if (!nodes || !nodes.wrapper) continue;
        nodes.wrapper.style.visibility = 'visible';

        const { ax, ay, tx, ty } = getCornerPair(rect, item.direction);
        let curX = ax;
        let curY = ay;
        let drawActive = false;
        let wrapperOpacity = 1;
        let guideOpacity = 0;

        if (elapsed < MOVE_IN_MS) {
          // Phase 1: Cursor flies to starting corner before building begins
          const p = easeOutCubic(elapsed / MOVE_IN_MS);
          curX = item.startX + (ax - item.startX) * p;
          curY = item.startY + (ay - item.startY) * p;
          drawActive = false;

          // Keep the actual text/element hidden behind the unstarted corner
          item.el.style.clipPath =
            item.direction === 0 ? 'inset(0% 100% 100% 0%)' : 'inset(0% 0% 100% 100%)';
          item.el.style.opacity = '0.01';
        } else if (elapsed < MOVE_IN_MS + DRAW_MS) {
          // Phase 2: Cursor sweeps diagonally — REAL DOM text & box reveal right behind the tip!
          const raw = (elapsed - MOVE_IN_MS) / DRAW_MS;
          const p = easeInOutCubic(raw);
          curX = ax + (tx - ax) * p;
          curY = ay + (ty - ay) * p;
          drawActive = true;
          guideOpacity = 0.85;

          const hiddenPct = Math.max(0, (1 - p) * 100).toFixed(2);
          // Slight horizontal lead so text lines glide in smoothly ahead of bottom edge
          const hiddenBottomPct = Math.max(0, (1 - Math.min(1, p * 1.08)) * 100).toFixed(2);
          if (item.direction === 0) {
            item.el.style.clipPath = `inset(0% ${hiddenPct}% ${hiddenBottomPct}% 0% round 8px)`;
          } else {
            item.el.style.clipPath = `inset(0% 0% ${hiddenBottomPct}% ${hiddenPct}% round 8px)`;
          }
          item.el.style.opacity = `${Math.min(1, 0.25 + p * 0.75).toFixed(3)}`;
          if (!item.original.transform) {
            const liftY = (1 - p) * 4;
            item.el.style.transform = `translate3d(0, ${liftY.toFixed(1)}px, 0)`;
          }
        } else if (elapsed < MOVE_IN_MS + DRAW_MS + HOLD_MS) {
          // Phase 3: Fully constructed — restore exact crisp real element!
          curX = tx;
          curY = ty;
          drawActive = true;
          guideOpacity = 0.45;
          item.el.style.clipPath = item.original.clipPath;
          item.el.style.opacity = item.original.opacity;
          item.el.style.transform = item.original.transform;
        } else {
          // Phase 4: Wireframe & cursor dissolve cleanly while real element stays rock-solid
          const p = easeOutCubic((elapsed - MOVE_IN_MS - DRAW_MS - HOLD_MS) / FADE_MS);
          const driftX = tx >= ax ? 16 : -16;
          const driftY = -10;
          curX = tx + driftX * p;
          curY = ty + driftY * p;
          drawActive = true;
          guideOpacity = 0.4 * (1 - p);
          wrapperOpacity = 1 - p;
          item.el.style.clipPath = item.original.clipPath;
          item.el.style.opacity = item.original.opacity;
          item.el.style.transform = item.original.transform;
        }

        nodes.wrapper.style.opacity = `${wrapperOpacity.toFixed(3)}`;

        // Wireframe outline matches the exact currently-constructed portion of the real element
        const boxEndX = elapsed < MOVE_IN_MS + DRAW_MS ? curX : tx;
        const boxEndY = elapsed < MOVE_IN_MS + DRAW_MS ? curY : ty;
        const rx = Math.round(Math.min(ax, boxEndX));
        const ry = Math.round(Math.min(ay, boxEndY));
        const rw = Math.round(Math.abs(boxEndX - ax));
        const rh = Math.round(Math.abs(boxEndY - ay));

        if (nodes.box) {
          if (drawActive && (rw > 1 || rh > 1)) {
            nodes.box.style.visibility = 'visible';
            nodes.box.style.left = `${rx}px`;
            nodes.box.style.top = `${ry}px`;
            nodes.box.style.width = `${rw}px`;
            nodes.box.style.height = `${rh}px`;
          } else {
            nodes.box.style.visibility = 'hidden';
          }
        }

        if (nodes.badge) {
          nodes.badge.textContent = `${item.label} · ${rw}×${rh}`;
          const overflowRight = rx + rw > vw - 14 ? Math.max(0, rx + rw - (vw - 8)) : 0;
          nodes.badge.style.right = `${overflowRight}px`;
          nodes.badge.style.visibility = drawActive && rw > 36 ? 'visible' : 'hidden';
        }

        // Crosshairs follow the exact cursor tip & anchor edges in real time
        if (nodes.tipH) {
          nodes.tipH.style.top = `${Math.round(curY)}px`;
          nodes.tipH.style.opacity = `${guideOpacity.toFixed(3)}`;
          nodes.tipH.style.visibility = drawActive ? 'visible' : 'hidden';
        }
        if (nodes.tipV) {
          nodes.tipV.style.left = `${Math.round(curX)}px`;
          nodes.tipV.style.opacity = `${guideOpacity.toFixed(3)}`;
          nodes.tipV.style.visibility = drawActive ? 'visible' : 'hidden';
        }
        if (nodes.anchorH) {
          nodes.anchorH.style.top = `${Math.round(ay)}px`;
          nodes.anchorH.style.opacity = `${(guideOpacity * 0.5).toFixed(3)}`;
          nodes.anchorH.style.visibility = drawActive ? 'visible' : 'hidden';
        }
        if (nodes.anchorV) {
          nodes.anchorV.style.left = `${Math.round(ax)}px`;
          nodes.anchorV.style.opacity = `${(guideOpacity * 0.5).toFixed(3)}`;
          nodes.anchorV.style.visibility = drawActive ? 'visible' : 'hidden';
        }

        if (nodes.cursor) {
          const clampedX = Math.min(vw - 14, Math.max(2, curX));
          const clampedY = Math.min(vh - 14, Math.max(2, curY));
          nodes.cursor.style.transform = `translate3d(${clampedX.toFixed(1)}px, ${clampedY.toFixed(1)}px, 0)`;
        }
      }

      if (expiredKeys.length > 0) {
        const dropSet = new Set(expiredKeys);
        expiredKeys.forEach((k) => nodesRef.current.delete(k));
        setAgents((prev) => prev.filter((a) => !dropSet.has(a.key)));
      }

      rafRef.current = window.requestAnimationFrame(tick);
    }

    rafRef.current = window.requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [agents.length > 0]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      setAgents([]);
      return;
    }

    // Restore any previously masked elements before switching route/tab
    activeElsRef.current.forEach((orig, el) => restoreElementStyles(el, orig));
    activeElsRef.current.clear();
    lastTriggeredRef.current = new WeakMap();
    inViewportSetRef.current = new Set();
    nodesRef.current.clear();
    setAgents([]);

    const isChatPage = triggerKey === 'public:chat';
    const isAdminPage = triggerKey.startsWith('admin:');

    function collectCandidates(): HTMLElement[] {
      const selector = isChatPage
        ? 'header, main > div > div > div:first-child, main > div > div > div:nth-child(2), main > div > div > div:last-child'
        : isAdminPage
          ? 'header, aside, main h2, main form, main section, main table, main .grid > div'
          : 'header, footer, main > div:first-child > div, main h1, main section > p, main section > div, #safety h2, #safety .grid > div, #faq h2, #faq .space-y-2\\.5 > div';

      return Array.from(document.querySelectorAll<HTMLElement>(selector)).filter(
        (el) => !el.closest('[data-swarm-overlay]'),
      );
    }

    function spawnForElements(elements: HTMLElement[], forceAll = false) {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const isNarrow = vw < 640;
      const limit = isNarrow ? MAX_CONCURRENT_MOBILE : MAX_CONCURRENT_DESKTOP;
      const availableSlots = Math.max(0, limit - agentsRef.current.length);
      if (availableSlots === 0 && !forceAll) return;

      const nowMs = Date.now();
      const nowPerf = performance.now();
      const pickedEls: HTMLElement[] = [];
      const toSpawn: ActiveAgent[] = [];

      for (const el of elements) {
        if (toSpawn.length >= (forceAll ? limit : availableSlots)) break;
        if (activeElsRef.current.has(el)) continue;

        const rect = el.getBoundingClientRect();
        if (
          rect.width < 72 ||
          rect.height < 22 ||
          rect.bottom <= 14 ||
          rect.top >= vh - 14 ||
          rect.right <= 8 ||
          rect.left >= vw - 8
        ) {
          continue;
        }

        const lastTime = lastTriggeredRef.current.get(el) || 0;
        if (!forceAll && nowMs - lastTime < ELEMENT_COOLDOWN_MS) continue;

        // Avoid masking both an ancestor and descendant simultaneously
        const nestsWithPicked = pickedEls.some(
          (other) => other.contains(el) || el.contains(other),
        );
        if (nestsWithPicked) continue;

        // Skip if an active animating element already contains or is inside this element
        let nestsWithActive = false;
        activeElsRef.current.forEach((_, activeEl) => {
          if (activeEl.contains(el) || el.contains(activeEl)) {
            nestsWithActive = true;
          }
        });
        if (nestsWithActive) continue;

        pickedEls.push(el);
        lastTriggeredRef.current.set(el, nowMs);

        const original: SavedElementStyles = {
          clipPath: el.style.clipPath,
          opacity: el.style.opacity,
          willChange: el.style.willChange,
          transform: el.style.transform,
        };
        activeElsRef.current.set(el, original);
        el.style.willChange = 'clip-path, opacity, transform';

        const idx = agentCounterRef.current++;
        const agent = SWARM_AGENTS[idx % SWARM_AGENTS.length];
        const direction = (idx % 2) as DrawDirection;
        const { ax, ay } = getCornerPair(rect, direction);

        // Mask the real DOM element immediately so it genuinely appears WITH the cursor
        el.style.clipPath =
          direction === 0 ? 'inset(0% 100% 100% 0%)' : 'inset(0% 0% 100% 100%)';
        el.style.opacity = '0.01';

        const startX = Math.max(
          -14,
          Math.min(vw + 14, direction === 0 ? ax - 95 : ax + 95),
        );
        const startY = Math.max(-14, Math.min(vh + 14, ay - 60));

        toSpawn.push({
          key: `${nowMs}_${idx}`,
          el,
          original,
          label: getElementLabel(el),
          cursorName: agent.name,
          color: agent.color,
          startX,
          startY,
          direction,
          bornAt: nowPerf + toSpawn.length * STAGGER_MS,
        });
      }

      if (toSpawn.length > 0) {
        setAgents((prev) => [...prev, ...toSpawn]);
      }
    }

    // Trigger promptly after route/tab renders so the real text is built live right on load
    const initRaf = window.requestAnimationFrame(() => {
      const initial = collectCandidates();
      const vh = window.innerHeight;
      initial.forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.bottom > 18 && r.top < vh - 18) {
          inViewportSetRef.current.add(el);
        }
      });
      spawnForElements(initial, true);
    });

    let scrollQueued = false;
    function handleScroll() {
      if (isChatPage || scrollQueued) return;
      scrollQueued = true;
      window.requestAnimationFrame(() => {
        scrollQueued = false;
        const vh = window.innerHeight;
        const candidates = collectCandidates();
        const newlyEntered: HTMLElement[] = [];

        for (const el of candidates) {
          const r = el.getBoundingClientRect();
          const isVisible = r.bottom > 28 && r.top < vh - 28 && r.height >= 22;
          const wasVisible = inViewportSetRef.current.has(el);

          if (isVisible && !wasVisible) {
            inViewportSetRef.current.add(el);
            newlyEntered.push(el);
          } else if (!isVisible && wasVisible) {
            inViewportSetRef.current.delete(el);
          }
        }

        if (newlyEntered.length > 0) {
          spawnForElements(newlyEntered, false);
        }
      });
    }

    window.addEventListener('scroll', handleScroll, { passive: true });
    document.addEventListener('scroll', handleScroll, { passive: true, capture: true });

    return () => {
      window.cancelAnimationFrame(initRaf);
      window.removeEventListener('scroll', handleScroll);
      document.removeEventListener('scroll', handleScroll, true);
      // Safety net: always restore every element immediately on cleanup/unmount
      activeElsRef.current.forEach((orig, el) => restoreElementStyles(el, orig));
      activeElsRef.current.clear();
    };
  }, [triggerKey]);

  if (agents.length === 0) return null;

  function setNode<K extends keyof AgentNodes>(
    key: string,
    field: K,
    node: AgentNodes[K],
  ) {
    const existing = nodesRef.current.get(key) || {
      wrapper: null,
      box: null,
      badge: null,
      tipH: null,
      tipV: null,
      anchorH: null,
      anchorV: null,
      cursor: null,
    };
    existing[field] = node;
    nodesRef.current.set(key, existing);
  }

  return (
    <div
      data-swarm-overlay="true"
      aria-hidden="true"
      className="fixed inset-0 z-[100] pointer-events-none overflow-hidden"
    >
      {agents.map((item) => (
        <div
          key={item.key}
          ref={(n) => setNode(item.key, 'wrapper', n)}
          style={{ visibility: 'hidden' }}
        >
          {/* Anchor edge guides */}
          <div
            ref={(n) => setNode(item.key, 'anchorH', n)}
            className="absolute left-0 right-0 h-px"
            style={{
              backgroundColor: `${item.color}40`,
              visibility: 'hidden',
            }}
          />
          <div
            ref={(n) => setNode(item.key, 'anchorV', n)}
            className="absolute top-0 bottom-0 w-px"
            style={{
              backgroundColor: `${item.color}40`,
              visibility: 'hidden',
            }}
          />

          {/* Live crosshairs locked directly onto the moving cursor tip */}
          <div
            ref={(n) => setNode(item.key, 'tipH', n)}
            className="absolute left-0 right-0 h-px"
            style={{
              backgroundImage: `linear-gradient(to right, transparent, ${item.color}75, transparent)`,
              visibility: 'hidden',
            }}
          />
          <div
            ref={(n) => setNode(item.key, 'tipV', n)}
            className="absolute top-0 bottom-0 w-px"
            style={{
              backgroundImage: `linear-gradient(to bottom, transparent, ${item.color}75, transparent)`,
              visibility: 'hidden',
            }}
          />

          {/* Dashed selection box surrounding the live-revealed real text/element */}
          <div
            ref={(n) => setNode(item.key, 'box', n)}
            className="absolute rounded-lg"
            style={{
              visibility: 'hidden',
              border: `1.25px dashed ${item.color}`,
              backgroundColor: `${item.color}08`,
              boxShadow: `0 0 16px -6px ${item.color}48`,
            }}
          >
            <div
              ref={(n) => setNode(item.key, 'badge', n)}
              className="absolute -bottom-[18px] right-0 px-1.5 py-[2px] rounded text-[9.5px] leading-none font-mono font-medium tabular-nums text-slate-950 shadow-sm whitespace-nowrap"
              style={{ backgroundColor: item.color, visibility: 'hidden' }}
            />

            <span
              className="absolute -top-[3px] -left-[3px] w-[5px] h-[5px] rounded-[1px] bg-white"
              style={{ border: `1px solid ${item.color}` }}
            />
            <span
              className="absolute -top-[3px] -right-[3px] w-[5px] h-[5px] rounded-[1px] bg-white"
              style={{ border: `1px solid ${item.color}` }}
            />
            <span
              className="absolute -bottom-[3px] -left-[3px] w-[5px] h-[5px] rounded-[1px] bg-white"
              style={{ border: `1px solid ${item.color}` }}
            />
            <span
              className="absolute -bottom-[3px] -right-[3px] w-[5px] h-[5px] rounded-[1px] bg-white"
              style={{ border: `1px solid ${item.color}` }}
            />
          </div>

          {/* Multiplayer cursor tip painting the real text & layout open */}
          <div
            ref={(n) => setNode(item.key, 'cursor', n)}
            className="absolute top-0 left-0 flex items-start will-change-transform"
          >
            <svg
              width="15"
              height="15"
              viewBox="0 0 16 16"
              fill="none"
              className="drop-shadow-sm shrink-0"
            >
              <path
                d="M1.2 1.2L14 6.6L8.4 8.4L6.6 14L1.2 1.2Z"
                fill={item.color}
                stroke="#0B0D14"
                strokeWidth="1.1"
                strokeLinejoin="round"
              />
            </svg>
            <span
              className="ml-0.5 mt-2.5 px-1.5 py-[2px] rounded-full text-[9.5px] leading-none font-semibold text-slate-950 shadow-sm whitespace-nowrap"
              style={{ backgroundColor: item.color }}
            >
              {item.cursorName}
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}
