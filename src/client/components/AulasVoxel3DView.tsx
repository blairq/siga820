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
  DoorOpen,
  Edit3,
  Layers,
  MapPin,
  Move3d,
  Palette,
  Plus,
  Square,
} from 'lucide-react';
import { apiFetch } from '../lib/api';

export interface EdificioRow {
  id: number;
  codigo: string;
  nombre: string;
  direccion: string | null;
  pisos: number;
  observaciones: string | null;
  activo: boolean;
}

export interface VoxelAula {
  id: number;
  codigo: string;
  nombre: string;
  edificio: string;
  piso: string;
  tipo: 'AULA' | 'LABORATORIO' | 'TALLER' | 'AUDITORIO' | 'VIRTUAL' | 'ACCESO' | 'OTRO';
  capacidad: number | null;
  equipamiento: string | null;
  observaciones: string | null;
  activa: boolean;
  color: string | null;
  esDummy: boolean;
  calleAcceso?: string | null;
  gridX: number;
  gridY: number;
  gridZ: number;
  spanX: number;
  spanZ: number;
  etiqueta: string;
}

interface Props {
  aulas: VoxelAula[];
  edificios: EdificioRow[];
  canEdit: boolean;
  onUpdated: () => Promise<void> | void;
  onEditAula: (aula: VoxelAula) => void;
  onNewAulaAt: (pos: {
    gridX: number;
    gridY: number;
    gridZ: number;
    piso: string;
    edificio: string;
    esDummy?: boolean;
    tipo?: VoxelAula['tipo'];
  }) => void;
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const CELL_PITCH = 2.5;
const GAP = 0.52;
const BOX_HEIGHT = 1.48;
const FLOOR_PITCH = 2.75;

const TIPO_COLORS: Record<VoxelAula['tipo'], { hex: number; css: string; label: string }> = {
  AULA: { hex: 0x0d9488, css: '#0D9488', label: 'Aula común' },
  LABORATORIO: { hex: 0x2563eb, css: '#2563EB', label: 'Laboratorio' },
  TALLER: { hex: 0xd97706, css: '#D97706', label: 'Taller' },
  AUDITORIO: { hex: 0x7c3aed, css: '#7C3AED', label: 'Auditorio' },
  VIRTUAL: { hex: 0x0891b2, css: '#0891B2', label: 'Virtual' },
  ACCESO: { hex: 0x10b981, css: '#10B981', label: 'Acceso / Entrada' },
  OTRO: { hex: 0x64748b, css: '#64748B', label: 'Otro' },
};

export const AULA_COLOR_PALETTE = [
  '#0D9488',
  '#2563EB',
  '#D97706',
  '#7C3AED',
  '#E11D48',
  '#059669',
  '#0284C7',
  '#EA580C',
  '#4F46E5',
  '#94A3B8',
];

function floorLabel(y: number): string {
  return y === 0 ? 'Planta Baja' : `${y}° Piso`;
}

function resolveAulaHexColor(aula: VoxelAula, isDark: boolean): number {
  if (aula.esDummy) {
    if (aula.color && /^#[0-9a-fA-F]{6}$/.test(aula.color)) {
      return Number.parseInt(aula.color.slice(1), 16);
    }
    return isDark ? 0x64748b : 0x94a3b8;
  }
  if (aula.color && /^#[0-9a-fA-F]{6}$/.test(aula.color)) {
    return Number.parseInt(aula.color.slice(1), 16);
  }
  return TIPO_COLORS[aula.tipo]?.hex ?? 0x0d9488;
}

function resolveAulaCssColor(aula: VoxelAula): string {
  if (aula.color && /^#[0-9a-fA-F]{6}$/.test(aula.color)) return aula.color;
  if (aula.esDummy) return '#94A3B8';
  return TIPO_COLORS[aula.tipo]?.css ?? '#0D9488';
}

function makeLabelSprite(
  codigo: string,
  nombre: string,
  isDummy: boolean,
  isAcceso = false,
  calleAcceso?: string | null,
): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = isAcceso && calleAcceso ? 196 : 160;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = isAcceso
      ? 'rgba(6, 78, 59, 0.92)'
      : isDummy
        ? 'rgba(71, 85, 105, 0.82)'
        : 'rgba(15, 39, 68, 0.88)';
    ctx.beginPath();
    ctx.roundRect(16, 16, canvas.width - 32, canvas.height - 32, 24);
    ctx.fill();
    ctx.strokeStyle = isAcceso
      ? 'rgba(52, 211, 153, 0.7)'
      : isDummy
        ? 'rgba(226,232,240,0.35)'
        : 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.fillStyle = isAcceso ? '#6EE7B7' : isDummy ? '#E2E8F0' : '#5EEAD4';
    ctx.font = 'bold 34px "IBM Plex Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(
      isAcceso ? 'ACCESO' : isDummy ? 'ESPACIO' : codigo.slice(0, 14),
      canvas.width / 2,
      68,
    );

    ctx.fillStyle = '#FFFFFF';
    ctx.font = '600 30px "IBM Plex Sans", sans-serif';
    const shortName = nombre.length > 22 ? `${nombre.slice(0, 21)}…` : nombre;
    ctx.fillText(shortName, canvas.width / 2, 114);

    if (isAcceso && calleAcceso) {
      ctx.fillStyle = '#A7F3D0';
      ctx.font = '500 24px "IBM Plex Sans", sans-serif';
      const shortCalle = calleAcceso.length > 28 ? `${calleAcceso.slice(0, 27)}…` : calleAcceso;
      ctx.fillText(shortCalle, canvas.width / 2, 154);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(2.25, isAcceso && calleAcceso ? 0.86 : 0.68, 1);
  return sprite;
}

export default function AulasVoxel3DView({
  aulas,
  edificios,
  canEdit,
  onUpdated,
  onEditAula,
  onNewAulaAt,
  notify,
}: Props) {
  const mountRef = useRef<HTMLDivElement>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);

  const edificioNames = useMemo(() => {
    const set = new Set<string>(edificios.map((e) => e.nombre));
    aulas.forEach((a) => set.add(a.edificio));
    return Array.from(set).sort();
  }, [aulas, edificios]);

  const [edificioFilter, setEdificioFilter] = useState<string>('ALL');
  const [activeFloor, setActiveFloor] = useState<number | 'ALL'>('ALL');
  const [selectedId, setSelectedId] = useState<number | null>(() => aulas[0]?.id ?? null);
  const [savingPos, setSavingPos] = useState(false);

  const visibleAulas = useMemo(
    () => aulas.filter((a) => edificioFilter === 'ALL' || a.edificio === edificioFilter),
    [aulas, edificioFilter],
  );

  // Tamaño dinámico de la grilla 3D: crece automáticamente cuando se empujan aulas hacia los bordes o pisos nuevos
  const { gridSize, floorCount } = useMemo(() => {
    let maxCoord = 4; // mínimo 6x6 (0..5)
    let maxY = 2; // mínimo 3 pisos (0..2)
    const selectedEd = edificios.find((e) => e.nombre === edificioFilter);
    if (selectedEd) maxY = Math.max(maxY, selectedEd.pisos - 1);

    for (const a of visibleAulas) {
      maxCoord = Math.max(maxCoord, a.gridX + a.spanX, a.gridZ + a.spanZ);
      maxY = Math.max(maxY, a.gridY + 1);
    }
    return {
      gridSize: Math.min(24, Math.max(6, maxCoord + 2)),
      floorCount: Math.min(12, Math.max(3, maxY + 1)),
    };
  }, [visibleAulas, edificios, edificioFilter]);

  const selectedAula = useMemo(
    () => visibleAulas.find((a) => a.id === selectedId) ?? null,
    [visibleAulas, selectedId],
  );

  const gridToWorld = useCallback(
    (gx: number, gy: number, gz: number, sx = 1, sz = 1): THREE.Vector3 => {
      const half = (gridSize * CELL_PITCH) / 2;
      const cx = (gx + sx / 2) * CELL_PITCH - half;
      const cz = (gz + sz / 2) * CELL_PITCH - half;
      const cy = gy * FLOOR_PITCH + BOX_HEIGHT / 2 + 0.08;
      return new THREE.Vector3(cx, cy, cz);
    },
    [gridSize],
  );

  const worldToGrid = useCallback(
    (wx: number, wz: number): { gridX: number; gridZ: number } | null => {
      const half = (gridSize * CELL_PITCH) / 2;
      const gx = Math.floor((wx + half) / CELL_PITCH);
      const gz = Math.floor((wz + half) / CELL_PITCH);
      if (gx < 0 || gx >= gridSize || gz < 0 || gz >= gridSize) return null;
      return { gridX: gx, gridZ: gz };
    },
    [gridSize],
  );

  const stateRef = useRef({
    visibleAulas,
    selectedAula,
    activeFloor,
    canEdit,
    gridSize,
  });
  stateRef.current = { visibleAulas, selectedAula, activeFloor, canEdit, gridSize };

  const moveAulaTo = useCallback(
    async (
      aula: VoxelAula,
      next: {
        gridX: number;
        gridY: number;
        gridZ: number;
        spanX?: number;
        spanZ?: number;
        color?: string | null;
      },
    ) => {
      const sx = Math.max(1, Math.min(6, next.spanX ?? aula.spanX));
      const sz = Math.max(1, Math.min(6, next.spanZ ?? aula.spanZ));
      // Permitir empujar hasta 45 en X/Z y 18 en Y -> el espacio crece solo al recargar!
      const gx = Math.max(0, Math.min(45, next.gridX));
      const gy = Math.max(0, Math.min(18, next.gridY));
      const gz = Math.max(0, Math.min(45, next.gridZ));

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
            color: next.color !== undefined ? next.color : aula.color,
          }),
        });
        await onUpdated();
      } catch (err) {
        notify(err instanceof Error ? err.message : 'No se pudo actualizar el aula', 'error');
      } finally {
        setSavingPos(false);
      }
    },
    [notify, onUpdated],
  );

  const moveAulaRef = useRef(moveAulaTo);
  moveAulaRef.current = moveAulaTo;

  const handleQuickAddDummy = async () => {
    const targetY = activeFloor === 'ALL' ? 0 : activeFloor;
    const edificio = edificioFilter === 'ALL' ? (edificioNames[0] ?? 'Sede Central') : edificioFilter;
    // Buscar primera celda libre en el piso
    let gx = 0;
    let gz = 0;
    const occupied = new Set(
      visibleAulas
        .filter((a) => a.gridY === targetY)
        .flatMap((a) => {
          const cells: string[] = [];
          for (let dx = 0; dx < a.spanX; dx++) {
            for (let dz = 0; dz < a.spanZ; dz++) {
              cells.push(`${a.gridX + dx},${a.gridZ + dz}`);
            }
          }
          return cells;
        }),
    );
    outer: for (let z = 0; z < gridSize; z++) {
      for (let x = 0; x < gridSize; x++) {
        if (!occupied.has(`${x},${z}`)) {
          gx = x;
          gz = z;
          break outer;
        }
      }
    }
    const suffix = Math.floor(100 + Math.random() * 899);
    setSavingPos(true);
    try {
      const created = await apiFetch<{ ok: boolean; id: number }>('/api/aulas', {
        method: 'POST',
        body: JSON.stringify({
          codigo: `BLK-${suffix}`,
          nombre: `Bloque Gris ${suffix}`,
          edificio,
          piso: floorLabel(targetY),
          tipo: 'OTRO',
          color: '#94A3B8',
          esDummy: true,
          activa: true,
          gridX: gx,
          gridY: targetY,
          gridZ: gz,
          spanX: 1,
          spanZ: 1,
        }),
      });
      notify('Bloque estructural gris (dummy) agregado. Podés moverlo o cambiarle tamaño.', 'success');
      if (created?.id) setSelectedId(created.id);
      await onUpdated();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error creando bloque dummy', 'error');
    } finally {
      setSavingPos(false);
    }
  };

  const setCameraPreset = (preset: 'iso' | 'top' | 'front') => {
    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    if (!cam || !ctrl) return;
    const distScale = gridSize / 6;
    const targetY = activeFloor === 'ALL' ? (floorCount * FLOOR_PITCH) / 3 : activeFloor * FLOOR_PITCH + 0.8;
    if (preset === 'iso') {
      cam.position.set(14.5 * distScale, targetY + 11.5 * distScale, 14.5 * distScale);
    } else if (preset === 'top') {
      cam.position.set(0.01, targetY + 21 * distScale, 0.01);
    } else {
      cam.position.set(0, targetY + 4.5 * distScale, 19 * distScale);
    }
    ctrl.target.set(0, targetY, 0);
    ctrl.update();
  };

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const width = container.clientWidth || 720;
    const height = container.clientHeight || 480;
    const isDark = document.documentElement.classList.contains('dark');
    const distScale = gridSize / 6;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(isDark ? 0x0b1623 : 0xf4f7fb);

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 220);
    camera.position.set(14.5 * distScale, 13.5 * distScale, 14.5 * distScale);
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
    controls.minDistance = 6;
    controls.maxDistance = 65 * distScale;
    controls.target.set(0, 2.5, 0);
    controls.update();
    controlsRef.current = controls;

    const hemi = new THREE.HemisphereLight(0xffffff, isDark ? 0x1e293b : 0xcbd5e1, 0.92);
    scene.add(hemi);

    const dir = new THREE.DirectionalLight(0xffffff, 0.95);
    dir.position.set(14 * distScale, 26 * distScale, 12 * distScale);
    dir.castShadow = true;
    dir.shadow.mapSize.width = 1024;
    dir.shadow.mapSize.height = 1024;
    dir.shadow.camera.near = 2;
    dir.shadow.camera.far = 90 * distScale;
    const d = 15 * distScale;
    dir.shadow.camera.left = -d;
    dir.shadow.camera.right = d;
    dir.shadow.camera.top = d;
    dir.shadow.camera.bottom = -d;
    scene.add(dir);

    const totalSpan = gridSize * CELL_PITCH;
    const floorHitPlanes: THREE.Mesh[] = [];

    // Construir losas y grillas 3D dinámicas por piso
    for (let y = 0; y < floorCount; y++) {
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
        gridSize,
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

    // Construir cajas voxel con esquinas redondeadas (aulas, bloques dummy grises y pórticos especiales ACCESO)
    const aulaMeshes: THREE.Object3D[] = [];
    for (const aula of visibleAulas) {
      const isSameFloor = activeFloor === 'ALL' || activeFloor === aula.gridY;
      const isSelected = aula.id === selectedId;
      const isAcceso = aula.tipo === 'ACCESO';
      const bw = aula.spanX * CELL_PITCH - GAP;
      const bd = aula.spanZ * CELL_PITCH - GAP;
      const baseColor = resolveAulaHexColor(aula, isDark);
      const pos = gridToWorld(aula.gridX, aula.gridY, aula.gridZ, aula.spanX, aula.spanZ);
      const floorY = aula.gridY * FLOOR_PITCH;

      if (isAcceso) {
        // Diseño especial ACCESO: plataforma baja (media altura) + pórtico/arco de ingreso con dintel y pilares
        const group = new THREE.Group();
        const padH = 0.24;
        const archH = BOX_HEIGHT * 0.72;
        const pillarW = 0.24;
        const archDepth = Math.min(bd * 0.45, 0.55);

        const baseMat = new THREE.MeshStandardMaterial({
          color: baseColor,
          roughness: 0.35,
          metalness: 0.1,
          emissive: isSelected ? baseColor : 0x000000,
          emissiveIntensity: isSelected ? 0.32 : 0,
          transparent: !isSameFloor || !aula.activa,
          opacity: !aula.activa ? 0.35 : isSameFloor ? 0.96 : 0.18,
        });
        const accentMat = new THREE.MeshStandardMaterial({
          color: 0xfef3c7,
          roughness: 0.25,
          metalness: 0.15,
          transparent: !isSameFloor || !aula.activa,
          opacity: !aula.activa ? 0.35 : isSameFloor ? 1 : 0.18,
        });

        // Base redondeada de media altura (plataforma de entrada)
        const pad = new THREE.Mesh(new RoundedBoxGeometry(bw, padH, bd, 3, 0.08), baseMat);
        pad.position.set(0, padH / 2, 0);
        pad.castShadow = isSameFloor;
        pad.receiveShadow = true;
        pad.userData = { aulaId: aula.id };
        group.add(pad);

        // Pilar izquierdo y derecho del pórtico
        const leftPillar = new THREE.Mesh(
          new RoundedBoxGeometry(pillarW, archH, archDepth, 3, 0.06),
          baseMat,
        );
        leftPillar.position.set(-bw / 2 + pillarW / 2 + 0.08, padH + archH / 2 - 0.04, 0);
        leftPillar.castShadow = isSameFloor;
        leftPillar.userData = { aulaId: aula.id };
        group.add(leftPillar);

        const rightPillar = new THREE.Mesh(
          new RoundedBoxGeometry(pillarW, archH, archDepth, 3, 0.06),
          baseMat,
        );
        rightPillar.position.set(bw / 2 - pillarW / 2 - 0.08, padH + archH / 2 - 0.04, 0);
        rightPillar.castShadow = isSameFloor;
        rightPillar.userData = { aulaId: aula.id };
        group.add(rightPillar);

        // Dintel superior del arco de acceso
        const lintel = new THREE.Mesh(
          new RoundedBoxGeometry(bw - 0.12, 0.22, archDepth + 0.12, 3, 0.07),
          accentMat,
        );
        lintel.position.set(0, padH + archH, 0);
        lintel.castShadow = isSameFloor;
        lintel.userData = { aulaId: aula.id };
        group.add(lintel);

        // Cono/flecha direccional sobre la plataforma indicando ingreso
        const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.42, 4), accentMat);
        arrow.rotation.x = -Math.PI / 2;
        arrow.position.set(0, padH + 0.16, 0);
        arrow.userData = { aulaId: aula.id };
        group.add(arrow);

        group.position.set(pos.x, floorY + 0.06 + (isSelected ? 0.14 : 0), pos.z);
        scene.add(group);
        aulaMeshes.push(pad, leftPillar, rightPillar, lintel, arrow);

        if (isSelected) {
          const ringGeo = new RoundedBoxGeometry(bw + 0.16, 0.1, bd + 0.16, 3, 0.05);
          const ringMat = new THREE.MeshBasicMaterial({ color: 0x34d399 });
          const ring = new THREE.Mesh(ringGeo, ringMat);
          ring.position.set(pos.x, floorY + 0.05, pos.z);
          scene.add(ring);
        }

        if (isSameFloor) {
          const sprite = makeLabelSprite(aula.codigo, aula.nombre, false, true, aula.calleAcceso);
          sprite.position.set(pos.x, group.position.y + padH + archH + 0.65, pos.z);
          scene.add(sprite);
        }
        continue;
      }

      const bh = aula.esDummy ? BOX_HEIGHT * 0.78 : BOX_HEIGHT;
      const geo = new RoundedBoxGeometry(bw, bh, bd, 4, 0.24);
      const mat = new THREE.MeshStandardMaterial({
        color: baseColor,
        roughness: aula.esDummy ? 0.78 : 0.3,
        metalness: aula.esDummy ? 0.02 : 0.07,
        emissive: isSelected ? baseColor : 0x000000,
        emissiveIntensity: isSelected ? 0.28 : 0,
        transparent: !isSameFloor || !aula.activa || aula.esDummy,
        opacity: !aula.activa ? 0.35 : !isSameFloor ? 0.16 : aula.esDummy ? 0.78 : 1,
      });

      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(pos.x, floorY + bh / 2 + 0.08, pos.z);
      if (isSelected) mesh.position.y += 0.16;
      mesh.castShadow = isSameFloor;
      mesh.receiveShadow = true;
      mesh.userData = { aulaId: aula.id };
      scene.add(mesh);
      aulaMeshes.push(mesh);

      if (isSelected) {
        const ringGeo = new RoundedBoxGeometry(bw + 0.16, 0.1, bd + 0.16, 3, 0.05);
        const ringMat = new THREE.MeshBasicMaterial({ color: 0x2dd4bf });
        const ring = new THREE.Mesh(ringGeo, ringMat);
        ring.position.set(pos.x, floorY + 0.05, pos.z);
        scene.add(ring);
      }

      if (isSameFloor) {
        const sprite = makeLabelSprite(aula.codigo, aula.nombre, aula.esDummy);
        sprite.position.set(pos.x, mesh.position.y + bh / 2 + 0.42, pos.z);
        scene.add(sprite);
      }
    }

    // Preview fantasma para snap en grilla 3D
    const ghostGeo = new RoundedBoxGeometry(CELL_PITCH - GAP, BOX_HEIGHT, CELL_PITCH - GAP, 4, 0.22);
    const ghostMat = new THREE.MeshStandardMaterial({
      color: 0x2dd4bf,
      transparent: true,
      opacity: 0.35,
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
      const { selectedAula: sel, canEdit: editable, activeFloor: floorF, gridSize: gs } = stateRef.current;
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
          const clampedX = Math.min(gs - sel.spanX, cell.gridX);
          const clampedZ = Math.min(gs - sel.spanZ, cell.gridZ);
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
      if (dist > 6) return;

      getPointerNdc(ev);
      raycaster.setFromCamera(pointer, camera);

      const hitAulas = raycaster.intersectObjects(aulaMeshes, false);
      if (hitAulas.length > 0) {
        const clickedId = Number(hitAulas[0].object.userData.aulaId);
        if (Number.isFinite(clickedId)) {
          setSelectedId(clickedId);
          return;
        }
      }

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
  }, [visibleAulas, activeFloor, selectedId, gridSize, floorCount, gridToWorld, worldToGrid]);

  return (
    <div className="space-y-4">
      {/* Barra superior: Filtro Edificio, Pisos dinámicos y Cámaras */}
      <div className="siga-card flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--text)]">
            <Box className="h-4 w-4 text-[var(--accent)]" />
            <span>
              Voxel 3D ({gridSize}×{gridSize} · {floorCount} pisos)
            </span>
          </div>

          <select
            value={edificioFilter}
            onChange={(e) => setEdificioFilter(e.target.value)}
            className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-xs font-semibold"
          >
            <option value="ALL">Todos los edificios ({aulas.length})</option>
            {edificioNames.map((ed) => (
              <option key={ed} value={ed}>
                {ed}
              </option>
            ))}
          </select>

          <div className="inline-flex flex-wrap rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] p-0.5 text-[11px] font-bold">
            <button
              type="button"
              onClick={() => setActiveFloor('ALL')}
              className={`rounded-lg px-2.5 py-1 ${
                activeFloor === 'ALL'
                  ? 'bg-[#0F2744] text-white dark:bg-[#0D9488]'
                  : 'text-[var(--text-muted)]'
              }`}
            >
              Todos
            </button>
            {Array.from({ length: floorCount }, (_, f) => (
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
            <Compass className="h-3.5 w-3.5" /> Iso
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
            <>
              <button
                type="button"
                onClick={() => {
                  const targetY = activeFloor === 'ALL' ? 0 : activeFloor;
                  onNewAulaAt({
                    gridX: 0,
                    gridY: targetY,
                    gridZ: 0,
                    piso: floorLabel(targetY),
                    edificio: edificioFilter === 'ALL' ? (edificioNames[0] ?? 'Sede Central') : edificioFilter,
                    tipo: 'ACCESO',
                  });
                }}
                title="Agregar bloque especial ACCESO (entrada / calle / dirección)"
                className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/50 bg-emerald-500/15 px-2.5 py-1.5 text-[11px] font-bold text-emerald-800 hover:bg-emerald-500/25 dark:text-emerald-200"
              >
                <DoorOpen className="h-3.5 w-3.5" /> + Acceso
              </button>
              <button
                type="button"
                disabled={savingPos}
                onClick={() => void handleQuickAddDummy()}
                title="Agregar bloque gris estructural (pasillo, escalera, baños, etc.)"
                className="inline-flex items-center gap-1 rounded-lg border border-slate-400/50 bg-slate-500/15 px-2.5 py-1.5 text-[11px] font-bold text-[var(--text)] hover:bg-slate-500/25"
              >
                <Square className="h-3.5 w-3.5 fill-slate-400 text-slate-500" /> + Bloque Gris
              </button>
              <button
                type="button"
                onClick={() => {
                  const targetY = activeFloor === 'ALL' ? 0 : activeFloor;
                  onNewAulaAt({
                    gridX: 0,
                    gridY: targetY,
                    gridZ: 0,
                    piso: floorLabel(targetY),
                    edificio: edificioFilter === 'ALL' ? (edificioNames[0] ?? 'Sede Central') : edificioFilter,
                  });
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-[#0F2744] px-3 py-1.5 text-[11px] font-bold text-white dark:bg-[#0D9488]"
              >
                <Plus className="h-3.5 w-3.5" /> Nueva Aula
              </button>
            </>
          )}
        </div>
      </div>

      {/* Escena Three.js + Panel lateral de Snap 3D y Color */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="siga-card relative overflow-hidden lg:col-span-8">
          <div ref={mountRef} className="h-[460px] w-full sm:h-[540px]" />
          <div className="pointer-events-none absolute bottom-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2">
            <span className="rounded-full bg-[#0F2744]/85 px-3 py-1 text-[11px] font-medium text-white backdrop-blur">
              {canEdit && selectedAula
                ? `Espacio dinámico: empujá "${selectedAula.codigo}" con las flechas o hacé clic en una celda para expandir automáticamente`
                : 'Arrastrá para rotar · Rueda para zoom · Clic en un bloque para ver detalle'}
            </span>
          </div>
        </div>

        {/* Panel de inspección, posicionamiento 3D y color */}
        <div className="siga-card flex flex-col justify-between space-y-4 p-4 lg:col-span-4">
          {selectedAula ? (
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-1.5">
                    <span
                      className="h-3 w-3 rounded-full border border-black/15"
                      style={{ backgroundColor: resolveAulaCssColor(selectedAula) }}
                    />
                    <span className="font-mono text-[11px] font-bold text-[var(--accent)]">
                      {selectedAula.codigo} · {selectedAula.edificio}
                    </span>
                    {selectedAula.esDummy && (
                      <span className="rounded bg-slate-500/20 px-1.5 py-0.5 text-[11px] font-bold text-slate-600 dark:text-slate-300">
                        Dummy gris
                      </span>
                    )}
                  </div>
                  <h4 className="font-display text-lg font-bold text-[var(--text)]">
                    {selectedAula.nombre}
                  </h4>
                  <p className="text-xs text-[var(--text-muted)]">
                    {floorLabel(selectedAula.gridY)} · Celda ({selectedAula.gridX + 1}, {selectedAula.gridZ + 1}) · {selectedAula.spanX}×{selectedAula.spanZ}
                  </p>
                  {selectedAula.tipo === 'ACCESO' && (
                    <p className="mt-1 inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:text-emerald-300">
                      <MapPin className="h-3 w-3" />
                      {selectedAula.calleAcceso || 'Sin calle/dirección especificada'}
                    </p>
                  )}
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

              {canEdit && (
                <>
                  {/* Selector rápido de color del aula */}
                  <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)]/40 p-3">
                    <div className="mb-2 flex items-center justify-between text-xs font-bold">
                      <span className="inline-flex items-center gap-1.5">
                        <Palette className="h-3.5 w-3.5 text-[var(--accent)]" /> Color del bloque
                      </span>
                      <input
                        type="color"
                        value={resolveAulaCssColor(selectedAula)}
                        onChange={(e) =>
                          void moveAulaTo(selectedAula, {
                            gridX: selectedAula.gridX,
                            gridY: selectedAula.gridY,
                            gridZ: selectedAula.gridZ,
                            color: e.target.value,
                          })
                        }
                        title="Elegir color personalizado"
                        className="h-6 w-8 cursor-pointer rounded border border-[var(--border)] bg-transparent"
                      />
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {AULA_COLOR_PALETTE.map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          disabled={savingPos}
                          onClick={() =>
                            void moveAulaTo(selectedAula, {
                              gridX: selectedAula.gridX,
                              gridY: selectedAula.gridY,
                              gridZ: selectedAula.gridZ,
                              color: hex,
                            })
                          }
                          className={`h-6 w-6 rounded-full border-2 transition hover:scale-110 ${
                            resolveAulaCssColor(selectedAula).toUpperCase() === hex.toUpperCase()
                              ? 'border-[var(--text)] ring-2 ring-[var(--accent)]'
                              : 'border-white/50'
                          }`}
                          style={{ backgroundColor: hex }}
                          title={hex}
                        />
                      ))}
                    </div>
                  </div>

                  {/* Snap en grilla 3D dinámica (sin límite fijo: empujar expande el espacio) */}
                  <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)]/40 p-3">
                    <div className="flex items-center justify-between text-xs font-bold">
                      <span className="inline-flex items-center gap-1.5">
                        <Move3d className="h-4 w-4 text-[var(--accent)]" /> Mover (expande grilla)
                      </span>
                      {savingPos && <span className="font-mono text-[11px] text-[var(--accent)]">Guardando...</span>}
                    </div>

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
                          title="Atrás (Z-)"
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
                          title="Izquierda (X-)"
                        >
                          <ArrowLeft className="h-4 w-4" />
                        </button>
                        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--accent-soft)] font-mono text-[11px] font-bold text-[var(--accent)]">
                          XZ
                        </div>
                        <button
                          type="button"
                          disabled={savingPos}
                          onClick={() =>
                            void moveAulaTo(selectedAula, {
                              gridX: selectedAula.gridX + 1,
                              gridY: selectedAula.gridY,
                              gridZ: selectedAula.gridZ,
                            })
                          }
                          className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface)] hover:border-[var(--accent)] disabled:opacity-35"
                          title="Derecha (X+ · expande grilla si llega al borde)"
                        >
                          <ArrowRight className="h-4 w-4" />
                        </button>
                        <div />
                        <button
                          type="button"
                          disabled={savingPos}
                          onClick={() =>
                            void moveAulaTo(selectedAula, {
                              gridX: selectedAula.gridX,
                              gridY: selectedAula.gridY,
                              gridZ: selectedAula.gridZ + 1,
                            })
                          }
                          className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface)] hover:border-[var(--accent)] disabled:opacity-35"
                          title="Adelante (Z+ · expande grilla si llega al borde)"
                        >
                          <ArrowDown className="h-4 w-4" />
                        </button>
                        <div />
                      </div>

                      <div className="flex flex-1 flex-col gap-1.5">
                        <button
                          type="button"
                          disabled={savingPos}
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
                          {[1, 2, 3, 4].map((n) => (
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
                          {[1, 2, 3, 4].map((n) => (
                            <option key={n} value={n}>{n} cel.</option>
                          ))}
                        </select>
                      </label>
                    </div>
                  </div>
                </>
              )}
            </div>
          ) : (
            <div className="py-10 text-center text-xs text-[var(--text-muted)]">
              Seleccioná un bloque en la escena 3D o abajo.
            </div>
          )}

          {/* Lista rápida de bloques */}
          <div className="border-t border-[var(--border)] pt-3">
            <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              Bloques en escena ({visibleAulas.length})
            </p>
            <div className="flex max-h-36 flex-wrap gap-1.5 overflow-y-auto">
              {visibleAulas.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => setSelectedId(a.id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                    a.id === selectedId
                      ? 'border-[#0D9488] bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'border-[var(--border)] bg-[var(--bg)] text-[var(--text)] hover:border-[var(--accent)]'
                  }`}
                >
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: resolveAulaCssColor(a) }}
                  />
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
