import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Box,
  ChevronDown,
  ChevronUp,
  Compass,
  Edit3,
  Layers,
  Move3d,
  Plus,
} from 'lucide-react';
import { apiFetch } from '../lib/api';

export interface VoxelAula {
  id: number;
  codigo: string;
  nombre: string;
  edificio: string;
  piso: string;
  tipo: 'AULA' | 'LABORATORIO' | 'TALLER' | 'AUDITORIO' | 'VIRTUAL' | 'OTRO';
  capacidad: number | null;
  equipamiento: string | null;
  observaciones: string | null;
  activa: boolean;
  gridX: number;
  gridY: number;
  gridZ: number;
  spanX: number;
  spanZ: number;
  etiqueta: string;
}

interface Props {
  aulas: VoxelAula[];
  canEdit: boolean;
  onUpdated: () => Promise<void> | void;
  onEditAula: (aula: VoxelAula) => void;
  onNewAulaAt: (pos: { gridX: number; gridY: number; gridZ: number; piso: string; edificio: string }) => void;
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const GRID_SIZE = 6; // 6x6 celdas por piso (0..5)
const CELL_PITCH = 2.5; // Separación de centro a centro entre voxels
const GAP = 0.52; // Pasillo / separación nítida entre cajas
const BOX_HEIGHT = 1.48;
const FLOOR_PITCH = 2.75;
const MAX_FLOORS = 4; // 0=PB, 1=1° Piso, 2=2° Piso, 3=3° Piso

const TIPO_COLORS: Record<VoxelAula['tipo'], { hex: number; css: string; label: string }> = {
  AULA: { hex: 0x0d9488, css: '#0D9488', label: 'Aula común' },
  LABORATORIO: { hex: 0x2563eb, css: '#2563EB', label: 'Laboratorio' },
  TALLER: { hex: 0xd97706, css: '#D97706', label: 'Taller' },
  AUDITORIO: { hex: 0x7c3aed, css: '#7C3AED', label: 'Auditorio' },
  VIRTUAL: { hex: 0x0891b2, css: '#0891B2', label: 'Virtual' },
  OTRO: { hex: 0x475569, css: '#475569', label: 'Otro' },
};

function floorLabel(y: number): string {
  return y === 0 ? 'Planta Baja' : `${y}° Piso`;
}

function gridToWorld(gx: number, gy: number, gz: number, sx = 1, sz = 1): THREE.Vector3 {
  const half = (GRID_SIZE * CELL_PITCH) / 2;
  const cx = (gx + sx / 2) * CELL_PITCH - half;
  const cz = (gz + sz / 2) * CELL_PITCH - half;
  const cy = gy * FLOOR_PITCH + BOX_HEIGHT / 2 + 0.08;
  return new THREE.Vector3(cx, cy, cz);
}

function worldToGrid(wx: number, wz: number): { gridX: number; gridZ: number } | null {
  const half = (GRID_SIZE * CELL_PITCH) / 2;
  const gx = Math.floor((wx + half) / CELL_PITCH);
  const gz = Math.floor((wz + half) / CELL_PITCH);
  if (gx < 0 || gx >= GRID_SIZE || gz < 0 || gz >= GRID_SIZE) return null;
  return { gridX: gx, gridZ: gz };
}

function makeLabelSprite(codigo: string, nombre: string): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 160;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    // Pill oscuro legible
    ctx.fillStyle = 'rgba(15, 39, 68, 0.88)';
    const r = 24;
    ctx.beginPath();
    ctx.roundRect(16, 16, canvas.width - 32, canvas.height - 32, r);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.fillStyle = '#5EEAD4';
    ctx.font = 'bold 34px "IBM Plex Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(codigo.slice(0, 14), canvas.width / 2, 70);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = '600 30px "IBM Plex Sans", sans-serif';
    const shortName = nombre.length > 22 ? `${nombre.slice(0, 21)}…` : nombre;
    ctx.fillText(shortName, canvas.width / 2, 118);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(2.15, 0.68, 1);
  return sprite;
}

export default function AulasVoxel3DView({
  aulas,
  canEdit,
  onUpdated,
  onEditAula,
  onNewAulaAt,
  notify,
}: Props) {
  const mountRef = useRef<HTMLDivElement>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);

  const edificios = useMemo(
    () => Array.from(new Set(aulas.map((a) => a.edificio))).sort(),
    [aulas],
  );
  const [edificioFilter, setEdificioFilter] = useState<string>('ALL');
  const [activeFloor, setActiveFloor] = useState<number | 'ALL'>('ALL');
  const [selectedId, setSelectedId] = useState<number | null>(() => aulas[0]?.id ?? null);
  const [savingPos, setSavingPos] = useState(false);

  const visibleAulas = useMemo(
    () =>
      aulas.filter((a) => edificioFilter === 'ALL' || a.edificio === edificioFilter),
    [aulas, edificioFilter],
  );

  const selectedAula = useMemo(
    () => visibleAulas.find((a) => a.id === selectedId) ?? null,
    [visibleAulas, selectedId],
  );

  // Refs para acceder al estado actual desde handlers de pointer en Three.js
  const stateRef = useRef({
    visibleAulas,
    selectedAula,
    activeFloor,
    canEdit,
  });
  stateRef.current = { visibleAulas, selectedAula, activeFloor, canEdit };

  const moveAulaTo = useCallback(
    async (
      aula: VoxelAula,
      next: { gridX: number; gridY: number; gridZ: number; spanX?: number; spanZ?: number },
    ) => {
      const sx = Math.max(1, Math.min(4, next.spanX ?? aula.spanX));
      const sz = Math.max(1, Math.min(4, next.spanZ ?? aula.spanZ));
      const gx = Math.max(0, Math.min(GRID_SIZE - sx, next.gridX));
      const gy = Math.max(0, Math.min(MAX_FLOORS - 1, next.gridY));
      const gz = Math.max(0, Math.min(GRID_SIZE - sz, next.gridZ));

      setSavingPos(true);
      try {
        await apiFetch(`/api/aulas/${aula.id}/posicion`, {
          method: 'PATCH',
          body: JSON.stringify({
            gridX: gx,
            gridY: gy,
            gridZ: gz,
            spanX: sx,
            spanZ: sz,
            piso: floorLabel(gy),
          }),
        });
        notify(
          `${aula.nombre} ubicada en ${floorLabel(gy)} · celda (${gx + 1}, ${gz + 1}).`,
          'success',
        );
        await onUpdated();
      } catch (err) {
        notify(err instanceof Error ? err.message : 'No se pudo mover el aula', 'error');
      } finally {
        setSavingPos(false);
      }
    },
    [notify, onUpdated],
  );

  const moveAulaRef = useRef(moveAulaTo);
  moveAulaRef.current = moveAulaTo;

  const setCameraPreset = (preset: 'iso' | 'top' | 'front') => {
    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    if (!cam || !ctrl) return;
    const targetY = activeFloor === 'ALL' ? 2.8 : activeFloor * FLOOR_PITCH + 0.8;
    if (preset === 'iso') {
      cam.position.set(14.5, targetY + 11.5, 14.5);
    } else if (preset === 'top') {
      cam.position.set(0.01, targetY + 21, 0.01);
    } else {
      cam.position.set(0, targetY + 4.5, 19);
    }
    ctrl.target.set(0, targetY, 0);
    ctrl.update();
  };

  // Inicialización y reconstrucción limpia de la escena Three.js
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const width = container.clientWidth || 720;
    const height = container.clientHeight || 480;
    const isDark = document.documentElement.classList.contains('dark');

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(isDark ? 0x0b1623 : 0xf4f7fb);

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 150);
    camera.position.set(14.5, 13.5, 14.5);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI / 2 - 0.04;
    controls.minDistance = 7;
    controls.maxDistance = 40;
    controls.target.set(0, 2.5, 0);
    controls.update();
    controlsRef.current = controls;

    // Iluminación arquitectónica cálida + relleno frío
    const hemi = new THREE.HemisphereLight(0xffffff, isDark ? 0x1e293b : 0xcbd5e1, 0.9);
    scene.add(hemi);

    const dir = new THREE.DirectionalLight(0xffffff, 0.95);
    dir.position.set(14, 24, 12);
    dir.castShadow = true;
    dir.shadow.mapSize.width = 1024;
    dir.shadow.mapSize.height = 1024;
    dir.shadow.camera.near = 2;
    dir.shadow.camera.far = 60;
    const d = 14;
    dir.shadow.camera.left = -d;
    dir.shadow.camera.right = d;
    dir.shadow.camera.top = d;
    dir.shadow.camera.bottom = -d;
    scene.add(dir);

    const totalSpan = GRID_SIZE * CELL_PITCH;
    const floorHitPlanes: THREE.Mesh[] = [];

    // Construir losas y grillas 3D por piso
    for (let y = 0; y < MAX_FLOORS; y++) {
      const isFocusedFloor = activeFloor === 'ALL' || activeFloor === y;
      const slabGeo = new THREE.BoxGeometry(totalSpan + 0.6, 0.12, totalSpan + 0.6);
      const slabMat = new THREE.MeshStandardMaterial({
        color: isDark ? 0x13243a : 0xe2e8f0,
        transparent: true,
        opacity: y === 0 ? 0.92 : isFocusedFloor ? 0.34 : 0.08,
        roughness: 0.85,
      });
      const slab = new THREE.Mesh(slabGeo, slabMat);
      slab.position.set(0, y * FLOOR_PITCH - 0.06, 0);
      slab.receiveShadow = true;
      slab.userData = { floorY: y, isFloorPlane: true };
      scene.add(slab);
      if (isFocusedFloor) floorHitPlanes.push(slab);

      const grid = new THREE.GridHelper(
        totalSpan,
        GRID_SIZE,
        isFocusedFloor ? 0x0d9488 : 0x64748b,
        isDark ? 0x263c57 : 0x94a3b8,
      );
      grid.position.set(0, y * FLOOR_PITCH + 0.01, 0);
      const gridMats = Array.isArray(grid.material) ? grid.material : [grid.material];
      gridMats.forEach((m) => {
        m.transparent = true;
        m.opacity = isFocusedFloor ? 0.5 : 0.12;
      });
      scene.add(grid);
    }

    // Construir cajas voxel con esquinas redondeadas separadas entre sí
    const aulaMeshes: THREE.Mesh[] = [];
    for (const aula of visibleAulas) {
      const isSameFloor = activeFloor === 'ALL' || activeFloor === aula.gridY;
      const isSelected = aula.id === selectedId;
      const bw = aula.spanX * CELL_PITCH - GAP;
      const bd = aula.spanZ * CELL_PITCH - GAP;
      const bh = BOX_HEIGHT;

      const geo = new RoundedBoxGeometry(bw, bh, bd, 4, 0.24);
      const baseColor = TIPO_COLORS[aula.tipo]?.hex ?? 0x0d9488;
      const mat = new THREE.MeshStandardMaterial({
        color: baseColor,
        roughness: 0.32,
        metalness: 0.06,
        emissive: isSelected ? baseColor : 0x000000,
        emissiveIntensity: isSelected ? 0.28 : 0,
        transparent: !isSameFloor || !aula.activa,
        opacity: !aula.activa ? 0.35 : isSameFloor ? 1 : 0.18,
      });

      const mesh = new THREE.Mesh(geo, mat);
      const pos = gridToWorld(aula.gridX, aula.gridY, aula.gridZ, aula.spanX, aula.spanZ);
      mesh.position.copy(pos);
      if (isSelected) mesh.position.y += 0.16;
      mesh.castShadow = isSameFloor;
      mesh.receiveShadow = true;
      mesh.userData = { aulaId: aula.id };
      scene.add(mesh);
      aulaMeshes.push(mesh);

      // Anillo/borde inferior luminoso en la seleccionada
      if (isSelected) {
        const ringGeo = new RoundedBoxGeometry(bw + 0.16, 0.1, bd + 0.16, 3, 0.05);
        const ringMat = new THREE.MeshBasicMaterial({ color: 0x2dd4bf });
        const ring = new THREE.Mesh(ringGeo, ringMat);
        ring.position.set(pos.x, aula.gridY * FLOOR_PITCH + 0.05, pos.z);
        scene.add(ring);
      }

      if (isSameFloor) {
        const sprite = makeLabelSprite(aula.codigo, aula.nombre);
        sprite.position.set(pos.x, mesh.position.y + bh / 2 + 0.45, pos.z);
        scene.add(sprite);
      }
    }

    // Preview fantasma para snap en grilla 3D al pasar el cursor
    const ghostGeo = new RoundedBoxGeometry(CELL_PITCH - GAP, BOX_HEIGHT, CELL_PITCH - GAP, 4, 0.22);
    const ghostMat = new THREE.MeshStandardMaterial({
      color: 0x2dd4bf,
      transparent: true,
      opacity: 0.35,
      wireframe: false,
    });
    const ghostMesh = new THREE.Mesh(ghostGeo, ghostMat);
    ghostMesh.visible = false;
    scene.add(ghostMesh);

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let pointerDownPos = { x: 0, y: 0 };

    const getPointerNdc = (ev: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
    };

    const onPointerMove = (ev: PointerEvent) => {
      const { selectedAula: sel, canEdit: editable, activeFloor: floorF } = stateRef.current;
      if (!editable || !sel) {
        ghostMesh.visible = false;
        return;
      }
      getPointerNdc(ev);
      raycaster.setFromCamera(pointer, camera);
      const targetPlanes =
        floorF === 'ALL'
          ? floorHitPlanes.filter((p) => p.userData.floorY === sel.gridY)
          : floorHitPlanes;
      const hits = raycaster.intersectObjects(targetPlanes, false);
      if (hits.length > 0) {
        const pt = hits[0].point;
        const cell = worldToGrid(pt.x, pt.z);
        const fy = Number(hits[0].object.userData.floorY ?? sel.gridY);
        if (cell) {
          const clampedX = Math.min(GRID_SIZE - sel.spanX, cell.gridX);
          const clampedZ = Math.min(GRID_SIZE - sel.spanZ, cell.gridZ);
          const world = gridToWorld(clampedX, fy, clampedZ, sel.spanX, sel.spanZ);
          ghostMesh.scale.set(sel.spanX, 1, sel.spanZ);
          ghostMesh.position.copy(world);
          ghostMesh.visible = true;
          renderer.domElement.style.cursor = 'pointer';
          return;
        }
      }
      ghostMesh.visible = false;
      renderer.domElement.style.cursor = 'grab';
    };

    const onPointerDown = (ev: PointerEvent) => {
      pointerDownPos = { x: ev.clientX, y: ev.clientY };
    };

    const onPointerUp = (ev: PointerEvent) => {
      const dist = Math.hypot(ev.clientX - pointerDownPos.x, ev.clientY - pointerDownPos.y);
      if (dist > 6) return; // Fue orbit drag, no clic

      getPointerNdc(ev);
      raycaster.setFromCamera(pointer, camera);

      // 1. Primero probar clic sobre una caja de aula
      const hitAulas = raycaster.intersectObjects(aulaMeshes, false);
      if (hitAulas.length > 0) {
        const clickedId = Number(hitAulas[0].object.userData.aulaId);
        if (Number.isFinite(clickedId)) {
          setSelectedId(clickedId);
          return;
        }
      }

      // 2. Si hay un aula seleccionada y canEdit, clic sobre celda libre hace snap 3D!
      const { selectedAula: sel, canEdit: editable, activeFloor: floorF } = stateRef.current;
      if (editable && sel) {
        const targetPlanes =
          floorF === 'ALL'
            ? floorHitPlanes.filter((p) => p.userData.floorY === sel.gridY)
            : floorHitPlanes;
        const hitFloors = raycaster.intersectObjects(targetPlanes, false);
        if (hitFloors.length > 0) {
          const pt = hitFloors[0].point;
          const cell = worldToGrid(pt.x, pt.z);
          const fy = Number(hitFloors[0].object.userData.floorY ?? sel.gridY);
          if (cell) {
            void moveAulaRef.current(sel, { gridX: cell.gridX, gridY: fy, gridZ: cell.gridZ });
          }
        }
      }
    };

    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    const onResize = () => {
      if (!container) return;
      const w = container.clientWidth || 720;
      const h = container.clientHeight || 480;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', onResize);

    let rafId = 0;
    const animate = () => {
      rafId = window.requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      controls.dispose();
      scene.traverse((obj) => {
        if ((obj as THREE.Mesh).geometry) (obj as THREE.Mesh).geometry.dispose();
        const m = (obj as THREE.Mesh).material;
        if (Array.isArray(m)) m.forEach((x) => x.dispose());
        else if (m) m.dispose();
      });
      renderer.dispose();
    };
  }, [visibleAulas, activeFloor, selectedId]);

  return (
    <div className="space-y-4">
      {/* Barra superior: Filtro Edificio, Pisos y Cámaras */}
      <div className="siga-card flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--text)]">
            <Box className="h-4 w-4 text-[var(--accent)]" />
            <span>Voxel Space 3D</span>
          </div>

          <select
            value={edificioFilter}
            onChange={(e) => setEdificioFilter(e.target.value)}
            className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-xs font-semibold"
          >
            <option value="ALL">Todos los edificios ({aulas.length})</option>
            {edificios.map((ed) => (
              <option key={ed} value={ed}>
                {ed}
              </option>
            ))}
          </select>

          <div className="inline-flex rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] p-0.5 text-[11px] font-bold">
            <button
              type="button"
              onClick={() => setActiveFloor('ALL')}
              className={`rounded-lg px-2.5 py-1 ${
                activeFloor === 'ALL'
                  ? 'bg-[#0F2744] text-white dark:bg-[#0D9488]'
                  : 'text-[var(--text-muted)]'
              }`}
            >
              Todos los pisos
            </button>
            {[0, 1, 2, 3].map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setActiveFloor(f)}
                className={`rounded-lg px-2.5 py-1 ${
                  activeFloor === f
                    ? 'bg-[#0F2744] text-white dark:bg-[#0D9488]'
                    : 'text-[var(--text-muted)]'
                }`}
              >
                {f === 0 ? 'PB' : `${f}° Piso`}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setCameraPreset('iso')}
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-[11px] font-semibold hover:bg-[var(--bg-subtle)]"
          >
            <Compass className="h-3.5 w-3.5" /> Isométrica
          </button>
          <button
            type="button"
            onClick={() => setCameraPreset('top')}
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-[11px] font-semibold hover:bg-[var(--bg-subtle)]"
          >
            <Layers className="h-3.5 w-3.5" /> Planta
          </button>
          <button
            type="button"
            onClick={() => setCameraPreset('front')}
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-[11px] font-semibold hover:bg-[var(--bg-subtle)]"
          >
            Frente
          </button>
          {canEdit && (
            <button
              type="button"
              onClick={() => {
                const targetY = activeFloor === 'ALL' ? 0 : activeFloor;
                onNewAulaAt({
                  gridX: 0,
                  gridY: targetY,
                  gridZ: 0,
                  piso: floorLabel(targetY),
                  edificio: edificioFilter === 'ALL' ? 'Sede Central' : edificioFilter,
                });
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-[#0F2744] px-3 py-1.5 text-[11px] font-bold text-white dark:bg-[#0D9488]"
            >
              <Plus className="h-3.5 w-3.5" /> Nueva Aula
            </button>
          )}
        </div>
      </div>

      {/* Escena Three.js + Panel lateral de Snap 3D */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="siga-card relative overflow-hidden lg:col-span-8">
          <div ref={mountRef} className="h-[440px] w-full sm:h-[520px]" />
          <div className="pointer-events-none absolute bottom-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2">
            <span className="rounded-full bg-[#0F2744]/85 px-3 py-1 text-[11px] font-medium text-white backdrop-blur">
              {canEdit && selectedAula
                ? `Arrastrá para rotar · Clic en cualquier celda de ${floorLabel(activeFloor === 'ALL' ? selectedAula.gridY : activeFloor)} para mover "${selectedAula.codigo}" con snap`
                : 'Arrastrá para rotar · Rueda para zoom · Clic en un aula para ver detalle'}
            </span>
            <div className="flex flex-wrap gap-1.5 rounded-full bg-[#0F2744]/85 px-3 py-1 text-[11px] text-white backdrop-blur">
              {Object.entries(TIPO_COLORS)
                .slice(0, 4)
                .map(([k, v]) => (
                  <span key={k} className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: v.css }} />
                    {v.label}
                  </span>
                ))}
            </div>
          </div>
        </div>

        {/* Panel de inspección y posicionamiento 3D */}
        <div className="siga-card flex flex-col justify-between space-y-4 p-4 lg:col-span-4">
          {selectedAula ? (
            <>
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="font-mono text-[11px] font-bold text-[var(--accent)]">
                      {selectedAula.codigo} · {selectedAula.edificio}
                    </span>
                    <h4 className="font-display text-lg font-bold text-[var(--text)]">
                      {selectedAula.nombre}
                    </h4>
                    <p className="text-xs text-[var(--text-muted)]">
                      {floorLabel(selectedAula.gridY)} · Celda ({selectedAula.gridX + 1}, {selectedAula.gridZ + 1}) · Tamaño {selectedAula.spanX}×{selectedAula.spanZ}
                    </p>
                  </div>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => onEditAula(selectedAula)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-[11px] font-semibold hover:bg-[var(--bg-subtle)]"
                    >
                      <Edit3 className="h-3.5 w-3.5" /> Editar
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)]/40 p-2.5">
                    <p className="text-[11px] text-[var(--text-muted)]">Tipo</p>
                    <p className="font-semibold">{TIPO_COLORS[selectedAula.tipo]?.label ?? selectedAula.tipo}</p>
                  </div>
                  <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)]/40 p-2.5">
                    <p className="text-[11px] text-[var(--text-muted)]">Capacidad</p>
                    <p className="font-mono font-bold">{selectedAula.capacidad ?? '—'} pers.</p>
                  </div>
                </div>

                {selectedAula.equipamiento && (
                  <p className="rounded-xl border border-[var(--border)] p-2.5 text-xs text-[var(--text-muted)]">
                    <strong className="text-[var(--text)]">Equipamiento:</strong> {selectedAula.equipamiento}
                  </p>
                )}

                {canEdit && (
                  <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)]/40 p-3">
                    <div className="flex items-center justify-between text-xs font-bold">
                      <span className="inline-flex items-center gap-1.5">
                        <Move3d className="h-4 w-4 text-[var(--accent)]" /> Snap en Grilla 3D
                      </span>
                      {savingPos && <span className="font-mono text-[11px] text-[var(--accent)]">Guardando...</span>}
                    </div>

                    {/* Cruceta X/Z + Subir/Bajar Piso */}
                    <div className="flex items-center justify-between gap-3">
                      <div className="grid grid-cols-3 gap-1">
                        <div />
                        <button
                          type="button"
                          disabled={savingPos || selectedAula.gridZ <= 0}
                          onClick={() =>
                            void moveAulaTo(selectedAula, {
                              gridX: selectedAula.gridX,
                              gridY: selectedAula.gridY,
                              gridZ: selectedAula.gridZ - 1,
                            })
                          }
                          className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface)] hover:border-[var(--accent)] disabled:opacity-35"
                          title="Mover hacia atrás (Z-)"
                        >
                          <ArrowUp className="h-4 w-4" />
                        </button>
                        <div />
                        <button
                          type="button"
                          disabled={savingPos || selectedAula.gridX <= 0}
                          onClick={() =>
                            void moveAulaTo(selectedAula, {
                              gridX: selectedAula.gridX - 1,
                              gridY: selectedAula.gridY,
                              gridZ: selectedAula.gridZ,
                            })
                          }
                          className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface)] hover:border-[var(--accent)] disabled:opacity-35"
                          title="Mover izquierda (X-)"
                        >
                          <ArrowLeft className="h-4 w-4" />
                        </button>
                        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--accent-soft)] font-mono text-[11px] font-bold text-[var(--accent)]">
                          XZ
                        </div>
                        <button
                          type="button"
                          disabled={savingPos || selectedAula.gridX + selectedAula.spanX >= GRID_SIZE}
                          onClick={() =>
                            void moveAulaTo(selectedAula, {
                              gridX: selectedAula.gridX + 1,
                              gridY: selectedAula.gridY,
                              gridZ: selectedAula.gridZ,
                            })
                          }
                          className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface)] hover:border-[var(--accent)] disabled:opacity-35"
                          title="Mover derecha (X+)"
                        >
                          <ArrowRight className="h-4 w-4" />
                        </button>
                        <div />
                        <button
                          type="button"
                          disabled={savingPos || selectedAula.gridZ + selectedAula.spanZ >= GRID_SIZE}
                          onClick={() =>
                            void moveAulaTo(selectedAula, {
                              gridX: selectedAula.gridX,
                              gridY: selectedAula.gridY,
                              gridZ: selectedAula.gridZ + 1,
                            })
                          }
                          className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface)] hover:border-[var(--accent)] disabled:opacity-35"
                          title="Mover adelante (Z+)"
                        >
                          <ArrowDown className="h-4 w-4" />
                        </button>
                        <div />
                      </div>

                      <div className="flex flex-1 flex-col gap-1.5">
                        <button
                          type="button"
                          disabled={savingPos || selectedAula.gridY >= MAX_FLOORS - 1}
                          onClick={() =>
                            void moveAulaTo(selectedAula, {
                              gridX: selectedAula.gridX,
                              gridY: selectedAula.gridY + 1,
                              gridZ: selectedAula.gridZ,
                            })
                          }
                          className="inline-flex items-center justify-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 text-xs font-semibold hover:border-[var(--accent)] disabled:opacity-35"
                        >
                          <ChevronUp className="h-4 w-4" /> Subir Piso
                        </button>
                        <button
                          type="button"
                          disabled={savingPos || selectedAula.gridY <= 0}
                          onClick={() =>
                            void moveAulaTo(selectedAula, {
                              gridX: selectedAula.gridX,
                              gridY: selectedAula.gridY - 1,
                              gridZ: selectedAula.gridZ,
                            })
                          }
                          className="inline-flex items-center justify-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 text-xs font-semibold hover:border-[var(--accent)] disabled:opacity-35"
                        >
                          <ChevronDown className="h-4 w-4" /> Bajar Piso
                        </button>
                      </div>
                    </div>

                    {/* Tamaño del voxel (spanX x spanZ) */}
                    <div className="grid grid-cols-2 gap-2 pt-1 text-[11px]">
                      <label className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 font-semibold">
                        <span>Ancho (X)</span>
                        <select
                          value={selectedAula.spanX}
                          disabled={savingPos}
                          onChange={(e) =>
                            void moveAulaTo(selectedAula, {
                              gridX: selectedAula.gridX,
                              gridY: selectedAula.gridY,
                              gridZ: selectedAula.gridZ,
                              spanX: Number(e.target.value),
                            })
                          }
                          className="bg-transparent font-mono font-bold"
                        >
                          {[1, 2, 3].map((n) => (
                            <option key={n} value={n}>{n} cel.</option>
                          ))}
                        </select>
                      </label>
                      <label className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 font-semibold">
                        <span>Fondo (Z)</span>
                        <select
                          value={selectedAula.spanZ}
                          disabled={savingPos}
                          onChange={(e) =>
                            void moveAulaTo(selectedAula, {
                              gridX: selectedAula.gridX,
                              gridY: selectedAula.gridY,
                              gridZ: selectedAula.gridZ,
                              spanZ: Number(e.target.value),
                            })
                          }
                          className="bg-transparent font-mono font-bold"
                        >
                          {[1, 2, 3].map((n) => (
                            <option key={n} value={n}>{n} cel.</option>
                          ))}
                        </select>
                      </label>
                    </div>
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="py-10 text-center text-xs text-[var(--text-muted)]">
              Seleccioná un aula en la escena 3D o en la lista de abajo.
            </div>
          )}

          {/* Selector rápido de aulas */}
          <div className="border-t border-[var(--border)] pt-3">
            <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              Aulas en escena ({visibleAulas.length})
            </p>
            <div className="flex max-h-36 flex-wrap gap-1.5 overflow-y-auto">
              {visibleAulas.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => setSelectedId(a.id)}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                    a.id === selectedId
                      ? 'border-[#0D9488] bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'border-[var(--border)] bg-[var(--bg)] text-[var(--text)] hover:border-[var(--accent)]'
                  }`}
                >
                  {a.codigo} · {floorLabel(a.gridY)}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
