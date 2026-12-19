import type { MaterialEdit } from './materialPrompt.ts';

export type AnimationPreset =
  | 'none'
  | 'rotate'
  | 'float'
  | 'mouse_reactive'
  | 'scroll_driven'
  | 'exploded';

export type EasingMode = 'linear' | 'easeInOut' | 'spring' | 'bounce';

export interface AnimationSettings {
  preset: AnimationPreset;
  speed: number; // 0.2 - 3.0
  intensity: number; // 0.2 - 2.0
  easing: EasingMode;
  scrollProgress?: number; // 0..1 manual preview override for scroll_driven
}

export const DEFAULT_ANIMATION_SETTINGS: AnimationSettings = {
  preset: 'rotate',
  speed: 1.0,
  intensity: 1.0,
  easing: 'easeInOut',
  scrollProgress: 0.35,
};

export interface ModelVersion {
  id: string;
  index: number;
  label: string;
  kind: 'original' | 'candidate' | 'recolor' | 'retexture' | 'animation';
  prompt: string | null;
  modelUrl: string | null;
  materialEdit: MaterialEdit | null;
  animation: AnimationSettings;
  snapshotDataUrl: string | null;
  createdAt: string;
}

export interface VersionHistoryState {
  versions: ModelVersion[];
  currentIndex: number;
  compareLeftId: string | null;
  compareRightId: string | null;
}

export function createInitialHistory(params: {
  label: string;
  modelUrl: string | null;
  snapshotDataUrl?: string | null;
  animation?: AnimationSettings;
  now?: Date;
}): VersionHistoryState {
  const createdAt = (params.now ?? new Date()).toISOString();
  const v0: ModelVersion = {
    id: 'ver_1',
    index: 0,
    label: params.label,
    kind: 'original',
    prompt: null,
    modelUrl: params.modelUrl,
    materialEdit: null,
    animation: params.animation ?? { ...DEFAULT_ANIMATION_SETTINGS },
    snapshotDataUrl: params.snapshotDataUrl ?? null,
    createdAt,
  };
  return {
    versions: [v0],
    currentIndex: 0,
    compareLeftId: v0.id,
    compareRightId: v0.id,
  };
}

/**
 * Appends a new version after currentIndex. Any redo branch ahead of currentIndex
 * is cleanly discarded so history stays linear and predictable.
 */
export function commitVersion(
  state: VersionHistoryState,
  draft: {
    label: string;
    kind: ModelVersion['kind'];
    prompt?: string | null;
    modelUrl?: string | null;
    materialEdit?: MaterialEdit | null;
    animation?: AnimationSettings;
    snapshotDataUrl?: string | null;
    now?: Date;
  },
): VersionHistoryState {
  const base = state.versions.slice(0, state.currentIndex + 1);
  const current = base[base.length - 1];
  const nextIndex = base.length;
  const newVersion: ModelVersion = {
    id: `ver_${nextIndex + 1}_${(draft.now ?? new Date()).getTime().toString(36).slice(-4)}`,
    index: nextIndex,
    label: draft.label,
    kind: draft.kind,
    prompt: draft.prompt !== undefined ? draft.prompt : null,
    modelUrl: draft.modelUrl !== undefined ? draft.modelUrl : current?.modelUrl ?? null,
    materialEdit:
      draft.materialEdit !== undefined
        ? draft.materialEdit
        : current?.materialEdit ?? null,
    animation: draft.animation ?? current?.animation ?? { ...DEFAULT_ANIMATION_SETTINGS },
    snapshotDataUrl: draft.snapshotDataUrl ?? null,
    createdAt: (draft.now ?? new Date()).toISOString(),
  };

  return {
    versions: [...base, newVersion],
    currentIndex: nextIndex,
    compareLeftId: current?.id ?? newVersion.id,
    compareRightId: newVersion.id,
  };
}

export function canUndo(state: VersionHistoryState): boolean {
  return state.currentIndex > 0;
}

export function canRedo(state: VersionHistoryState): boolean {
  return state.currentIndex < state.versions.length - 1;
}

export function undoVersion(state: VersionHistoryState): VersionHistoryState {
  if (!canUndo(state)) return state;
  return {
    ...state,
    currentIndex: state.currentIndex - 1,
  };
}

export function redoVersion(state: VersionHistoryState): VersionHistoryState {
  if (!canRedo(state)) return state;
  return {
    ...state,
    currentIndex: state.currentIndex + 1,
  };
}

export function jumpToVersion(
  state: VersionHistoryState,
  versionId: string,
): VersionHistoryState {
  const idx = state.versions.findIndex((v) => v.id === versionId);
  if (idx < 0) return state;
  return { ...state, currentIndex: idx };
}

export function getCurrentVersion(state: VersionHistoryState): ModelVersion | null {
  return state.versions[state.currentIndex] ?? null;
}

export function setComparePair(
  state: VersionHistoryState,
  leftId: string,
  rightId: string,
): VersionHistoryState {
  const validLeft = state.versions.some((v) => v.id === leftId) ? leftId : state.compareLeftId;
  const validRight = state.versions.some((v) => v.id === rightId)
    ? rightId
    : state.compareRightId;
  return {
    ...state,
    compareLeftId: validLeft,
    compareRightId: validRight,
  };
}

export function attachVersionSnapshot(
  state: VersionHistoryState,
  versionId: string,
  snapshotDataUrl: string,
): VersionHistoryState {
  return {
    ...state,
    versions: state.versions.map((v) =>
      v.id === versionId ? { ...v, snapshotDataUrl } : v,
    ),
  };
}
