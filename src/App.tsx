import { useCallback, useState } from 'react';
import { GestureHandIcon } from './components/GestureIcons';
import { StudioStage } from './components/StudioStage';
import type { CameraStatus, GestureMode } from './types/studio';

const GESTURE_ITEMS: {
  mode: Exclude<GestureMode, 'none'>;
  label: string;
}[] = [
  { mode: 'select', label: '1 · Select' },
  { mode: 'draw', label: '2 · Draw' },
  { mode: 'erase', label: 'Fist · Erase' },
  { mode: 'pause', label: 'Palm · Move' },
];

export default function App() {
  const [cameraRequested, setCameraRequested] = useState(false);
  const [cameraAttempt, setCameraAttempt] = useState(0);
  const [cameraStatus, setCameraStatus] = useState<CameraStatus>('idle');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [mouseMode, setMouseMode] = useState(false);
  const [activeGesture, setActiveGesture] = useState<GestureMode>('none');
  const [hasHand, setHasHand] = useState(false);

  const handleRequestCamera = useCallback(() => {
    setCameraError(null);
    setMouseMode(false);
    setCameraRequested(true);
    setCameraAttempt((n) => n + 1);
  }, []);

  const handleUseMouse = useCallback(() => {
    setCameraRequested(false);
    setMouseMode(true);
  }, []);

  const handleCameraStatusChange = useCallback(
    (status: CameraStatus, error?: string | null) => {
      setCameraStatus(status);
      setCameraError(error ?? null);
    },
    []
  );

  const handleGestureChange = useCallback((gesture: GestureMode, handPresent: boolean) => {
    setActiveGesture(gesture);
    setHasHand(handPresent);
  }, []);

  const cameraIsLive = cameraStatus === 'active';
  const cameraIsBusy =
    cameraIsLive || cameraStatus === 'loading-model' || cameraStatus === 'requesting-camera';

  return (
    <div className="h-dvh overflow-hidden flex flex-col airnova-backdrop text-white">
      {/* Minimal Header with Extracted AirNova Logo & Single Mode Toggle */}
      <header className="flex items-center justify-between gap-4 px-4 sm:px-6 lg:px-8 h-14 sm:h-16 shrink-0">
        <div className="flex items-center gap-2.5 shrink-0">
          <img
            src="/assets/airnova-logo.png"
            alt="AirNova logo"
            className="w-9 h-9 sm:w-10 sm:h-10 object-contain shrink-0"
          />
          <span className="font-display text-xl sm:text-2xl font-bold tracking-tight whitespace-nowrap">
            <span className="text-white">Air</span>
            <span className="bg-gradient-to-r from-[#22D3EE] via-[#38BDF8] to-[#3B82F6] bg-clip-text text-transparent">
              Nova
            </span>
          </span>
        </div>

        <button
          onClick={cameraIsBusy ? handleUseMouse : handleRequestCamera}
          className="px-4 sm:px-5 py-1.5 sm:py-2 rounded-full text-xs font-semibold tracking-wide transition-colors whitespace-nowrap shrink-0 cursor-pointer bg-black border border-pink-400/50 text-white hover:bg-pink-950/70 hover:border-pink-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pink-400"
        >
          {cameraIsBusy ? 'Use Mouse' : 'Start Camera'}
        </button>
      </header>

      {/* Always Side-by-Side: Left White Canvas / Right Live Tracking Camera */}
      <main className="flex-1 min-h-0 px-3 sm:px-5 lg:px-8 pb-2 flex flex-col">
        <StudioStage
          cameraRequested={cameraRequested}
          cameraAttempt={cameraAttempt}
          cameraStatus={cameraStatus}
          cameraError={cameraError}
          mouseMode={mouseMode}
          onRequestCamera={handleRequestCamera}
          onUseMouse={handleUseMouse}
          onCameraStatusChange={handleCameraStatusChange}
          onGestureChange={handleGestureChange}
        />
      </main>

      {/* Whisper-Thin Single-Row 4-Pose Live Legend */}
      <footer className="px-3 sm:px-5 lg:px-8 h-11 shrink-0 flex items-center justify-center overflow-x-auto">
        <div className="flex items-center justify-center gap-x-4 sm:gap-x-7 shrink-0">
          {GESTURE_ITEMS.map((item) => {
            const active = cameraIsLive && hasHand && activeGesture === item.mode;
            return (
              <div
                key={item.mode}
                className={`flex items-center gap-1.5 transition-opacity duration-150 shrink-0 ${
                  active ? 'opacity-100 text-white' : 'opacity-70 text-[#E5C9DA]'
                }`}
              >
                <GestureHandIcon mode={item.mode} active={active} className="w-5 h-5 sm:w-6 sm:h-6" />
                <span className={`text-[11px] sm:text-xs whitespace-nowrap ${active ? 'font-semibold' : 'font-medium'}`}>
                  {item.label}
                </span>
              </div>
            );
          })}
        </div>
      </footer>
    </div>
  );
}
