import { useCallback, useEffect, useRef, useState } from 'react';
import { Header, type AppTab } from './components/Header.tsx';
import { UploadPanel, type ExtraViewItem } from './components/UploadPanel.tsx';
import { ModelViewer3D } from './components/ModelViewer3D.tsx';
import { BeforeAfterComparison } from './components/BeforeAfterComparison.tsx';
import { GeneratedViewsPanel } from './components/GeneratedViewsPanel.tsx';
import { CandidatesPanel } from './components/CandidatesPanel.tsx';
import { Phase3StudioControls } from './components/Phase3StudioControls.tsx';
import { CodeTo3DPanel } from './components/CodeTo3DPanel.tsx';
import { EffectsLibraryPanel } from './components/EffectsLibraryPanel.tsx';
import { FontLabPanel } from './components/FontLabPanel.tsx';
import { IdeaAnalyzerPanel } from './components/IdeaAnalyzerPanel.tsx';
import { PortfolioBuilderPanel } from './components/PortfolioBuilderPanel.tsx';
import { createPortfolioFromBrief } from './data/portfolioTemplates.ts';
import type { PortfolioDocument } from './shared/portfolioSchema.ts';
import { AccountAndStatusPanel } from './components/AccountAndStatusPanel.tsx';
import {
  FloatingFeedbackWidget,
  OnboardingTourModal,
} from './components/Phase7Overlays.tsx';
import { EmbedModal } from './components/EmbedModal.tsx';
import { GalleryView } from './components/GalleryView.tsx';
import { BenchmarkView } from './components/BenchmarkView.tsx';
import { PipelineView } from './components/PipelineView.tsx';
import { TestsView } from './components/TestsView.tsx';
import {
  ApiError,
  deleteJob,
  fetchJob,
  fetchJobs,
  fetchPublicConfig,
  submitJob,
} from './lib/api.ts';
import {
  MultiViewApiError,
  approveView,
  buildCandidateModels,
  createMultiViewSession,
  fetchCacheStats,
  fetchLatestBenchmark,
  regenerateView,
  requestRetexture,
  runBenchmark,
  selectCandidate,
} from './lib/multiviewApi.ts';
import { inspectClientImageFile } from './lib/clientInspection.ts';
import { loadSampleAsFile, type SampleAsset } from './lib/samples.ts';
import { parseMaterialPrompt, type MaterialEdit } from './shared/materialPrompt.ts';
import {
  DEFAULT_ANIMATION_SETTINGS,
  attachVersionSnapshot,
  commitVersion,
  createInitialHistory,
  getCurrentVersion,
  jumpToVersion,
  redoVersion,
  setComparePair,
  undoVersion,
  type AnimationSettings,
  type VersionHistoryState,
} from './shared/versionHistory.ts';
import type {
  BenchmarkReport,
  CacheStats,
  ImageInspection,
  JobRecord,
  MeshQualityPreset,
  ModelChoice,
  MultiViewSession,
  ObjectTypePreset,
  PromptMode,
  PublicAppConfig,
  SimulateFailureMode,
  ValidationWarning,
  ViewSlot,
} from './shared/types.ts';

const STAGE_LABELS: Record<JobRecord['stage'], string> = {
  queued: 'Queued for processing',
  validating: 'Validating image header and sharpness',
  removing_background: 'Removing background',
  generating_views: 'Completing missing views',
  reviewing_views: 'Waiting for view review',
  generating_model: 'Reconstructing 3D mesh',
  switching_fallback: 'Switching to fallback model',
  post_processing: 'Post-processing mesh',
  storing_result: 'Saving GLB artifact',
  done: 'Complete',
  failed: 'Failed',
};

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('studio');
  const [studioMode, setStudioMode] = useState<'image' | 'code' | 'effects' | 'fonts' | 'analyzer' | 'portfolio'>('image');
  const [gallerySubTab, setGallerySubTab] = useState<'models' | 'dashboard' | 'status' | 'glossary'>('models');
  const [termsAccepted, setTermsAccepted] = useState(true);
  const [tourOpen, setTourOpen] = useState(false);
  const [highlightedEffectIds, setHighlightedEffectIds] = useState<string[]>([]);
  const [selectedFontPairingId, setSelectedFontPairingId] = useState<string | undefined>(undefined);
  const [portfolioInitialDoc, setPortfolioInitialDoc] = useState<PortfolioDocument | null>(null);
  const [config, setConfig] = useState<PublicAppConfig | null>(null);
  const [jobs, setJobs] = useState<JobRecord[]>([]);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [extraViews, setExtraViews] = useState<ExtraViewItem[]>([]);
  const [inspection, setInspection] = useState<ImageInspection | null>(null);
  const [warnings, setWarnings] = useState<ValidationWarning[]>([]);
  const [validationError, setValidationError] = useState<string | null>(null);

  const [modelChoice, setModelChoice] = useState<ModelChoice>('parametric_ai');
  const [objectType, setObjectType] = useState<ObjectTypePreset>('product');
  const [qualityPreset, setQualityPreset] = useState<MeshQualityPreset>('standard');
  const [backHint, setBackHint] = useState('');
  const [promptMode, setPromptMode] = useState<PromptMode>('faithful');
  const [textPrompt, setTextPrompt] = useState('');
  const [simulateFailure, setSimulateFailure] = useState<SimulateFailureMode>('none');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<{ code: string; message: string } | null>(null);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);

  // Phase 2 multi-view session, candidates, cache, benchmark
  const [mvSession, setMvSession] = useState<MultiViewSession | null>(null);
  const [isStartingMv, setIsStartingMv] = useState(false);
  const [busyViewSlot, setBusyViewSlot] = useState<ViewSlot | null>(null);
  const [isBuildingCandidates, setIsBuildingCandidates] = useState(false);
  const [cacheStats, setCacheStats] = useState<CacheStats>({
    entries: 0,
    hits: 0,
    misses: 0,
    hitRate: 0,
  });
  const [benchmarkReport, setBenchmarkReport] = useState<BenchmarkReport | null>(null);

  // Phase 3 material edits, animation presets, version history, embed modal
  const [materialEdit, setMaterialEdit] = useState<MaterialEdit | null>(null);
  const [animation, setAnimation] = useState<AnimationSettings>({ ...DEFAULT_ANIMATION_SETTINGS });
  const [versionHistory, setVersionHistory] = useState<VersionHistoryState | null>(null);
  const [isApplyingRetexture, setIsApplyingRetexture] = useState(false);
  const [retextureNotice, setRetextureNotice] = useState<string | null>(null);
  const [embedModalOpen, setEmbedModalOpen] = useState(false);

  const pollTimerRef = useRef<number | null>(null);
  const previewUrlRef = useRef<string | null>(null);
  const extraViewsRef = useRef<ExtraViewItem[]>([]);
  const captureSnapshotRef = useRef<(() => string | null) | null>(null);

  useEffect(() => {
    previewUrlRef.current = previewUrl;
  }, [previewUrl]);

  useEffect(() => {
    extraViewsRef.current = extraViews;
  }, [extraViews]);

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
      extraViewsRef.current.forEach((v) => URL.revokeObjectURL(v.previewUrl));
      if (pollTimerRef.current !== null) window.clearInterval(pollTimerRef.current);
    };
  }, []);

  useEffect(() => {
    void fetchPublicConfig().then(setConfig).catch(() => {});
    void fetchCacheStats().then(setCacheStats).catch(() => {});
    void fetchLatestBenchmark().then(setBenchmarkReport).catch(() => {});
    void fetchJobs()
      .then((list) => {
        setJobs(list);
        if (list.length > 0 && !activeJobId) {
          setActiveJobId(list[0].id);
        }
      })
      .catch(() => {});
  }, []);

  const activeJob = activeJobId ? jobs.find((j) => j.id === activeJobId) ?? null : null;

  useEffect(() => {
    const needsPoll =
      activeJob && (activeJob.status === 'queued' || activeJob.status === 'processing');

    if (!needsPoll || !activeJobId) {
      if (pollTimerRef.current !== null) {
        window.clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
      return;
    }

    const poll = async () => {
      try {
        const updated = await fetchJob(activeJobId);
        setJobs((prev) => {
          const exists = prev.some((j) => j.id === updated.id);
          if (!exists) return [updated, ...prev];
          return prev.map((j) => (j.id === updated.id ? updated : j));
        });
      } catch {
        // Retry next interval
      }
    };

    pollTimerRef.current = window.setInterval(() => {
      void poll();
    }, 350);

    return () => {
      if (pollTimerRef.current !== null) {
        window.clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };
  }, [activeJobId, activeJob?.status]);

  const clearSelection = useCallback(() => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    extraViewsRef.current.forEach((v) => URL.revokeObjectURL(v.previewUrl));
    setPreviewUrl(null);
    setExtraViews([]);
    setSelectedFile(null);
    setInspection(null);
    setWarnings([]);
    setValidationError(null);
    setSubmitError(null);
    setMvSession(null);
  }, []);

  const handleSelectFile = useCallback(
    async (file: File) => {
      setSubmitError(null);
      setValidationError(null);
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
      setSelectedFile(file);
      setPreviewUrl(null);
      setInspection(null);
      setWarnings([]);
      setMvSession(null);

      const result = await inspectClientImageFile(
        file,
        config?.maxUploadBytes ?? 10 * 1024 * 1024,
      );
      if (!result.ok) {
        setValidationError(result.errorMessage ?? 'Invalid image file.');
        return;
      }
      setPreviewUrl(result.previewUrl ?? null);
      setInspection(result.inspection ?? null);
      setWarnings(result.warnings);
    },
    [config?.maxUploadBytes],
  );

  const handleAddExtraView = useCallback(
    async (file: File, slot: ViewSlot) => {
      const check = await inspectClientImageFile(
        file,
        config?.maxUploadBytes ?? 10 * 1024 * 1024,
      );
      if (!check.ok || !check.previewUrl) {
        setValidationError(check.errorMessage ?? 'Invalid extra view image.');
        return;
      }
      setValidationError(null);
      setExtraViews((prev) => {
        const kept = prev.slice(0, 2);
        prev.slice(2).forEach((item) => URL.revokeObjectURL(item.previewUrl));
        return [
          ...kept,
          {
            id: `ext_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            file,
            slot,
            previewUrl: check.previewUrl!,
          },
        ];
      });
    },
    [config?.maxUploadBytes],
  );

  const handleUpdateExtraViewSlot = useCallback((id: string, slot: ViewSlot) => {
    setExtraViews((prev) => prev.map((v) => (v.id === id ? { ...v, slot } : v)));
  }, []);

  const handleRemoveExtraView = useCallback((id: string) => {
    setExtraViews((prev) => {
      const target = prev.find((v) => v.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((v) => v.id !== id);
    });
  }, []);

  const handleSelectSample = useCallback(
    async (sample: SampleAsset) => {
      try {
        const file = await loadSampleAsFile(sample);
        await handleSelectFile(file);
        setActiveTab('studio');
      } catch (err) {
        setValidationError(
          err instanceof Error ? err.message : 'Unable to load sample studio image.',
        );
      }
    },
    [handleSelectFile],
  );

  const handleGenerate = useCallback(async () => {
    if (!selectedFile) return;
    if (!termsAccepted) {
      setSubmitError({
        code: 'TERMS_REQUIRED',
        message: 'Please accept the Terms & Copyright/IP notice before generating.',
      });
      return;
    }
    setSubmitError(null);
    setIsSubmitting(true);
    try {
      const { jobId, job } = await submitJob({
        file: selectedFile,
        model: modelChoice,
        promptMode,
        textPrompt,
        simulateFailure,
      });
      setJobs((prev) => [job, ...prev.filter((j) => j.id !== job.id)]);
      setActiveJobId(jobId);
    } catch (err) {
      if (err instanceof ApiError) {
        setSubmitError({ code: err.code, message: err.message });
      } else {
        setSubmitError({
          code: 'INTERNAL_ERROR',
          message: 'Could not reach the server. Please try again.',
        });
      }
    } finally {
      setIsSubmitting(false);
    }
  }, [modelChoice, promptMode, selectedFile, simulateFailure, termsAccepted, textPrompt]);

  const handleStartMultiview = useCallback(async () => {
    if (!selectedFile) return;
    if (!termsAccepted) {
      setSubmitError({
        code: 'TERMS_REQUIRED',
        message: 'Please accept the Terms & Copyright/IP notice before generating.',
      });
      return;
    }
    setSubmitError(null);
    setIsStartingMv(true);
    try {
      const files: Array<{ file: File; slot: ViewSlot }> = [
        { file: selectedFile, slot: 'front' },
        ...extraViews.map((v) => ({ file: v.file, slot: v.slot })),
      ];
      const { session, cacheStats: nextCache } = await createMultiViewSession({
        files,
        objectType,
        backHint,
        qualityPreset,
        model: modelChoice,
        promptMode,
        textPrompt,
      });
      setMvSession(session);
      setCacheStats(nextCache);
    } catch (err) {
      setSubmitError({
        code: err instanceof MultiViewApiError ? err.code : 'INTERNAL_ERROR',
        message: err instanceof Error ? err.message : 'Failed to start multi-view completion.',
      });
    } finally {
      setIsStartingMv(false);
    }
  }, [backHint, extraViews, modelChoice, objectType, promptMode, qualityPreset, selectedFile, termsAccepted, textPrompt]);

  const handleApproveView = useCallback(
    async (slot: ViewSlot) => {
      if (!mvSession) return;
      setBusyViewSlot(slot);
      try {
        const updated = await approveView(mvSession.id, slot);
        setMvSession(updated);
      } catch (err) {
        setSubmitError({
          code: err instanceof MultiViewApiError ? err.code : 'INTERNAL_ERROR',
          message: err instanceof Error ? err.message : 'Could not approve view.',
        });
      } finally {
        setBusyViewSlot(null);
      }
    },
    [mvSession],
  );

  const handleRegenerateView = useCallback(
    async (slot: ViewSlot, promptHint?: string) => {
      if (!mvSession) return;
      setBusyViewSlot(slot);
      try {
        const updated = await regenerateView(mvSession.id, slot, promptHint);
        setMvSession(updated);
      } catch (err) {
        setSubmitError({
          code: err instanceof MultiViewApiError ? err.code : 'INTERNAL_ERROR',
          message: err instanceof Error ? err.message : 'Could not regenerate view.',
        });
      } finally {
        setBusyViewSlot(null);
      }
    },
    [mvSession],
  );

  const handleBuildCandidates = useCallback(
    async (skipReview: boolean) => {
      if (!mvSession) return;
      setIsBuildingCandidates(true);
      setSubmitError(null);
      try {
        const { session, cacheStats: nextCache } = await buildCandidateModels({
          sessionId: mvSession.id,
          qualityPreset,
          skipReview,
        });
        setMvSession(session);
        setCacheStats(nextCache);
      } catch (err) {
        setSubmitError({
          code: err instanceof MultiViewApiError ? err.code : 'INTERNAL_ERROR',
          message: err instanceof Error ? err.message : 'Failed to build 4 candidates.',
        });
      } finally {
        setIsBuildingCandidates(false);
      }
    },
    [mvSession, qualityPreset],
  );

  const handleSelectCandidate = useCallback(
    async (candidateId: string) => {
      if (!mvSession) return;
      try {
        const updated = await selectCandidate(mvSession.id, candidateId);
        setMvSession(updated);
      } catch {
        // Optimistic ignore if stale
      }
    },
    [mvSession],
  );

  const handleRunBenchmark = useCallback(async (preset: MeshQualityPreset) => {
    const report = await runBenchmark(preset);
    setBenchmarkReport(report);
    const nextCache = await fetchCacheStats();
    setCacheStats(nextCache);
  }, []);

  const handleNewJob = useCallback(() => {
    clearSelection();
    setActiveJobId(null);
    setSimulateFailure('none');
    setMaterialEdit(null);
    setRetextureNotice(null);
    setVersionHistory(null);
    setAnimation({ ...DEFAULT_ANIMATION_SETTINGS });
    setActiveTab('studio');
  }, [clearSelection]);

  const handleDeleteJob = useCallback(
    async (jobId: string) => {
      try {
        await deleteJob(jobId);
        setJobs((prev) => prev.filter((j) => j.id !== jobId));
        if (activeJobId === jobId) setActiveJobId(null);
      } catch {
        // Ignore deletion failures for active jobs.
      }
    },
    [activeJobId],
  );

  const selectedCandidate = mvSession?.candidates.find(
    (c) => c.id === mvSession.selectedCandidateId,
  ) ?? mvSession?.candidates[0] ?? null;

  const viewerModelUrl = selectedCandidate?.exports.glb ?? activeJob?.resultUrl ?? null;
  const viewerDownloadUrl = selectedCandidate?.exports.glb ?? activeJob?.downloadUrl ?? null;
  const viewerExports = selectedCandidate?.exports ?? null;
  const viewerFileName = selectedCandidate
    ? `${selectedFile?.name || 'Multi-view model'} · #${selectedCandidate.rank} ${selectedCandidate.label}`
    : activeJob?.fileName ?? null;
  const viewerModelUsed = selectedCandidate
    ? `${mvSession?.multiviewModelUsed || 'Multi-view'} (${qualityPreset})`
    : activeJob?.modelUsed ?? null;
  const viewerStats = selectedCandidate?.stats ?? activeJob?.stats ?? null;

  // Initialize version history when a model URL first becomes active
  useEffect(() => {
    if (!viewerModelUrl) return;
    setVersionHistory((prev) => {
      if (prev && prev.versions[0]?.modelUrl === viewerModelUrl) return prev;
      const snap = captureSnapshotRef.current?.() ?? null;
      return createInitialHistory({
        label: selectedCandidate ? `#${selectedCandidate.rank} ${selectedCandidate.label}` : 'Original mesh',
        modelUrl: viewerModelUrl,
        snapshotDataUrl: snap,
        animation: { ...animation },
      });
    });
  }, [viewerModelUrl]);

  const scheduleSnapshotCapture = useCallback((versionId: string) => {
    window.setTimeout(() => {
      const snap = captureSnapshotRef.current?.() ?? null;
      if (!snap) return;
      setVersionHistory((prev) => (prev ? attachVersionSnapshot(prev, versionId, snap) : prev));
    }, 180);
  }, []);

  const applyVersionToStudio = useCallback((nextHistory: VersionHistoryState) => {
    setVersionHistory(nextHistory);
    const activeVer = getCurrentVersion(nextHistory);
    if (!activeVer) return;
    setMaterialEdit(activeVer.materialEdit);
    setAnimation({ ...activeVer.animation });
  }, []);

  const handleApplyMaterialPrompt = useCallback(
    async (prompt: string, engine: 'viewer_pbr' | 'hunyuan_paint') => {
      setRetextureNotice(null);
      let nextEdit: MaterialEdit | null = null;

      if (engine === 'hunyuan_paint') {
        setIsApplyingRetexture(true);
        try {
          const response = await requestRetexture(prompt, engine);
          nextEdit = response.materialEdit;
          setRetextureNotice(response.notice);
        } catch (err) {
          setRetextureNotice(
            err instanceof Error ? err.message : 'Unable to reach retexture service.',
          );
          setIsApplyingRetexture(false);
          return;
        } finally {
          setIsApplyingRetexture(false);
        }
      } else {
        nextEdit = parseMaterialPrompt(prompt, 'viewer_pbr');
        if (!nextEdit) {
          setRetextureNotice('Try a color or finish such as "matte red metal" or "brushed gold".');
          return;
        }
      }

      setMaterialEdit(nextEdit);
      setVersionHistory((prev) => {
        const base =
          prev ??
          createInitialHistory({
            label: 'Original mesh',
            modelUrl: viewerModelUrl,
            snapshotDataUrl: captureSnapshotRef.current?.() ?? null,
            animation: { ...animation },
          });
        const updated = commitVersion(base, {
          label: nextEdit!.label,
          kind: nextEdit!.engine === 'hunyuan_paint' ? 'retexture' : 'recolor',
          prompt: nextEdit!.prompt,
          modelUrl: viewerModelUrl,
          materialEdit: nextEdit,
          animation: { ...animation },
        });
        const created = getCurrentVersion(updated);
        if (created) scheduleSnapshotCapture(created.id);
        return updated;
      });
    },
    [animation, scheduleSnapshotCapture, viewerModelUrl],
  );

  const handleResetMaterial = useCallback(() => {
    setMaterialEdit(null);
    setRetextureNotice(null);
    setVersionHistory((prev) => {
      if (!prev) return prev;
      const updated = commitVersion(prev, {
        label: 'Original material',
        kind: 'recolor',
        prompt: null,
        modelUrl: viewerModelUrl,
        materialEdit: null,
        animation: { ...animation },
      });
      const created = getCurrentVersion(updated);
      if (created) scheduleSnapshotCapture(created.id);
      return updated;
    });
  }, [animation, scheduleSnapshotCapture, viewerModelUrl]);

  const handleCommitAnimationVersion = useCallback(() => {
    setVersionHistory((prev) => {
      const base =
        prev ??
        createInitialHistory({
          label: 'Original mesh',
          modelUrl: viewerModelUrl,
          snapshotDataUrl: captureSnapshotRef.current?.() ?? null,
          animation: { ...animation },
        });
      const updated = commitVersion(base, {
        label: `Animation: ${animation.preset}`,
        kind: 'animation',
        prompt: null,
        modelUrl: viewerModelUrl,
        materialEdit,
        animation: { ...animation },
      });
      const created = getCurrentVersion(updated);
      if (created) scheduleSnapshotCapture(created.id);
      return updated;
    });
  }, [animation, materialEdit, scheduleSnapshotCapture, viewerModelUrl]);

  const handleUndo = useCallback(() => {
    setVersionHistory((prev) => {
      if (!prev) return prev;
      const next = undoVersion(prev);
      const activeVer = getCurrentVersion(next);
      if (activeVer) {
        setMaterialEdit(activeVer.materialEdit);
        setAnimation({ ...activeVer.animation });
      }
      return next;
    });
  }, []);

  const handleRedo = useCallback(() => {
    setVersionHistory((prev) => {
      if (!prev) return prev;
      const next = redoVersion(prev);
      const activeVer = getCurrentVersion(next);
      if (activeVer) {
        setMaterialEdit(activeVer.materialEdit);
        setAnimation({ ...activeVer.animation });
      }
      return next;
    });
  }, []);

  const handleJumpToVersion = useCallback(
    (versionId: string) => {
      if (!versionHistory) return;
      applyVersionToStudio(jumpToVersion(versionHistory, versionId));
    },
    [applyVersionToStudio, versionHistory],
  );

  const handleComparePairChange = useCallback((leftId: string, rightId: string) => {
    setVersionHistory((prev) => (prev ? setComparePair(prev, leftId, rightId) : prev));
  }, []);

  // Global Ctrl/Cmd+Z undo and Ctrl/Cmd+Shift+Z / Ctrl/Cmd+Y redo shortcuts
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (!(event.metaKey || event.ctrlKey)) return;
      const key = event.key.toLowerCase();
      if (key === 'z' && !event.shiftKey) {
        event.preventDefault();
        handleUndo();
      } else if ((key === 'z' && event.shiftKey) || key === 'y') {
        event.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleRedo, handleUndo]);

  const isProcessing =
    activeJob?.status === 'queued' || activeJob?.status === 'processing' || isBuildingCandidates;

  return (
    <div className="min-h-screen bg-[#F4F5F7] text-[#111318]">
      <Header
        activeTab={activeTab}
        onTabChange={setActiveTab}
        onNewJob={handleNewJob}
        onOpenTour={() => setTourOpen(true)}
      />

      {activeTab === 'studio' && (
        <main className="mx-auto max-w-[1440px] px-6 py-6 lg:px-8">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <div
              role="tablist"
              aria-label="Studio workspace mode"
              className="flex flex-wrap items-center gap-1 rounded-lg bg-[#E9ECF1] p-1"
            >
              {(
                [
                  { id: 'image', label: 'Image to 3D' },
                  { id: 'code', label: 'Code to 3D' },
                  { id: 'effects', label: 'Effects' },
                  { id: 'fonts', label: 'Fonts' },
                  { id: 'analyzer', label: 'Ideas' },
                  { id: 'portfolio', label: 'Portfolio' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  role="tab"
                  aria-selected={studioMode === m.id}
                  onClick={() => setStudioMode(m.id)}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    studioMode === m.id
                      ? 'bg-white text-[#111318] shadow-xs'
                      : 'text-[#667085] hover:text-[#111318]'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          {studioMode === 'code' ? (
            <CodeTo3DPanel activeModelName={viewerFileName} />
          ) : studioMode === 'effects' ? (
            <EffectsLibraryPanel highlightedIds={highlightedEffectIds} />
          ) : studioMode === 'fonts' ? (
            <FontLabPanel initialPairingId={selectedFontPairingId} />
          ) : studioMode === 'analyzer' ? (
            <IdeaAnalyzerPanel
              onOpenEffects={(ids) => {
                setHighlightedEffectIds(ids);
                setStudioMode('effects');
              }}
              onOpenFontLab={(pairingId) => {
                setSelectedFontPairingId(pairingId);
                setStudioMode('fonts');
              }}
              onBuildPortfolio={(brief) => {
                setPortfolioInitialDoc(createPortfolioFromBrief(brief));
                setStudioMode('portfolio');
              }}
            />
          ) : studioMode === 'portfolio' ? (
            <PortfolioBuilderPanel
              initialDoc={portfolioInitialDoc}
              activeStudioModelUrl={viewerModelUrl}
              activeStudioModelName={viewerFileName}
            />
          ) : (
            <div className="grid items-start gap-6 lg:grid-cols-[400px_1fr]">
            <UploadPanel
              config={config}
              selectedFile={selectedFile}
              previewUrl={previewUrl}
              extraViews={extraViews}
              inspection={inspection}
              warnings={warnings}
              validationError={validationError}
              modelChoice={modelChoice}
              objectType={objectType}
              qualityPreset={qualityPreset}
              backHint={backHint}
              promptMode={promptMode}
              textPrompt={textPrompt}
              simulateFailure={simulateFailure}
              termsAccepted={termsAccepted}
              activeJob={activeJob}
              isSubmitting={isSubmitting}
              isStartingMultiview={isStartingMv}
              submitError={submitError}
              onSelectFile={(f) => void handleSelectFile(f)}
              onAddExtraView={(f, s) => void handleAddExtraView(f, s)}
              onUpdateExtraViewSlot={handleUpdateExtraViewSlot}
              onRemoveExtraView={handleRemoveExtraView}
              onSelectSample={(s) => void handleSelectSample(s)}
              onModelChoiceChange={setModelChoice}
              onObjectTypeChange={setObjectType}
              onQualityPresetChange={setQualityPreset}
              onBackHintChange={setBackHint}
              onPromptModeChange={setPromptMode}
              onTextPromptChange={setTextPrompt}
              onSimulateFailureChange={setSimulateFailure}
              onTermsAcceptedChange={setTermsAccepted}
              onGenerate={() => void handleGenerate()}
              onStartMultiview={() => void handleStartMultiview()}
              onClearFile={clearSelection}
            />

            <div className="flex min-w-0 flex-col gap-6">
              {(mvSession?.fallbackNotice || activeJob?.fallbackReason) && (
                <div
                  role="status"
                  className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-4 py-2.5 text-xs leading-relaxed text-[#92400E]"
                >
                  <span className="font-semibold">Engine fallback active: </span>
                  {mvSession?.fallbackNotice || activeJob?.fallbackReason}
                </div>
              )}
              <ModelViewer3D
                modelUrl={viewerModelUrl}
                downloadUrl={viewerDownloadUrl}
                exportsMap={viewerExports}
                fileName={viewerFileName}
                modelUsed={viewerModelUsed}
                stats={viewerStats}
                storageMode={activeJob?.storageMode ?? config?.storageMode ?? 'local'}
                isProcessing={Boolean(isProcessing)}
                progress={
                  isBuildingCandidates ? 65 : activeJob?.progress ?? 0
                }
                stageLabel={
                  isBuildingCandidates
                    ? 'Ranking 4 candidates & post-processing meshes'
                    : activeJob
                      ? STAGE_LABELS[activeJob.stage]
                      : 'Processing'
                }
                materialEdit={materialEdit}
                animation={animation}
                sourcePreviewUrl={mvSession?.sourceViewUrl ?? previewUrl}
                onOpenEmbed={() => setEmbedModalOpen(true)}
                captureSnapshotRef={captureSnapshotRef}
              />

              <Phase3StudioControls
                hunyuanPaintEnabled={Boolean(config?.hunyuanPaintEnabled)}
                materialEdit={materialEdit}
                animation={animation}
                history={versionHistory}
                isApplyingRetexture={isApplyingRetexture}
                retextureNotice={retextureNotice}
                hasModel={Boolean(viewerModelUrl)}
                onApplyMaterialPrompt={(prompt, engine) =>
                  void handleApplyMaterialPrompt(prompt, engine)
                }
                onResetMaterial={handleResetMaterial}
                onAnimationChange={setAnimation}
                onCommitAnimationVersion={handleCommitAnimationVersion}
                onUndo={handleUndo}
                onRedo={handleRedo}
                onJumpToVersion={handleJumpToVersion}
                onComparePairChange={handleComparePairChange}
                onOpenEmbed={() => setEmbedModalOpen(true)}
              />

              {mvSession && (
                <GeneratedViewsPanel
                  session={mvSession}
                  busySlot={busyViewSlot}
                  isBuildingCandidates={isBuildingCandidates}
                  onApproveView={(slot) => void handleApproveView(slot)}
                  onRegenerateView={(slot, hint) => void handleRegenerateView(slot, hint)}
                  onBuildCandidates={(skip) => void handleBuildCandidates(skip)}
                />
              )}

              {mvSession && mvSession.candidates.length > 0 && (
                <CandidatesPanel
                  candidates={mvSession.candidates}
                  selectedCandidateId={mvSession.selectedCandidateId}
                  qualityPreset={mvSession.qualityPreset}
                  onSelectCandidate={(cid) => void handleSelectCandidate(cid)}
                />
              )}

              <BeforeAfterComparison
                job={activeJob}
                localPreviewUrl={mvSession?.sourceViewUrl ?? previewUrl}
              />
            </div>
          </div>
          )}
        </main>
      )}

      {activeTab === 'gallery' && (
        <div className="mx-auto max-w-[1440px] px-6 py-7 lg:px-8">
          <div className="mb-5 flex flex-wrap gap-1 rounded-lg bg-[#E9ECF1] p-1 w-fit">
            {(
              [
                { id: 'models', label: 'My 3D Models' },
                { id: 'dashboard', label: 'Account & Dashboard' },
                { id: 'status', label: 'Status & Safety' },
                { id: 'glossary', label: 'Glossary' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setGallerySubTab(t.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  gallerySubTab === t.id ? 'bg-white text-[#111318] shadow-xs' : 'text-[#667085] hover:text-[#111318]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          {gallerySubTab === 'models' ? (
            <GalleryView
              jobs={jobs}
              onOpenJob={(job) => {
                setActiveJobId(job.id);
                setMvSession(null);
                setActiveTab('studio');
              }}
              onDeleteJob={(id) => void handleDeleteJob(id)}
            />
          ) : (
            <AccountAndStatusPanel section={gallerySubTab} />
          )}
        </div>
      )}

      {activeTab === 'benchmark' && (
        <BenchmarkView
          report={benchmarkReport}
          cacheStats={cacheStats}
          onRunBenchmark={handleRunBenchmark}
        />
      )}

      {activeTab === 'pipeline' && <PipelineView config={config} />}

      {activeTab === 'tests' && <TestsView />}

      <EmbedModal
        open={embedModalOpen}
        onClose={() => setEmbedModalOpen(false)}
        modelUrl={viewerModelUrl}
        title={viewerFileName || 'Forma3D Model'}
        animation={animation}
        materialEdit={materialEdit}
      />

      <OnboardingTourModal open={tourOpen} onClose={() => setTourOpen(false)} />
      <FloatingFeedbackWidget />
    </div>
  );
}
