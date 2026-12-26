import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import {
  AlertCircle,
  Camera,
  CameraOff,
  Circle,
  Minus,
  MousePointer2,
  Palette,
  PenTool,
  RotateCcw,
  SprayCan,
  Square,
  Star,
  Trash2,
  Triangle,
} from 'lucide-react';
import {
  COLOR_PALETTES,
  isShapeTool,
  type CameraStatus,
  type DrawItem,
  type DrawTool,
  type GestureMode,
  type NormalizedLandmark,
} from '../types/studio';
import {
  CursorSmoother,
  GestureStabilizer,
  classifyHandGesture,
} from '../utils/gestures';
import {
  drawHandSkeleton,
  renderDrawItem,
  stampLatestSegment,
} from '../utils/brushRenderer';
import { playChime } from '../utils/sound';

interface StudioStageProps {
  cameraRequested: boolean;
  cameraAttempt: number;
  cameraStatus: CameraStatus;
  cameraError: string | null;
  mouseMode: boolean;
  onRequestCamera: () => void;
  onUseMouse: () => void;
  onCameraStatusChange: (status: CameraStatus, error?: string | null) => void;
  onGestureChange: (gesture: GestureMode, hasHand: boolean) => void;
}

interface AirTargetEntry {
  id: string;
  el: HTMLElement;
  action: () => void;
}

const DWELL_DURATION_MS = 580;
const DWELL_COOLDOWN_MS = 750;
const MAX_HISTORY = 50;

const TOOL_BUTTONS: { id: DrawTool; label: string; icon: React.ReactNode }[] = [
  { id: 'pen', label: 'Pen', icon: <PenTool className="w-4 h-4" /> },
  { id: 'spray', label: 'Spray', icon: <SprayCan className="w-4 h-4" /> },
  { id: 'line', label: 'Line', icon: <Minus className="w-4 h-4" /> },
  { id: 'circle', label: 'Circle', icon: <Circle className="w-4 h-4" /> },
  { id: 'square', label: 'Square', icon: <Square className="w-4 h-4" /> },
  { id: 'triangle', label: 'Triangle', icon: <Triangle className="w-4 h-4" /> },
  { id: 'star', label: 'Star', icon: <Star className="w-4 h-4" /> },
];

const WASM_LOCAL_PATH = '/mediapipe/wasm';
const WASM_CDN_PATH = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/wasm';
const HAND_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

function mapVideoToStage(
  normX: number,
  normY: number,
  videoW: number,
  videoH: number,
  stageW: number,
  stageH: number
): { x: number; y: number } {
  if (!videoW || !videoH || !stageW || !stageH) {
    return { x: 1 - normX, y: normY };
  }
  const vAspect = videoW / videoH;
  const sAspect = stageW / stageH;

  let scale = 1;
  let offsetX = 0;
  let offsetY = 0;

  if (vAspect > sAspect) {
    scale = stageH / videoH;
    offsetX = (videoW * scale - stageW) / 2;
  } else {
    scale = stageW / videoW;
    offsetY = (videoH * scale - stageH) / 2;
  }

  const mirroredX = 1 - normX;
  const x = (mirroredX * videoW * scale - offsetX) / stageW;
  const y = (normY * videoH * scale - offsetY) / stageH;

  return {
    x: Math.min(1, Math.max(0, x)),
    y: Math.min(1, Math.max(0, y)),
  };
}

async function openCameraStream(): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Your browser does not support webcam access.');
  }

  const constraintSets: MediaStreamConstraints[] = [
    {
      video: {
        facingMode: 'user',
        width: { ideal: 640 },
        height: { ideal: 480 },
      },
      audio: false,
    },
    {
      video: {
        width: { ideal: 640 },
        height: { ideal: 480 },
      },
      audio: false,
    },
    {
      video: true,
      audio: false,
    },
  ];

  let lastError: unknown = null;
  for (const constraints of constraintSets) {
    try {
      return await navigator.mediaDevices.getUserMedia(constraints);
    } catch (err) {
      lastError = err;
      if (
        err instanceof DOMException &&
        (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError')
      ) {
        throw err;
      }
    }
  }
  throw lastError ?? new Error('Unable to access webcam.');
}

async function waitForVideoReady(video: HTMLVideoElement, stream: MediaStream): Promise<void> {
  // Set DOM properties directly before attaching stream for broad browser compatibility
  video.muted = true;
  video.defaultMuted = true;
  video.playsInline = true;
  video.autoplay = true;
  video.srcObject = stream;

  await new Promise<void>((resolve) => {
    if (video.readyState >= 1 && video.videoWidth > 0) {
      resolve();
      return;
    }
    const timer = window.setTimeout(finish, 3500);
    function finish() {
      window.clearTimeout(timer);
      video.removeEventListener('loadedmetadata', finish);
      video.removeEventListener('canplay', finish);
      resolve();
    }
    video.addEventListener('loadedmetadata', finish);
    video.addEventListener('canplay', finish);
  });

  try {
    await video.play();
  } catch {
    // Some browsers require a brief retry right after metadata loads
    await new Promise((r) => window.setTimeout(r, 150));
    await video.play().catch(() => {});
  }

  // Wait briefly for the first real decoded frame so we never reveal an empty frame
  if (video.readyState < 2 || video.videoWidth === 0) {
    await new Promise<void>((resolve) => {
      const timer = window.setTimeout(finish, 3500);
      function finish() {
        window.clearTimeout(timer);
        video.removeEventListener('loadeddata', finish);
        video.removeEventListener('playing', finish);
        resolve();
      }
      video.addEventListener('loadeddata', finish);
      video.addEventListener('playing', finish);
    });
  }
}

function getFriendlyCameraError(err: unknown): string {
  if (err instanceof DOMException) {
    if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
      return 'Allow camera access in your browser address bar, then tap Try again.';
    }
    if (err.name === 'NotReadableError' || err.name === 'TrackStartError') {
      return 'Your camera is busy in another app (like Zoom, Teams, or another tab). Close it and try again.';
    }
    if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
      return 'No webcam was found on this device. You can still draw with your mouse.';
    }
  }
  return 'Camera could not be opened. You can still draw with your mouse.';
}

function isVideoFrameBlack(video: HTMLVideoElement, sampleCanvas: HTMLCanvasElement): boolean {
  if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
    return true;
  }
  const ctx = sampleCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return false;
  try {
    ctx.drawImage(video, 0, 0, sampleCanvas.width, sampleCanvas.height);
    const { data } = ctx.getImageData(0, 0, sampleCanvas.width, sampleCanvas.height);
    let totalLuma = 0;
    let maxChannel = 0;
    const pixels = data.length / 4;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      totalLuma += 0.299 * r + 0.587 * g + 0.114 * b;
      if (r > maxChannel) maxChannel = r;
      if (g > maxChannel) maxChannel = g;
      if (b > maxChannel) maxChannel = b;
    }
    const avgLuma = totalLuma / Math.max(1, pixels);
    return avgLuma < 2.2 && maxChannel < 8;
  } catch {
    return false;
  }
}

export const StudioStage: React.FC<StudioStageProps> = ({
  cameraRequested,
  cameraAttempt,
  cameraStatus,
  cameraError,
  mouseMode,
  onRequestCamera,
  onUseMouse,
  onCameraStatusChange,
  onGestureChange,
}) => {
  const [paletteIndex, setPaletteIndex] = useState(0);
  const currentPalette = COLOR_PALETTES[paletteIndex];

  const [selectedColor, setSelectedColor] = useState(COLOR_PALETTES[0].swatches[0].hex);
  const [selectedTool, setSelectedTool] = useState<DrawTool>('pen');
  const [brushSize, setBrushSize] = useState<number>(10);
  const [hoveredTargetId, setHoveredTargetId] = useState<string | null>(null);
  const [modelStatus, setModelStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [cameraDarkWarning, setCameraDarkWarning] = useState(false);

  // Refs for DOM elements & canvases
  const paintPaneRef = useRef<HTMLDivElement | null>(null);
  const trackingPaneRef = useRef<HTMLDivElement | null>(null);
  const sliderTrackRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const whiteCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const whiteOverlayRef = useRef<HTMLCanvasElement | null>(null);
  const cameraArtRef = useRef<HTMLCanvasElement | null>(null);
  const cameraOverlayRef = useRef<HTMLCanvasElement | null>(null);

  // Offscreen high-speed committed buffer so completed strokes never lag redraws
  const committedCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const itemsRef = useRef<DrawItem[]>([]);
  const activeItemRef = useRef<DrawItem | null>(null);
  const isPointerDownRef = useRef(false);

  const landmarkerRef = useRef<HandLandmarker | null>(null);
  const modelPromiseRef = useRef<Promise<HandLandmarker> | null>(null);
  const modelDelegateRef = useRef<'GPU' | 'CPU'>('GPU');
  const isUnmountedRef = useRef(false);
  const streamRef = useRef<MediaStream | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const lastVideoTimeRef = useRef(-1);
  const lastTimestampRef = useRef(0);
  const sampleCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const stabilizerRef = useRef(new GestureStabilizer(4));
  const smootherRef = useRef(new CursorSmoother());
  const lastGestureRef = useRef<GestureMode>('none');
  const lastHasHandRef = useRef(false);

  const targetsRef = useRef<Map<string, AirTargetEntry>>(new Map());
  const dwellRef = useRef<{
    targetId: string | null;
    startedAt: number;
    cooldownUntil: number;
  }>({ targetId: null, startedAt: 0, cooldownUntil: 0 });

  // Always keep latest tool/color/size inside refs for RAF loop
  const stateRef = useRef({
    selectedColor,
    selectedTool,
    brushSize,
    paletteIndex,
  });
  stateRef.current = { selectedColor, selectedTool, brushSize, paletteIndex };

  // Ensure offscreen buffers exist
  const getCommittedCanvas = useCallback(() => {
    if (!committedCanvasRef.current) {
      committedCanvasRef.current = document.createElement('canvas');
      committedCanvasRef.current.width = 960;
      committedCanvasRef.current.height = 720;
    }
    return committedCanvasRef.current;
  }, []);

  const getActiveCanvas = useCallback(() => {
    if (!activeCanvasRef.current) {
      activeCanvasRef.current = document.createElement('canvas');
      activeCanvasRef.current.width = 960;
      activeCanvasRef.current.height = 720;
    }
    return activeCanvasRef.current;
  }, []);

  const compositeArtToBothPanes = useCallback(() => {
    const committed = getCommittedCanvas();
    const active = getActiveCanvas();

    const drawToTarget = (canvas: HTMLCanvasElement | null) => {
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(committed, 0, 0, canvas.width, canvas.height);
      if (activeItemRef.current) {
        ctx.drawImage(active, 0, 0, canvas.width, canvas.height);
      }
    };

    drawToTarget(whiteCanvasRef.current);
    drawToTarget(cameraArtRef.current);
  }, [getActiveCanvas, getCommittedCanvas]);

  const rebuildCommittedBuffer = useCallback(() => {
    const committed = getCommittedCanvas();
    const ctx = committed.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, committed.width, committed.height);
    for (const item of itemsRef.current) {
      renderDrawItem(ctx, item, committed.width, committed.height);
    }
    compositeArtToBothPanes();
  }, [compositeArtToBothPanes, getCommittedCanvas]);

  const updateActivePreview = useCallback(
    (incremental: boolean) => {
      const active = getActiveCanvas();
      const ctx = active.getContext('2d');
      if (!ctx) return;
      const item = activeItemRef.current;
      if (!item) {
        ctx.clearRect(0, 0, active.width, active.height);
        compositeArtToBothPanes();
        return;
      }

      if (item.isEraser) {
        // Erase directly on committed buffer for instant WYSIWYG visual response
        const committed = getCommittedCanvas();
        const cCtx = committed.getContext('2d');
        if (cCtx) {
          stampLatestSegment(cCtx, item, committed.width, committed.height);
        }
        ctx.clearRect(0, 0, active.width, active.height);
      } else if (isShapeTool(item.tool) || !incremental) {
        ctx.clearRect(0, 0, active.width, active.height);
        renderDrawItem(ctx, item, active.width, active.height);
      } else {
        stampLatestSegment(ctx, item, active.width, active.height);
      }
      compositeArtToBothPanes();
    },
    [compositeArtToBothPanes, getActiveCanvas, getCommittedCanvas]
  );

  const commitActiveItem = useCallback(() => {
    const item = activeItemRef.current;
    if (!item || item.points.length === 0) {
      activeItemRef.current = null;
      return;
    }

    // For shapes, avoid accidental tiny dot commits on jitter
    if (isShapeTool(item.tool) && item.points.length >= 2) {
      const p0 = item.points[0];
      const p1 = item.points[item.points.length - 1];
      if (Math.hypot(p1.x - p0.x, p1.y - p0.y) < 0.025) {
        activeItemRef.current = null;
        const active = getActiveCanvas();
        active.getContext('2d')?.clearRect(0, 0, active.width, active.height);
        compositeArtToBothPanes();
        return;
      }
    }

    itemsRef.current.push(item);
    if (itemsRef.current.length > MAX_HISTORY) {
      itemsRef.current.shift();
      rebuildCommittedBuffer();
    } else if (!item.isEraser) {
      const committed = getCommittedCanvas();
      const cCtx = committed.getContext('2d');
      if (cCtx) {
        renderDrawItem(cCtx, item, committed.width, committed.height);
      }
    }

    activeItemRef.current = null;
    const active = getActiveCanvas();
    active.getContext('2d')?.clearRect(0, 0, active.width, active.height);
    compositeArtToBothPanes();
  }, [compositeArtToBothPanes, getActiveCanvas, getCommittedCanvas, rebuildCommittedBuffer]);

  const handleUndo = useCallback(() => {
    if (itemsRef.current.length === 0) return;
    itemsRef.current.pop();
    rebuildCommittedBuffer();
    playChime('undo', true);
  }, [rebuildCommittedBuffer]);

  const handleClear = useCallback(() => {
    itemsRef.current = [];
    activeItemRef.current = null;
    const active = getActiveCanvas();
    active.getContext('2d')?.clearRect(0, 0, active.width, active.height);
    rebuildCommittedBuffer();
    playChime('clear', true);
  }, [getActiveCanvas, rebuildCommittedBuffer]);

  const handleCyclePalette = useCallback(() => {
    setPaletteIndex((prev) => {
      const nextIdx = (prev + 1) % COLOR_PALETTES.length;
      setSelectedColor(COLOR_PALETTES[nextIdx].swatches[0].hex);
      return nextIdx;
    });
    playChime('select', true);
  }, []);

  const registerTarget = useCallback(
    (id: string, action: () => void) => (el: HTMLElement | null) => {
      if (el) {
        targetsRef.current.set(id, { id, el, action });
      } else {
        targetsRef.current.delete(id);
      }
    },
    []
  );

  // Sync display canvas resolutions smoothly with container sizes
  const resizeDisplayCanvases = useCallback(() => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const syncPane = (
      pane: HTMLDivElement | null,
      art: HTMLCanvasElement | null,
      overlay: HTMLCanvasElement | null
    ) => {
      if (!pane || !art || !overlay) return;
      const r = pane.getBoundingClientRect();
      const w = Math.max(1, Math.round(r.width * dpr));
      const h = Math.max(1, Math.round(r.height * dpr));
      if (art.width !== w || art.height !== h) {
        art.width = w;
        art.height = h;
      }
      if (overlay.width !== w || overlay.height !== h) {
        overlay.width = w;
        overlay.height = h;
      }
    };

    syncPane(paintPaneRef.current, whiteCanvasRef.current, whiteOverlayRef.current);
    syncPane(trackingPaneRef.current, cameraArtRef.current, cameraOverlayRef.current);
    compositeArtToBothPanes();
  }, [compositeArtToBothPanes]);

  useEffect(() => {
    resizeDisplayCanvases();
    const ro = new ResizeObserver(() => resizeDisplayCanvases());
    if (paintPaneRef.current) ro.observe(paintPaneRef.current);
    if (trackingPaneRef.current) ro.observe(trackingPaneRef.current);
    return () => ro.disconnect();
  }, [resizeDisplayCanvases]);

  // Pre-load MediaPipe HandLandmarker model with local WASM -> CDN fallback and GPU -> CPU fallback
  const ensureModelLoaded = useCallback((forceCpu = false): Promise<HandLandmarker> => {
    if (!forceCpu && landmarkerRef.current) {
      return Promise.resolve(landmarkerRef.current);
    }
    if (!forceCpu && modelPromiseRef.current) {
      return modelPromiseRef.current;
    }

    if (forceCpu && landmarkerRef.current) {
      try {
        landmarkerRef.current.close();
      } catch {
        // Ignore close errors from a broken WebGL context
      }
      landmarkerRef.current = null;
      modelPromiseRef.current = null;
    }

    if (!isUnmountedRef.current) {
      setModelStatus('loading');
    }

    const promise = (async () => {
      const wasmPaths = [WASM_LOCAL_PATH, WASM_CDN_PATH];
      const delegates: ('GPU' | 'CPU')[] = forceCpu ? ['CPU'] : ['GPU', 'CPU'];

      let lastErr: unknown = null;
      for (const wasmPath of wasmPaths) {
        let vision: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>;
        try {
          vision = await FilesetResolver.forVisionTasks(wasmPath);
        } catch (err) {
          lastErr = err;
          continue;
        }

        for (const delegate of delegates) {
          try {
            const instance = await HandLandmarker.createFromOptions(vision, {
              baseOptions: { modelAssetPath: HAND_MODEL_URL, delegate },
              runningMode: 'VIDEO',
              numHands: 1,
              minHandDetectionConfidence: 0.42,
              minHandPresenceConfidence: 0.42,
              minTrackingConfidence: 0.4,
            });
            landmarkerRef.current = instance;
            modelDelegateRef.current = delegate;
            if (!isUnmountedRef.current) {
              setModelStatus('ready');
            }
            return instance;
          } catch (err) {
            lastErr = err;
          }
        }
      }

      throw lastErr ?? new Error('Hand tracking model could not be loaded.');
    })();

    modelPromiseRef.current = promise;
    promise.catch(() => {
      modelPromiseRef.current = null;
      if (!isUnmountedRef.current) {
        setModelStatus('error');
      }
    });
    return promise;
  }, []);

  const handleRetryModel = useCallback(() => {
    ensureModelLoaded(true).catch(() => {});
  }, [ensureModelLoaded]);

  useEffect(() => {
    isUnmountedRef.current = false;
    // Silent background warm-up so hand tracking locks quickly without blocking the camera
    ensureModelLoaded().catch(() => {});
    return () => {
      isUnmountedRef.current = true;
    };
  }, [ensureModelLoaded]);

  // Keyboard shortcut Ctrl/Cmd+Z
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        handleUndo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleUndo]);

  const checkDwell = useCallback(
    (normX: number, normY: number, now: number): { progress: number; onTarget: boolean } => {
      const pane = trackingPaneRef.current;
      if (!pane) return { progress: 0, onTarget: false };
      const pRect = pane.getBoundingClientRect();
      const clientX = pRect.left + normX * pRect.width;
      const clientY = pRect.top + normY * pRect.height;

      // Allow pointing 1 finger directly along the brush size slider bar to scrub smoothly
      const sliderEl = sliderTrackRef.current;
      if (sliderEl) {
        const sr = sliderEl.getBoundingClientRect();
        if (
          clientX >= sr.left - 6 &&
          clientX <= sr.right + 6 &&
          clientY >= sr.top - 12 &&
          clientY <= sr.bottom + 12
        ) {
          const t = Math.min(1, Math.max(0, (clientX - sr.left) / Math.max(1, sr.width)));
          const nextSize = Math.round(2 + t * 38);
          setBrushSize(nextSize);
          if (dwellRef.current.targetId !== null) {
            dwellRef.current.targetId = null;
            setHoveredTargetId(null);
          }
          return { progress: 0, onTarget: true };
        }
      }

      let matched: AirTargetEntry | null = null;
      const pad = 10;
      for (const entry of targetsRef.current.values()) {
        const r = entry.el.getBoundingClientRect();
        if (
          clientX >= r.left - pad &&
          clientX <= r.right + pad &&
          clientY >= r.top - pad &&
          clientY <= r.bottom + pad
        ) {
          matched = entry;
          break;
        }
      }

      const d = dwellRef.current;
      if (!matched) {
        if (d.targetId !== null) {
          d.targetId = null;
          setHoveredTargetId(null);
        }
        return { progress: 0, onTarget: false };
      }

      if (d.targetId !== matched.id) {
        d.targetId = matched.id;
        d.startedAt = now;
        setHoveredTargetId(matched.id);
      }

      if (now < d.cooldownUntil) {
        return { progress: 0, onTarget: true };
      }

      const progress = Math.min(1, (now - d.startedAt) / DWELL_DURATION_MS);
      if (progress >= 1) {
        matched.action();
        d.cooldownUntil = now + DWELL_COOLDOWN_MS;
        d.startedAt = now;
      }

      return { progress, onTarget: true };
    },
    []
  );

  // Camera + Hand Tracking loop (camera appears immediately; tracker runs independently)
  useEffect(() => {
    if (!cameraRequested) {
      if (rafIdRef.current) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
      for (const c of [whiteOverlayRef.current, cameraOverlayRef.current]) {
        c?.getContext('2d')?.clearRect(0, 0, c.width, c.height);
      }
      commitActiveItem();
      stabilizerRef.current.reset();
      smootherRef.current.reset();
      lastGestureRef.current = 'none';
      lastHasHandRef.current = false;
      lastVideoTimeRef.current = -1;
      setCameraDarkWarning(false);
      onCameraStatusChange('idle', null);
      onGestureChange('none', false);
      return;
    }

    let cancelled = false;
    let blackCheckTimer: number | null = null;
    let consecutiveBlackChecks = 0;
    let fallbackTriggered = false;
    let videoTrack: MediaStreamTrack | null = null;

    const handleTrackEnded = () => {
      if (cancelled) return;
      setCameraDarkWarning(false);
      onCameraStatusChange(
        'error',
        'Camera disconnected or stopped by another app. Click Try again to reconnect.'
      );
    };

    const start = async () => {
      try {
        setCameraDarkWarning(false);
        onCameraStatusChange('requesting-camera', null);

        // Start loading hand tracker in the background without blocking camera display
        ensureModelLoaded().catch(() => {});

        // Open the camera first so the live video appears immediately
        const stream = await openCameraStream();

        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        const tracks = stream.getVideoTracks();
        if (tracks.length === 0) {
          stream.getTracks().forEach((t) => t.stop());
          throw new Error('No video track received from webcam.');
        }

        videoTrack = tracks[0];
        videoTrack.addEventListener('ended', handleTrackEnded);

        const video = videoRef.current;
        if (!video) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        await waitForVideoReady(video, stream);

        if (cancelled) return;

        lastVideoTimeRef.current = -1;
        onCameraStatusChange('active', null);

        // Lightweight black-frame monitor (alerts user cleanly if camera lens is blocked/frozen)
        if (!sampleCanvasRef.current) {
          const sc = document.createElement('canvas');
          sc.width = 16;
          sc.height = 12;
          sampleCanvasRef.current = sc;
        }

        const runBlackCheck = () => {
          if (cancelled) return;
          const v = videoRef.current;
          const sc = sampleCanvasRef.current;
          if (v && sc) {
            const isBlack = isVideoFrameBlack(v, sc);
            if (isBlack) {
              consecutiveBlackChecks += 1;
              if (consecutiveBlackChecks >= 3) {
                setCameraDarkWarning(true);
              }
            } else {
              consecutiveBlackChecks = 0;
              setCameraDarkWarning(false);
            }
          }
          blackCheckTimer = window.setTimeout(runBlackCheck, 1100);
        };
        blackCheckTimer = window.setTimeout(runBlackCheck, 1600);

        const drawCursorOnOverlay = (
          ctx: CanvasRenderingContext2D,
          w: number,
          h: number,
          nx: number,
          ny: number,
          gesture: GestureMode,
          dwellProgress: number,
          onTarget: boolean,
          isWhitePane: boolean
        ) => {
          const cx = nx * w;
          const cy = ny * h;
          const { selectedColor: color, brushSize: size } = stateRef.current;
          const scaleFactor = Math.max(0.75, w / 760);

          ctx.save();

          if (gesture === 'draw') {
            const r = Math.max(5, (size * scaleFactor) / 2);
            ctx.beginPath();
            ctx.arc(cx, cy, r + 4, 0, Math.PI * 2);
            ctx.strokeStyle = isWhitePane ? 'rgba(20,20,19,0.55)' : 'rgba(255,255,255,0.9)';
            ctx.lineWidth = 1.8;
            ctx.stroke();

            ctx.beginPath();
            ctx.arc(cx, cy, r, 0, Math.PI * 2);
            ctx.fillStyle = color;
            ctx.fill();
          } else if (gesture === 'select') {
            const r = onTarget ? 22 : 12;
            ctx.beginPath();
            ctx.arc(cx, cy, r, 0, Math.PI * 2);
            ctx.strokeStyle = onTarget
              ? '#8B5CF6'
              : isWhitePane
              ? 'rgba(21,23,43,0.45)'
              : 'rgba(255,255,255,0.9)';
            ctx.lineWidth = onTarget ? 2.2 : 1.8;
            ctx.fillStyle = onTarget ? 'rgba(139,92,246,0.2)' : 'transparent';
            ctx.fill();
            ctx.stroke();

            if (dwellProgress > 0 && onTarget) {
              ctx.beginPath();
              ctx.arc(
                cx,
                cy,
                r + 5,
                -Math.PI / 2,
                -Math.PI / 2 + dwellProgress * Math.PI * 2
              );
              ctx.strokeStyle = '#C026D3';
              ctx.lineWidth = 3.2;
              ctx.lineCap = 'round';
              ctx.stroke();
            }

            ctx.beginPath();
            ctx.arc(cx, cy, 3, 0, Math.PI * 2);
            ctx.fillStyle = isWhitePane ? '#141413' : '#FFFFFF';
            ctx.fill();
          } else if (gesture === 'erase') {
            const r = (size * scaleFactor * 3.8) / 2;
            ctx.beginPath();
            ctx.arc(cx, cy, r, 0, Math.PI * 2);
            ctx.fillStyle = isWhitePane ? 'rgba(20,20,19,0.06)' : 'rgba(255,255,255,0.18)';
            ctx.strokeStyle = isWhitePane ? '#9E2A2B' : '#FFFFFF';
            ctx.lineWidth = 2;
            ctx.setLineDash([5, 4]);
            ctx.fill();
            ctx.stroke();
          } else if (gesture === 'pause') {
            ctx.beginPath();
            ctx.arc(cx, cy, 9, 0, Math.PI * 2);
            ctx.strokeStyle = isWhitePane ? 'rgba(20,20,19,0.28)' : 'rgba(255,255,255,0.6)';
            ctx.lineWidth = 1.6;
            ctx.stroke();
          }

          ctx.restore();
        };

        const tick = () => {
          if (cancelled) return;
          rafIdRef.current = requestAnimationFrame(tick);

          const v = videoRef.current;
          const camOverlay = cameraOverlayRef.current;
          const wOverlay = whiteOverlayRef.current;
          const landmarker = landmarkerRef.current;

          if (!v || !camOverlay || !wOverlay || !landmarker) return;
          if (v.readyState < 2 || v.videoWidth === 0 || v.videoHeight === 0) return;

          if (v.currentTime === lastVideoTimeRef.current) return;
          lastVideoTimeRef.current = v.currentTime;

          // Ensure strictly monotonic timestamp so MediaPipe never throws mismatch errors
          const now = Math.max(performance.now(), lastTimestampRef.current + 1);
          lastTimestampRef.current = now;

          let result: ReturnType<HandLandmarker['detectForVideo']>;
          try {
            result = landmarker.detectForVideo(v, now);
          } catch {
            // If WebGL GPU delegate fails at runtime on a laptop GPU, silently switch to CPU
            if (modelDelegateRef.current === 'GPU' && !fallbackTriggered) {
              fallbackTriggered = true;
              ensureModelLoaded(true).catch(() => {});
            }
            return;
          }

          const cCtx = camOverlay.getContext('2d');
          const wCtx = wOverlay.getContext('2d');
          if (!cCtx || !wCtx) return;

          cCtx.clearRect(0, 0, camOverlay.width, camOverlay.height);
          wCtx.clearRect(0, 0, wOverlay.width, wOverlay.height);

          const { selectedColor: color, selectedTool: tool, brushSize: size } = stateRef.current;

          if (result.landmarks && result.landmarks.length > 0) {
            const lms = result.landmarks[0] as NormalizedLandmark[];
            const raw = classifyHandGesture(lms, false);
            const gesture = stabilizerRef.current.update(raw.gesture);

            const m = mapVideoToStage(
              raw.rawCursor.x,
              raw.rawCursor.y,
              v.videoWidth,
              v.videoHeight,
              camOverlay.width,
              camOverlay.height
            );
            const pos = smootherRef.current.smooth(m.x, m.y);

            // Delicate skeleton on tracking view
            const mappedLms = lms.map((lm) => ({
              ...mapVideoToStage(
                lm.x,
                lm.y,
                v.videoWidth,
                v.videoHeight,
                camOverlay.width,
                camOverlay.height
              ),
              z: lm.z,
            }));
            drawHandSkeleton(
              cCtx,
              mappedLms,
              camOverlay.width,
              camOverlay.height,
              gesture === 'select' ? '#C026D3' : gesture === 'erase' ? '#E11D48' : color
            );

            let dwellProgress = 0;
            let onTarget = false;

            if (gesture === 'select') {
              if (activeItemRef.current) {
                commitActiveItem();
              }
              const hit = checkDwell(pos.x, pos.y, now);
              dwellProgress = hit.progress;
              onTarget = hit.onTarget;
            } else {
              if (dwellRef.current.targetId !== null) {
                dwellRef.current.targetId = null;
                setHoveredTargetId(null);
              }

              if (gesture === 'draw' || gesture === 'erase') {
                const isEraser = gesture === 'erase';
                const current = activeItemRef.current;

                if (
                  !current ||
                  current.isEraser !== isEraser ||
                  (!isEraser && current.tool !== tool)
                ) {
                  commitActiveItem();
                  activeItemRef.current = {
                    id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                    tool,
                    color,
                    size,
                    isEraser,
                    points: [{ x: pos.x, y: pos.y, seed: Math.random() * 999 }],
                  };
                  updateActivePreview(false);
                } else {
                  const pts = current.points;
                  const last = pts[pts.length - 1];
                  if (Math.hypot(pos.x - last.x, pos.y - last.y) > 0.0025) {
                    if (isShapeTool(current.tool) && !isEraser) {
                      if (pts.length === 1) {
                        pts.push({ x: pos.x, y: pos.y });
                      } else {
                        pts[1] = { x: pos.x, y: pos.y };
                      }
                      updateActivePreview(false);
                    } else {
                      pts.push({ x: pos.x, y: pos.y, seed: Math.random() * 999 });
                      updateActivePreview(true);
                    }
                  }
                }
              } else {
                // open palm -> lift pen / commit shape
                if (activeItemRef.current) {
                  commitActiveItem();
                }
              }
            }

            drawCursorOnOverlay(
              cCtx,
              camOverlay.width,
              camOverlay.height,
              pos.x,
              pos.y,
              gesture,
              dwellProgress,
              onTarget,
              false
            );
            drawCursorOnOverlay(
              wCtx,
              wOverlay.width,
              wOverlay.height,
              pos.x,
              pos.y,
              gesture,
              0,
              false,
              true
            );

            if (lastGestureRef.current !== gesture || !lastHasHandRef.current) {
              lastGestureRef.current = gesture;
              lastHasHandRef.current = true;
              onGestureChange(gesture, true);
            }
          } else {
            if (activeItemRef.current) commitActiveItem();
            if (dwellRef.current.targetId !== null) {
              dwellRef.current.targetId = null;
              setHoveredTargetId(null);
            }
            stabilizerRef.current.update('none');
            smootherRef.current.reset();
            if (lastHasHandRef.current || lastGestureRef.current !== 'none') {
              lastGestureRef.current = 'none';
              lastHasHandRef.current = false;
              onGestureChange('none', false);
            }
          }
        };

        rafIdRef.current = requestAnimationFrame(tick);
      } catch (err) {
        if (cancelled) return;
        setCameraDarkWarning(false);
        onCameraStatusChange('error', getFriendlyCameraError(err));
      }
    };

    start();

    return () => {
      cancelled = true;
      if (blackCheckTimer !== null) {
        window.clearTimeout(blackCheckTimer);
      }
      if (videoTrack) {
        videoTrack.removeEventListener('ended', handleTrackEnded);
      }
      if (rafIdRef.current) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, [
    cameraRequested,
    cameraAttempt,
    checkDwell,
    commitActiveItem,
    ensureModelLoaded,
    onCameraStatusChange,
    onGestureChange,
    updateActivePreview,
  ]);

  // Direct mouse/touch fallback on either pane
  const pointerNorm = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)),
      y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)),
    };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    isPointerDownRef.current = true;
    const p = pointerNorm(e);
    activeItemRef.current = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      tool: stateRef.current.selectedTool,
      color: stateRef.current.selectedColor,
      size: stateRef.current.brushSize,
      isEraser: e.shiftKey,
      points: [{ x: p.x, y: p.y, seed: Math.random() * 999 }],
    };
    updateActivePreview(false);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isPointerDownRef.current || !activeItemRef.current) return;
    const p = pointerNorm(e);
    const cur = activeItemRef.current;
    if (isShapeTool(cur.tool) && !cur.isEraser) {
      if (cur.points.length === 1) cur.points.push({ x: p.x, y: p.y });
      else cur.points[1] = { x: p.x, y: p.y };
      updateActivePreview(false);
    } else {
      cur.points.push({ x: p.x, y: p.y, seed: Math.random() * 999 });
      updateActivePreview(true);
    }
  };

  const onPointerUp = () => {
    if (!isPointerDownRef.current) return;
    isPointerDownRef.current = false;
    commitActiveItem();
  };

  const cameraIsLive = cameraStatus === 'active';

  return (
    <div className="flex-1 min-h-0 grid grid-cols-2 gap-2.5 sm:gap-4 lg:gap-5">
      {/* LEFT: Pure White Canvas inside Multicolor Gradient Border */}
      <div className="min-h-0 h-full rounded-[19px] p-[2.5px] airnova-border-left shadow-[0_10px_32px_rgba(99,102,241,0.14)]">
        <div
          ref={paintPaneRef}
          className="relative w-full h-full rounded-[16.5px] bg-white overflow-hidden"
        >
          <canvas
            ref={whiteCanvasRef}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            className="absolute inset-0 w-full h-full cursor-crosshair touch-none"
          />
          <canvas
            ref={whiteOverlayRef}
            className="absolute inset-0 w-full h-full pointer-events-none"
          />
        </div>
      </div>

      {/* RIGHT: Live Tracking Camera Pane inside Multicolor Gradient Border */}
      <div className="min-h-0 h-full rounded-[19px] p-[2.5px] airnova-border-right shadow-[0_10px_32px_rgba(236,72,153,0.16)]">
        <div
          ref={trackingPaneRef}
          className="relative w-full h-full rounded-[16.5px] bg-[#120810] overflow-hidden select-none"
        >
        <video
          ref={videoRef}
          playsInline
          muted
          autoPlay
          className={`absolute inset-0 w-full h-full object-cover [transform:scaleX(-1)] ${
            cameraIsLive || cameraStatus === 'requesting-camera'
              ? 'opacity-100'
              : 'opacity-0 pointer-events-none'
          }`}
        />

        {/* Mirrored artwork synced 1:1 with the white canvas */}
        <canvas
          ref={cameraArtRef}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          className="absolute inset-0 w-full h-full cursor-crosshair touch-none"
        />

        {/* Live hand skeleton, fingertip cursor & dwell ring */}
        <canvas
          ref={cameraOverlayRef}
          className="absolute inset-0 w-full h-full pointer-events-none"
        />

        {/* Non-blocking status pill above live camera feed */}
        {cameraIsLive && (cameraDarkWarning || modelStatus === 'loading' || modelStatus === 'error') && (
          <div className="absolute top-2.5 left-1/2 -translate-x-1/2 z-30 max-w-[calc(100%-96px)] pointer-events-auto">
            {cameraDarkWarning ? (
              <div className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-[#160A14]/88 backdrop-blur-md border border-pink-400/40 text-white text-[11px] shadow-md">
                <AlertCircle className="w-3.5 h-3.5 text-pink-400 shrink-0" />
                <span className="truncate">Camera is dark — check lens cover or other apps</span>
                <button
                  onClick={onRequestCamera}
                  className="text-pink-300 hover:text-white font-semibold underline shrink-0 cursor-pointer"
                >
                  Retry
                </button>
              </div>
            ) : modelStatus === 'loading' ? (
              <div className="flex items-center gap-2 px-3 py-1 rounded-full bg-[#160A14]/78 backdrop-blur-md border border-white/15 text-white text-[11px] shadow-md">
                <span className="w-3 h-3 rounded-full border-2 border-pink-400/30 border-t-pink-400 animate-spin shrink-0" />
                <span className="whitespace-nowrap">Starting hand tracking…</span>
              </div>
            ) : (
              <div className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-[#160A14]/88 backdrop-blur-md border border-pink-400/40 text-white text-[11px] shadow-md">
                <AlertCircle className="w-3.5 h-3.5 text-pink-400 shrink-0" />
                <span className="truncate">Hand tracker didn&apos;t load</span>
                <button
                  onClick={handleRetryModel}
                  className="text-pink-300 hover:text-white font-semibold underline shrink-0 cursor-pointer"
                >
                  Retry
                </button>
              </div>
            )}
          </div>
        )}

        {/* LEFT Vertical Side Rail: Colors, Palette Switch, Undo & Clear (compact, no scrollbar) */}
        <div className="absolute left-2 top-1/2 -translate-y-1/2 z-20 flex flex-col items-center gap-1 py-1.5 px-1 rounded-full bg-white/92 backdrop-blur-md border border-white/80 shadow-md">
          {currentPalette.swatches.map((swatch) => {
            const active = selectedColor.toLowerCase() === swatch.hex.toLowerCase();
            const hovered = hoveredTargetId === `color-${swatch.id}`;
            return (
              <button
                key={swatch.id}
                ref={registerTarget(`color-${swatch.id}`, () => {
                  setSelectedColor(swatch.hex);
                  playChime('select', true);
                })}
                onClick={() => {
                  setSelectedColor(swatch.hex);
                  playChime('select', true);
                }}
                aria-label={swatch.name}
                title={swatch.name}
                className={`w-5 h-5 sm:w-6 sm:h-6 rounded-full transition-transform cursor-pointer shrink-0 focus-visible:outline-none ${
                  active
                    ? 'scale-110 ring-2 ring-offset-1 ring-offset-white ring-[#8B5CF6]'
                    : hovered
                    ? 'scale-115 ring-2 ring-[#C026D3]'
                    : 'hover:scale-105 ring-1 ring-black/15'
                }`}
                style={{ backgroundColor: swatch.hex }}
              />
            );
          })}

          <div className="w-4 h-px bg-[#CBD5E1] my-0.5 shrink-0" />

          <button
            ref={registerTarget('action-palette', handleCyclePalette)}
            onClick={handleCyclePalette}
            title={`Palette: ${currentPalette.name}`}
            aria-label="Switch color palette"
            className={`w-6 h-6 sm:w-7 sm:h-7 rounded-full flex items-center justify-center text-[#15172B] transition-colors cursor-pointer shrink-0 ${
              hoveredTargetId === 'action-palette'
                ? 'bg-[#8B5CF6]/20 ring-2 ring-[#8B5CF6]'
                : 'hover:bg-black/8'
            }`}
          >
            <Palette className="w-3.5 h-3.5" />
          </button>

          <button
            ref={registerTarget('action-undo', handleUndo)}
            onClick={handleUndo}
            title="Undo"
            aria-label="Undo"
            className={`w-6 h-6 sm:w-7 sm:h-7 rounded-full flex items-center justify-center text-[#15172B] transition-colors cursor-pointer shrink-0 ${
              hoveredTargetId === 'action-undo'
                ? 'bg-[#8B5CF6]/20 ring-2 ring-[#8B5CF6]'
                : 'hover:bg-black/8'
            }`}
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>

          <button
            ref={registerTarget('action-clear', handleClear)}
            onClick={handleClear}
            title="Clear"
            aria-label="Clear canvas"
            className={`w-6 h-6 sm:w-7 sm:h-7 rounded-full flex items-center justify-center text-[#E11D48] transition-colors cursor-pointer shrink-0 ${
              hoveredTargetId === 'action-clear'
                ? 'bg-[#E11D48]/18 ring-2 ring-[#E11D48]'
                : 'hover:bg-[#E11D48]/10'
            }`}
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* RIGHT Vertical Side Rail: Pen, Spray & Shapes (compact, no scrollbar) */}
        <div className="absolute right-2 top-1/2 -translate-y-1/2 z-20 flex flex-col items-center gap-1 py-1.5 px-1 rounded-full bg-white/92 backdrop-blur-md border border-white/80 shadow-md">
          {TOOL_BUTTONS.map((t) => {
            const active = selectedTool === t.id;
            const hovered = hoveredTargetId === `tool-${t.id}`;
            return (
              <button
                key={t.id}
                ref={registerTarget(`tool-${t.id}`, () => {
                  setSelectedTool(t.id);
                  playChime('select', true);
                })}
                onClick={() => {
                  setSelectedTool(t.id);
                  playChime('select', true);
                }}
                title={t.label}
                aria-label={t.label}
                className={`w-6 h-6 sm:w-7 sm:h-7 rounded-full flex items-center justify-center transition-colors cursor-pointer shrink-0 [&_svg]:w-3.5 [&_svg]:h-3.5 ${
                  active
                    ? 'bg-gradient-to-br from-[#6366F1] to-[#D946EF] text-white'
                    : hovered
                    ? 'bg-[#8B5CF6]/20 text-[#15172B] ring-2 ring-[#8B5CF6]'
                    : 'text-[#475569] hover:bg-black/8 hover:text-[#15172B]'
                }`}
              >
                {t.icon}
              </button>
            );
          })}
        </div>

        {/* Bottom Center Brush Size Slider Bar (drag with mouse or point 1 finger across track) */}
        <div className="absolute bottom-2.5 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2.5 px-3 py-1.5 rounded-full bg-white/92 backdrop-blur-md border border-white/80 shadow-md w-[min(230px,calc(100%-96px))]">
          <span
            className="rounded-full shrink-0 ring-1 ring-black/15"
            style={{
              width: `${Math.min(18, Math.max(5, brushSize * 0.45))}px`,
              height: `${Math.min(18, Math.max(5, brushSize * 0.45))}px`,
              backgroundColor: selectedColor,
            }}
            aria-hidden="true"
          />
          <div ref={sliderTrackRef} className="flex-1 flex items-center min-w-[70px]">
            <input
              type="range"
              min={2}
              max={40}
              step={1}
              value={brushSize}
              onChange={(e) => setBrushSize(Number(e.target.value))}
              aria-label="Brush size"
              className="airnova-slider w-full"
              style={{
                background: `linear-gradient(to right, #9D174D 0%, #EC4899 ${
                  ((brushSize - 2) / 38) * 100
                }%, #CBD5E1 ${((brushSize - 2) / 38) * 100}%)`,
              }}
            />
          </div>
          <span className="text-[11px] font-semibold tabular-nums text-[#15172B] w-7 text-right shrink-0">
            {brushSize}px
          </span>
        </div>

        {/* Clean Idle / Loading / Error overlay on Camera Pane */}
        {!cameraIsLive && !mouseMode && (
          <div className="absolute inset-0 z-10 flex items-center justify-center p-6 pointer-events-none">
            <div className="max-w-xs w-full rounded-2xl bg-[#160A14]/92 backdrop-blur-md border border-pink-400/25 p-6 text-center pointer-events-auto shadow-xl space-y-4">
              {cameraStatus === 'loading-model' || cameraStatus === 'requesting-camera' ? (
                <div className="space-y-3 py-2">
                  <div className="w-7 h-7 mx-auto rounded-full border-2 border-pink-400/25 border-t-pink-400 animate-spin" />
                  <p className="text-sm font-medium text-white">
                    {cameraStatus === 'loading-model' ? 'Starting tracker…' : 'Opening camera…'}
                  </p>
                </div>
              ) : cameraStatus === 'error' ? (
                <>
                  <div className="w-10 h-10 mx-auto rounded-full bg-pink-500/15 flex items-center justify-center text-pink-400">
                    <CameraOff className="w-5 h-5" />
                  </div>
                  <p className="text-xs text-[#E5C9DA] leading-relaxed">
                    {cameraError || 'Camera unavailable.'}
                  </p>
                  <div className="flex flex-col gap-2">
                    <button
                      onClick={onRequestCamera}
                      className="w-full py-2.5 rounded-full bg-black border border-pink-400/50 text-white text-xs font-semibold hover:bg-pink-950/80 transition-colors cursor-pointer"
                    >
                      Try again
                    </button>
                    <button
                      onClick={onUseMouse}
                      className="w-full py-2 rounded-full text-xs text-[#E5C9DA] hover:text-white transition-colors cursor-pointer"
                    >
                      Use Mouse
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="w-11 h-11 mx-auto rounded-full bg-pink-500/20 flex items-center justify-center text-pink-300">
                    <Camera className="w-5 h-5" />
                  </div>
                  <div className="space-y-1">
                    <h2 className="font-display text-2xl font-semibold text-white">
                      Hand tracking
                    </h2>
                    <p className="text-xs text-[#D6BACB]">
                      Point with your hand to paint, spray, and place shapes.
                    </p>
                  </div>
                  <div className="flex flex-col gap-2 pt-1">
                    <button
                      onClick={onRequestCamera}
                      className="w-full flex items-center justify-center gap-2 py-2.5 rounded-full bg-gradient-to-r from-[#DB2777] to-[#9D174D] text-white text-xs font-semibold tracking-wide hover:opacity-95 transition-opacity cursor-pointer"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      Start Camera
                    </button>
                    <button
                      onClick={onUseMouse}
                      className="w-full flex items-center justify-center gap-1.5 py-2 rounded-full text-xs text-[#D6BACB] hover:text-white transition-colors cursor-pointer"
                    >
                      <MousePointer2 className="w-3.5 h-3.5" />
                      Use Mouse
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        )}
        </div>
      </div>
    </div>
  );
};
