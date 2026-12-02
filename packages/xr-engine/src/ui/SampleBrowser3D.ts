import * as THREE from 'three';
import { SAMPLE_CATEGORIES, type SampleCategoryId } from '@modularxr/scene-schema';
import { createTextCanvas, createTextTexture, drawText, textFont } from './TextTexture3D.js';

export type SampleBrowserCategory = 'recent' | SampleCategoryId;

export interface SampleBrowserCardData {
  id: string;
  label: string;
  packTitle: string;
  sourceUri: string;
  familyBaseUri?: string;
  category: SampleCategoryId;
  durationMs?: number;
  peaks: number[];
  builtinBank?: number;
  variantCount?: number;
  activeVariantIndex?: number;
}

export type SampleBrowserNavAction = 'prev' | 'next' | 'toggle_preview' | 'add_github' | 'close';

const CARDS_PER_PAGE = 8; // 2 cols x 4 rows
const CATEGORY_RAIL: readonly { id: SampleBrowserCategory; label: string; accent: string }[] = [
  { id: 'recent', label: '★ RECENT', accent: '#F8FAFC' },
  ...SAMPLE_CATEGORIES.map((c) => ({ id: c.id, label: c.label, accent: c.accentHex }))
];

function categoryAccent(cat: SampleCategoryId): string {
  return SAMPLE_CATEGORIES.find((c) => c.id === cat)?.accentHex ?? '#38E8DF';
}

function makeCatPillTexture(label: string, accent: string, active: boolean, hovered: boolean): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = createTextCanvas(220, 48, 0.145 / 0.032);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = active ? '#1F2A3A' : hovered ? '#1A2331' : '#11161F';
  ctx.strokeStyle = active ? accent : hovered ? '#64748B' : '#263042';
  ctx.lineWidth = active ? 5 : 3;
  ctx.beginPath();
  ctx.roundRect(4, 4, 212, 40, 8);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = accent;
  ctx.fillRect(12, 11, 6, 26);

  ctx.fillStyle = active ? '#F8FAFC' : '#CBD5E1';
  ctx.font = textFont(800, 17);
  ctx.textBaseline = 'middle';
  drawText(ctx, label, 26, 25, 182);

  return createTextTexture(canvas);
}

function makeSampleCardTexture(
  item: SampleBrowserCardData,
  hovered: boolean,
  active: boolean
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = createTextCanvas(320, 124, 0.215 / 0.080);
  const ctx = canvas.getContext('2d')!;
  const accent = categoryAccent(item.category);
  const variantCount = item.variantCount ?? 1;
  const isMultiVar = variantCount > 1;

  // Stacked-folder back layer signifier for multi-variant Strudel banks
  if (isMultiVar) {
    ctx.fillStyle = '#0D121A';
    ctx.strokeStyle = active ? '#2ED57388' : hovered ? `${accent}88` : '#334155';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(10, 10, 306, 110, 12);
    ctx.fill();
    ctx.stroke();
  }

  const cardW = isMultiVar ? 304 : 312;
  const cardH = isMultiVar ? 108 : 116;
  ctx.fillStyle = active ? '#1E2D3D' : hovered ? '#1B2433' : '#121822';
  ctx.strokeStyle = active ? '#2ED573' : hovered ? accent : '#283345';
  ctx.lineWidth = active || hovered ? 5 : 3;
  ctx.beginPath();
  ctx.roundRect(4, 4, cardW, cardH, 12);
  ctx.fill();
  ctx.stroke();

  // Category accent bar
  ctx.fillStyle = accent;
  ctx.fillRect(14, 14, 6, 36);

  // Sample name (shows :index when multi-variant bank is active or loaded)
  const activeIdx = item.activeVariantIndex ?? 0;
  const displayTitle = isMultiVar && (active || item.peaks.length > 0)
    ? `${item.label} :${activeIdx}`
    : item.label;
  ctx.fillStyle = '#F8FAFC';
  ctx.font = textFont(800, 21);
  ctx.textBaseline = 'middle';
  drawText(ctx, displayTitle, 28, 26, 178);

  // Pack / variant count badge
  ctx.fillStyle = active && isMultiVar ? '#2ED573' : accent;
  ctx.font = textFont(700, 14);
  ctx.textAlign = 'right';
  const badgeText = isMultiVar
    ? (active ? `:${activeIdx}/${variantCount} · NEXT` : `${item.packTitle} · ${variantCount} VARS`)
    : `${item.packTitle}${item.durationMs ? ` · ${item.durationMs}ms` : ''}`;
  drawText(ctx, badgeText, cardW - 8, 26, 124);
  ctx.textAlign = 'left';

  // 24-bar mini waveform silhouette (flat baseline until sample audio is actually loaded)
  const waveX = 16;
  const waveY = isMultiVar ? 82 : 86;
  const waveW = cardW - 24;
  if (item.peaks.length === 0) {
    ctx.fillStyle = hovered || active ? `${accent}88` : '#334155';
    ctx.fillRect(waveX, waveY - 1, waveW, 2);
  } else {
    const peaks = item.peaks;
    const maxBarH = 42;
    const barW = Math.max(4, Math.floor(waveW / peaks.length) - 3);
    const step = waveW / peaks.length;

    ctx.fillStyle = hovered || active ? accent : `${accent}AA`;
    for (let i = 0; i < peaks.length; i++) {
      const h = Math.max(4, Math.round(peaks[i]! * maxBarH));
      const bx = waveX + i * step;
      ctx.fillRect(bx, waveY - h * 0.5, barW, h);
    }
  }

  return createTextTexture(canvas);
}

function makeNavTexture(label: string, accent: string, hovered: boolean): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = createTextCanvas(180, 52, 0.115 / 0.034);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = hovered ? '#243044' : '#151C28';
  ctx.strokeStyle = hovered ? accent : '#334155';
  ctx.lineWidth = hovered ? 5 : 3;
  ctx.beginPath();
  ctx.roundRect(3, 3, 174, 46, 9);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#F8FAFC';
  ctx.font = textFont(800, 18);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  drawText(ctx, label, 90, 27, 162);

  return createTextTexture(canvas);
}

/**
 * XR-First 3-Column Sample Browser:
 * - Left Rail: ★ RECENT + 8 color-coded performance categories
 * - Center Grid: 2x4 sample cards with 24-bar mini waveforms
 * - Bottom Strip: PREV / NEXT / AUTO-PREVIEW / + GITHUB / CLOSE
 */
export class SampleBrowser3D {
  readonly group = new THREE.Group();
  readonly backPlate: THREE.Mesh;
  readonly categoryMeshes: THREE.Mesh[] = [];
  readonly cardMeshes: THREE.Mesh[] = [];
  readonly navMeshes: THREE.Mesh[] = [];

  private targetNodeId: string | null = null;
  private activeSourceUri: string | null = null;
  private allItems: SampleBrowserCardData[] = [];
  private recentItems: SampleBrowserCardData[] = [];
  private category: SampleBrowserCategory = 'kick';
  private page = 0;
  private autoPreview = false;
  private hoveredCategory: SampleBrowserCategory | null = null;
  private hoveredCardIdx = -1;
  private hoveredNav: SampleBrowserNavAction | null = null;
  private statusText = 'CLICK TO LOAD · RE-CLICK TO STEP :0..:N';

  private readonly headerCanvas: HTMLCanvasElement | null;
  private readonly headerTex: THREE.CanvasTexture | null;

  constructor() {
    this.group.name = 'sample_browser_3d';
    this.group.visible = false;
    this.group.renderOrder = 44;

    this.backPlate = new THREE.Mesh(
      new THREE.PlaneGeometry(0.66, 0.48),
      new THREE.MeshBasicMaterial({
        color: '#0A0E15',
        transparent: true,
        opacity: 0.96,
        side: THREE.DoubleSide,
        depthTest: false,
        depthWrite: false
      })
    );
    this.backPlate.position.set(0, -0.01, -0.004);
    this.backPlate.renderOrder = 44;
    this.group.add(this.backPlate);

    if (typeof document !== 'undefined') {
      this.headerCanvas = createTextCanvas(760, 68, 0.62 / 0.044);
      this.headerTex = createTextTexture(this.headerCanvas);
    } else {
      this.headerCanvas = null;
      this.headerTex = null;
    }

    const headerMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.62, 0.044),
      new THREE.MeshBasicMaterial({
        map: this.headerTex,
        transparent: true,
        depthTest: false,
        depthWrite: false
      })
    );
    headerMesh.position.set(0, 0.196, 0.002);
    headerMesh.renderOrder = 45;
    this.group.add(headerMesh);

    // Left Rail: 9 category pills (RECENT + 8 categories)
    CATEGORY_RAIL.forEach((cat, idx) => {
      const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(0.145, 0.032),
        new THREE.MeshBasicMaterial({
          color: '#ffffff',
          transparent: true,
          depthTest: false,
          depthWrite: false
        })
      );
      mesh.position.set(-0.242, 0.148 - idx * 0.037, 0.003);
      mesh.renderOrder = 46;
      mesh.userData = { sampleCategory: cat.id };
      this.categoryMeshes.push(mesh);
      this.group.add(mesh);
    });

    // Center Grid: 2 columns x 4 rows = 8 sample cards
    for (let i = 0; i < CARDS_PER_PAGE; i++) {
      const col = i % 2;
      const row = Math.floor(i / 2);
      const card = new THREE.Mesh(
        new THREE.PlaneGeometry(0.215, 0.080),
        new THREE.MeshBasicMaterial({
          color: '#ffffff',
          transparent: true,
          depthTest: false,
          depthWrite: false
        })
      );
      card.position.set(col === 0 ? -0.038 : 0.190, 0.122 - row * 0.088, 0.003);
      card.renderOrder = 46;
      this.cardMeshes.push(card);
      this.group.add(card);
    }

    // Bottom Strip: 5 nav/action buttons
    const navSpecs: Array<{ action: SampleBrowserNavAction; label: string; x: number; accent: string }> = [
      { action: 'prev', label: '◀ PREV', x: -0.244, accent: '#38E8DF' },
      { action: 'next', label: 'NEXT ▶', x: -0.122, accent: '#38E8DF' },
      { action: 'toggle_preview', label: 'PREVIEW: ON', x: 0.0, accent: '#2ED573' },
      { action: 'add_github', label: '+ GITHUB', x: 0.122, accent: '#FFB020' },
      { action: 'close', label: '✕ CLOSE', x: 0.244, accent: '#64748B' }
    ];
    for (const nav of navSpecs) {
      const btn = new THREE.Mesh(
        new THREE.PlaneGeometry(0.115, 0.034),
        new THREE.MeshBasicMaterial({
          color: '#ffffff',
          transparent: true,
          depthTest: false,
          depthWrite: false
        })
      );
      btn.position.set(nav.x, -0.208, 0.003);
      btn.renderOrder = 46;
      btn.userData = { sampleNavAction: nav.action, navAccent: nav.accent };
      this.navMeshes.push(btn);
      this.group.add(btn);
    }

    this.refreshAll();
  }

  get isOpen(): boolean {
    return this.group.visible;
  }

  get currentTargetNodeId(): string | null {
    return this.targetNodeId;
  }

  get isAutoPreviewEnabled(): boolean {
    return this.autoPreview;
  }

  get currentCategory(): SampleBrowserCategory {
    return this.category;
  }

  get filteredItems(): SampleBrowserCardData[] {
    if (this.category === 'recent') return this.recentItems;
    return this.allItems.filter((item) => item.category === this.category);
  }

  get pageCount(): number {
    return Math.max(1, Math.ceil(this.filteredItems.length / CARDS_PER_PAGE));
  }

  setCatalog(allItems: SampleBrowserCardData[], recentItems: SampleBrowserCardData[]): void {
    this.allItems = allItems;
    this.recentItems = recentItems;
    this.page = Math.min(this.page, this.pageCount - 1);
    this.refreshAll();
  }

  setStatusText(text: string): void {
    if (this.statusText === text) return;
    this.statusText = text;
    this.refreshHeader();
  }

  attachToPose(worldPos: THREE.Vector3, worldQuat: THREE.Quaternion): void {
    this.group.position.copy(worldPos);
    this.group.quaternion.copy(worldQuat);
  }

  openFor(nodeId: string, activeSourceUri: string | null): void {
    this.targetNodeId = nodeId;
    this.activeSourceUri = activeSourceUri;
    this.hoveredCategory = null;
    this.hoveredCardIdx = -1;
    this.hoveredNav = null;
    this.group.visible = true;
    this.refreshAll();
  }

  close(): void {
    this.group.visible = false;
    this.hoveredCategory = null;
    this.hoveredCardIdx = -1;
    this.hoveredNav = null;
  }

  setCategory(cat: SampleBrowserCategory): void {
    if (this.category === cat) return;
    this.category = cat;
    this.page = 0;
    this.hoveredCardIdx = -1;
    this.refreshAll();
  }

  stepCategory(delta: number): SampleBrowserCategory {
    const idx = CATEGORY_RAIL.findIndex((c) => c.id === this.category);
    const nextIdx = (((idx >= 0 ? idx : 0) + delta) % CATEGORY_RAIL.length + CATEGORY_RAIL.length) % CATEGORY_RAIL.length;
    const next = CATEGORY_RAIL[nextIdx]!.id;
    this.setCategory(next);
    return next;
  }

  stepPage(delta: number): void {
    const total = this.pageCount;
    this.page = (((this.page + delta) % total) + total) % total;
    this.hoveredCardIdx = -1;
    this.refreshHeader();
    this.refreshCards();
  }

  toggleAutoPreview(): boolean {
    this.autoPreview = !this.autoPreview;
    this.refreshNav();
    return this.autoPreview;
  }

  setActiveSourceUri(uri: string | null): void {
    this.activeSourceUri = uri;
    this.refreshCards();
  }

  getCategoryByObject(obj: THREE.Object3D): SampleBrowserCategory | null {
    return (obj.userData.sampleCategory as SampleBrowserCategory | undefined) ?? null;
  }

  getCardByObject(obj: THREE.Object3D): SampleBrowserCardData | null {
    const idx = obj.userData.sampleCardIndex as number | undefined;
    if (idx === undefined) return null;
    return this.filteredItems[idx] ?? null;
  }

  getNavActionByObject(obj: THREE.Object3D): SampleBrowserNavAction | null {
    return (obj.userData.sampleNavAction as SampleBrowserNavAction | undefined) ?? null;
  }

  setHoveredCategory(cat: SampleBrowserCategory | null): void {
    if (cat === this.hoveredCategory) return;
    this.hoveredCategory = cat;
    this.refreshCategories();
  }

  setHoveredCard(item: SampleBrowserCardData | null): void {
    const idx = item ? this.filteredItems.indexOf(item) : -1;
    if (idx === this.hoveredCardIdx) return;
    const prev = this.hoveredCardIdx;
    this.hoveredCardIdx = idx;
    this.refreshCards(prev);
  }

  setHoveredNav(action: SampleBrowserNavAction | null): void {
    if (action === this.hoveredNav) return;
    this.hoveredNav = action;
    this.refreshNav();
  }

  private refreshAll(): void {
    this.refreshHeader();
    this.refreshCategories();
    this.refreshCards();
    this.refreshNav();
  }

  private refreshHeader(): void {
    if (!this.headerCanvas || !this.headerTex) return;
    const ctx = this.headerCanvas.getContext('2d')!;
    ctx.clearRect(0, 0, this.headerCanvas.width, this.headerCanvas.height);

    ctx.fillStyle = '#38E8DF';
    ctx.font = textFont(800, 20);
    const title = this.targetNodeId ? `SAMPLE BROWSER · ${this.targetNodeId.toUpperCase()}` : 'SAMPLE BROWSER';
    drawText(ctx, title, 8, 22, 460);

    ctx.fillStyle = '#94A3B8';
    ctx.font = textFont(700, 16);
    drawText(ctx, this.statusText, 8, 50, 560);

    ctx.fillStyle = '#F8FAFC';
    ctx.font = textFont(800, 18);
    ctx.textAlign = 'right';
    drawText(ctx, `P.${this.page + 1}/${this.pageCount} (${this.filteredItems.length})`, 750, 34, 170);
    ctx.textAlign = 'left';

    this.headerTex.needsUpdate = true;
  }

  private refreshCategories(): void {
    CATEGORY_RAIL.forEach((cat, idx) => {
      const mesh = this.categoryMeshes[idx]!;
      const mat = mesh.material as THREE.MeshBasicMaterial;
      mat.map?.dispose();
      mat.map = makeCatPillTexture(cat.label, cat.accent, cat.id === this.category, cat.id === this.hoveredCategory);
      mat.needsUpdate = true;
    });
  }

  private isCardActive(item: SampleBrowserCardData): boolean {
    if (!this.activeSourceUri) return false;
    if (item.sourceUri === this.activeSourceUri) return true;
    if (item.familyBaseUri && this.activeSourceUri.startsWith(`${item.familyBaseUri}:`)) return true;
    return false;
  }

  private refreshCards(previousHover?: number): void {
    const list = this.filteredItems;
    const start = this.page * CARDS_PER_PAGE;
    for (let slot = 0; slot < CARDS_PER_PAGE; slot++) {
      const mesh = this.cardMeshes[slot]!;
      const idx = start + slot;
      if (previousHover !== undefined && idx !== previousHover && idx !== this.hoveredCardIdx) continue;
      const item = list[idx];
      if (!item) {
        mesh.visible = false;
        mesh.userData = {};
        continue;
      }
      mesh.visible = true;
      mesh.userData = { sampleCardIndex: idx };
      const mat = mesh.material as THREE.MeshBasicMaterial;
      mat.map?.dispose();
      mat.map = makeSampleCardTexture(item, idx === this.hoveredCardIdx, this.isCardActive(item));
      mat.needsUpdate = true;
    }
  }

  private refreshNav(): void {
    for (const btn of this.navMeshes) {
      const action = btn.userData.sampleNavAction as SampleBrowserNavAction;
      const accent = String(btn.userData.navAccent ?? '#38E8DF');
      const label =
        action === 'prev'
          ? '◀ PREV'
          : action === 'next'
            ? 'NEXT ▶'
            : action === 'toggle_preview'
              ? this.autoPreview ? 'PREVIEW: ON' : 'PREVIEW: OFF'
              : action === 'add_github'
                ? '+ GITHUB'
                : '✕ CLOSE';
      const mat = btn.material as THREE.MeshBasicMaterial;
      mat.map?.dispose();
      mat.map = makeNavTexture(label, accent, action === this.hoveredNav);
      mat.needsUpdate = true;
    }
  }

  dispose(): void {
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        const mat = obj.material as THREE.MeshBasicMaterial;
        mat.map?.dispose();
        mat.dispose();
      }
    });
    this.headerTex?.dispose();
  }
}
