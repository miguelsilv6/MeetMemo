import { useRef, useState, useEffect, useCallback } from 'react';
import type { ChangeEvent, MouseEvent, RefObject } from 'react';
import { Card, Button } from '@govtechsg/sgds-react';
import {
  Play,
  Pause,
  Volume2,
  VolumeX,
  SkipBack,
  SkipForward,
  ZoomIn,
  ZoomOut,
  Keyboard,
  Gauge,
  Headphones,
  Palette,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import * as api from '../../services/api';
import useCuePoints from '../../hooks/useCuePoints';
import CuePointList from './CuePointList';
import { formatTime } from '../../utils/timeFormat';
import {
  ARROW_SEEK_SECONDS,
  DEFAULT_PLAYBACK_RATE,
  PLAYBACK_RATES,
  ZOOM_LEVELS,
  clampViewStart,
  followViewStart,
  formatPlaybackRate,
  isTypingTarget,
  stepPlaybackRate,
  stepZoom,
  viewSpan,
  zoomViewStart,
  segmentResumePoint,
} from '../../utils/playerView';
import useWaveformPeaks from '../../hooks/useWaveformPeaks';
import useChannelRouting from '../../hooks/useChannelRouting';
import type { ChannelMode } from '../../hooks/useChannelRouting';
import AudioWaveform from './AudioWaveform';
import type { RangePeaks, SpeakerSpan } from './AudioWaveform';

// Resolution of the player's waveform, independent of audio length (and of
// the zoom level: a zoomed view fetches this many peaks for its own range).
const WAVEFORM_BUCKETS = 800;
// Wait for the view to settle (e.g. while panning) before fetching its peaks.
const DETAIL_FETCH_DELAY_MS = 250;
const PLAYBACK_RATE_STORAGE_KEY = 'meetmemo-playback-rate';
const SPEAKER_COLORS_STORAGE_KEY = 'meetmemo-waveform-speaker-colors';

const MAX_ZOOM = ZOOM_LEVELS[ZOOM_LEVELS.length - 1];

function readStoredPlaybackRate(): number {
  try {
    const stored = Number(localStorage.getItem(PLAYBACK_RATE_STORAGE_KEY));
    return (PLAYBACK_RATES as readonly number[]).includes(stored) ? stored : DEFAULT_PLAYBACK_RATE;
  } catch {
    return DEFAULT_PLAYBACK_RATE;
  }
}

function storePlaybackRate(rate: number): void {
  try {
    localStorage.setItem(PLAYBACK_RATE_STORAGE_KEY, String(rate));
  } catch {
    // Storage unavailable (private mode, blocked): the choice just isn't remembered.
  }
}

/** Whether the waveform shows each speaker's colour (on unless turned off). */
function readStoredSpeakerColors(): boolean {
  try {
    return localStorage.getItem(SPEAKER_COLORS_STORAGE_KEY) !== 'off';
  } catch {
    return true;
  }
}

function storeSpeakerColors(on: boolean): void {
  try {
    localStorage.setItem(SPEAKER_COLORS_STORAGE_KEY, on ? 'on' : 'off');
  } catch {
    // Storage unavailable: the choice just isn't remembered.
  }
}

export interface AudioPlayerHandle {
  seekTo: (time: number) => void;
  /** Plays a line from its start (or a little before where it was paused), or pauses it. */
  toggleSegmentPlayback?: (start: number, end: number) => void;
}

interface AudioPlayerProps {
  jobId: string | null;
  onTimeUpdate?: (time: number) => void;
  currentSegmentRef?: RefObject<AudioPlayerHandle | null>;
  /** Who speaks when, to colour the waveform by speaker (a toggle shows with them). */
  speakerSpans?: SpeakerSpan[];
}

type WaveformLayout = 'combined' | 'split';

/** Height of the sticky page header the pinned player sits under. */
function measureHeaderHeight(): number {
  return document.querySelector('.app-header')?.getBoundingClientRect().height ?? 0;
}

/** Channels drawn faded because only the other one is being heard. */
const MUTED_CHANNELS: Record<ChannelMode, number[]> = { stereo: [], left: [1], right: [0] };

/**
 * AudioPlayer component with playback controls and progress tracking.
 * Syncs with transcript segments via onTimeUpdate callback. Supports
 * playback speed, waveform zoom (following the playhead), listening to a
 * single channel, a per-channel waveform and keyboard shortcuts (listed in a
 * panel toggled from the player). When the player scrolls out of view, a
 * compact copy of its main controls is pinned to the top of the page.
 */
export default function AudioPlayer({
  jobId,
  onTimeUpdate,
  currentSegmentRef,
  speakerSpans = [],
}: AudioPlayerProps) {
  const { t, i18n } = useTranslation();
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const progressRef = useRef<HTMLDivElement | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [volume, setVolume] = useState(1);
  const [playbackRate, setPlaybackRate] = useState(readStoredPlaybackRate);
  const [zoom, setZoom] = useState<number>(1);
  const [viewStart, setViewStart] = useState(0);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [channelMode, setChannelMode] = useState<ChannelMode>('stereo');
  const [waveformLayout, setWaveformLayout] = useState<WaveformLayout>('combined');
  const [speakerColors, setSpeakerColors] = useState(readStoredSpeakerColors);
  const toggleSpeakerColors = () => {
    setSpeakerColors((on) => {
      storeSpeakerColors(!on);
      return !on;
    });
  };
  const [pinned, setPinned] = useState(false);
  const [pinnedTop, setPinnedTop] = useState(0);
  const playerRef = useRef<HTMLDivElement | null>(null);

  // Get audio URL
  const audioUrl = jobId ? api.getAudioUrl(jobId) : null;

  const span = viewSpan(duration, zoom);
  const viewEnd = viewStart + span;
  const isZoomed = zoom > 1;

  // Waveform peaks for the whole track (fetched once metadata gives us the
  // duration); falls back to the plain progress bar below while loading, on
  // error, or if there's nothing to show yet.
  const {
    peaks: waveformPeaks,
    channelPeaks: waveformChannelPeaks,
    channels,
  } = useWaveformPeaks(jobId, 0, duration, WAVEFORM_BUCKETS, true);
  const isMultichannel = (channels ?? 1) > 1;

  // Detailed peaks for the zoomed view, fetched once the view stops moving.
  const [detailRange, setDetailRange] = useState<{ start: number; end: number } | null>(null);
  useEffect(() => {
    const timer = setTimeout(
      () => setDetailRange(isZoomed ? { start: viewStart, end: viewEnd } : null),
      DETAIL_FETCH_DELAY_MS
    );
    return () => clearTimeout(timer);
  }, [isZoomed, viewStart, viewEnd]);
  const {
    peaks: detailPeaksList,
    channelPeaks: detailChannelPeaks,
    range: detailPeaksRange,
  } = useWaveformPeaks(
    jobId,
    detailRange?.start ?? 0,
    detailRange?.end ?? 0,
    WAVEFORM_BUCKETS,
    true
  );
  const detailPeaks: RangePeaks | null =
    detailPeaksList && detailPeaksRange
      ? { ...detailPeaksRange, peaks: detailPeaksList, channelPeaks: detailChannelPeaks }
      : null;

  // Listening to one channel (in both ears) and volume/mute go through the
  // Web Audio API; a mono recording always plays as it is.
  const effectiveChannelMode: ChannelMode = isMultichannel ? channelMode : 'stereo';
  const { supported: channelRoutingSupported } = useChannelRouting(
    audioRef,
    effectiveChannelMode,
    volume,
    isMuted
  );
  const effectiveLayout: WaveformLayout = isMultichannel ? waveformLayout : 'combined';

  // Pin a compact copy of the controls under the page header once the player
  // has scrolled up out of view (not when it is merely below the fold).
  useEffect(() => {
    const player = playerRef.current;
    if (!player || typeof IntersectionObserver === 'undefined') return;
    const headerHeight = measureHeaderHeight();
    const observer = new IntersectionObserver(
      ([entry]) => {
        const currentHeaderHeight = measureHeaderHeight();
        setPinned(!entry.isIntersecting && entry.boundingClientRect.top < currentHeaderHeight);
      },
      { rootMargin: `-${Math.round(headerHeight)}px 0px 0px 0px`, threshold: 0 }
    );
    observer.observe(player);
    return () => observer.disconnect();
  }, [jobId]);

  // Keep the pinned bar right under the header, whose height changes with the
  // viewport (e.g. its tagline wraps on a phone).
  useEffect(() => {
    if (!pinned) return;
    const update = () => setPinnedTop(measureHeaderHeight());
    const frame = requestAnimationFrame(update);
    window.addEventListener('resize', update);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', update);
    };
  }, [pinned]);

  // Keep the element's speed in sync (defaultPlaybackRate survives a reload of the source).
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.defaultPlaybackRate = playbackRate;
      audioRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate]);

  // Handle audio metadata loaded
  const handleLoadedMetadata = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = playbackRate;
      setDuration(audioRef.current.duration);
      setIsLoading(false);
    }
  }, [playbackRate]);

  // Handle time update during playback (and after seeking): a zoomed view
  // follows the playhead.
  const handleTimeUpdate = useCallback(() => {
    if (audioRef.current) {
      const time = audioRef.current.currentTime;
      setCurrentTime(time);
      setViewStart((start) => followViewStart(start, duration, zoom, time));
      if (onTimeUpdate) {
        onTimeUpdate(time);
      }
    }
  }, [onTimeUpdate, duration, zoom]);

  // Handle audio ended
  const handleEnded = useCallback(() => {
    setIsPlaying(false);
  }, []);

  // Handle audio error
  const handleError = useCallback(() => {
    setError(t('audioPlayer.loadFailed'));
    setIsLoading(false);
  }, [t]);

  // Handle can play
  const handleCanPlay = useCallback(() => {
    setIsLoading(false);
    setError(null);
  }, []);

  // Toggle play/pause. isPlaying is driven authoritatively by the audio
  // element's onPlay/onPause handlers, so we don't set it optimistically here
  // (a rejected play() would otherwise leave isPlaying stuck true).
  const togglePlay = useCallback(() => {
    if (audioRef.current) {
      if (isPlaying) {
        audioRef.current.pause();
      } else {
        audioRef.current.play().catch((err) => {
          console.error('Playback failed:', err);
          setError(t('audioPlayer.playbackFailed'));
        });
      }
    }
  }, [isPlaying, t]);

  // Toggle mute
  const toggleMute = useCallback(() => {
    setIsMuted((muted) => !muted);
  }, []);

  // Seek to specific time
  const seekTo = useCallback(
    (time: number) => {
      if (audioRef.current) {
        // Before the length is known, the browser starts there once it is.
        audioRef.current.currentTime = Math.max(0, duration ? Math.min(time, duration) : time);
      }
    },
    [duration]
  );

  // Handle progress bar click
  const handleProgressClick = useCallback(
    (e: MouseEvent<HTMLDivElement>) => {
      if (progressRef.current && duration > 0) {
        const rect = progressRef.current.getBoundingClientRect();
        const clickX = e.clientX - rect.left;
        const percentage = clickX / rect.width;
        const newTime = percentage * duration;
        seekTo(newTime);
      }
    },
    [duration, seekTo]
  );

  // Skip backward 10 seconds
  const skipBackward = useCallback(() => {
    seekTo(currentTime - 10);
  }, [currentTime, seekTo]);

  // Skip forward 10 seconds
  const skipForward = useCallback(() => {
    seekTo(currentTime + 10);
  }, [currentTime, seekTo]);

  // Handle volume change
  const handleVolumeChange = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    const newVolume = parseFloat(e.target.value);
    setVolume(newVolume);
    setIsMuted(newVolume === 0);
  }, []);

  const changePlaybackRate = useCallback((rate: number) => {
    setPlaybackRate(rate);
    storePlaybackRate(rate);
  }, []);

  // Zoom in (1) or out (-1), keeping `anchor` (default: the playhead) in place.
  const zoomBy = useCallback(
    (direction: 1 | -1, anchor: number = currentTime) => {
      const nextZoom = stepZoom(zoom, direction);
      if (nextZoom === zoom || duration <= 0) return;
      setViewStart(zoomViewStart(duration, viewStart, zoom, nextZoom, anchor));
      setZoom(nextZoom);
    },
    [zoom, duration, viewStart, currentTime]
  );

  const panBy = useCallback(
    (seconds: number) => {
      setViewStart((start) => clampViewStart(start + seconds, duration, zoom));
    },
    [duration, zoom]
  );

  // Relative seek from the element's own clock: React state only catches up
  // on the next timeupdate, so repeated key presses would otherwise stack
  // on a stale time.
  const seekBy = useCallback(
    (seconds: number) => seekTo((audioRef.current?.currentTime ?? 0) + seconds),
    [seekTo]
  );

  // Plays or pauses the line being edited (Ctrl+Space in its text field).
  const toggleSegmentPlayback = useCallback(
    (start: number, end: number) => {
      const audio = audioRef.current;
      if (!audio) return;
      if (!audio.paused) {
        audio.pause();
        return;
      }
      audio.currentTime = segmentResumePoint(audio.currentTime, start, end);
      audio.play().catch((err) => {
        console.error('Playback failed:', err);
        setError(t('audioPlayer.playbackFailed'));
      });
    },
    [t]
  );

  // Expose seekTo method for external segment clicks
  useEffect(() => {
    if (currentSegmentRef) {
      currentSegmentRef.current = { seekTo, toggleSegmentPlayback };
    }
  }, [currentSegmentRef, seekTo, toggleSegmentPlayback]);

  // Cue points: instants marked to come back to, drawn on the waveform.
  const {
    cuePoints,
    error: cuePointError,
    addedId,
    addCuePoint,
    updateNote,
    removeCuePoint,
  } = useCuePoints(jobId);
  const addCuePointHere = useCallback(() => {
    addCuePoint(audioRef.current?.currentTime ?? 0);
  }, [addCuePoint]);
  const waveformMarkers = cuePoints.map((cue) => ({
    id: cue.id,
    time: cue.position_seconds,
    label: cue.note
      ? `${formatTime(cue.position_seconds)} · ${cue.note}`
      : formatTime(cue.position_seconds),
  }));

  // Keyboard shortcuts. The listener is registered once and reads the latest
  // actions from a ref, so it isn't re-added on every time update.
  const shortcutActionsRef = useRef({
    togglePlay,
    seekBy: (seconds: number) => seekBy(seconds),
    stepRate: (direction: 1 | -1) => changePlaybackRate(stepPlaybackRate(playbackRate, direction)),
    zoomBy,
    addCuePoint: addCuePointHere,
    enabled: !isLoading && !error,
  });
  // The shortcuts panel is shown with "?" too, scrolled into view (the player
  // may be far above, pinned in its compact bar).
  useEffect(() => {
    if (showShortcuts)
      document.getElementById('audio-shortcuts')?.scrollIntoView?.({ block: 'nearest' });
  }, [showShortcuts]);
  useEffect(() => {
    shortcutActionsRef.current = {
      togglePlay,
      seekBy: (seconds: number) => seekBy(seconds),
      stepRate: (direction: 1 | -1) =>
        changePlaybackRate(stepPlaybackRate(playbackRate, direction)),
      zoomBy,
      addCuePoint: addCuePointHere,
      enabled: !isLoading && !error,
    };
  });

  useEffect(() => {
    if (!jobId) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      const actions = shortcutActionsRef.current;
      if (!actions.enabled || e.ctrlKey || e.metaKey || e.altKey) return;
      if (isTypingTarget(e.target)) return;
      // Leave the page alone while a dialog is open (e.g. editing a segment).
      if (document.querySelector('.modal.show')) return;

      switch (e.key) {
        case ' ':
          // A focused button already reacts to Space itself.
          if (e.target instanceof HTMLElement && e.target.closest('button, [role="button"]')) {
            return;
          }
          actions.togglePlay();
          break;
        case 'ArrowLeft':
          actions.seekBy(-ARROW_SEEK_SECONDS);
          break;
        case 'ArrowRight':
          actions.seekBy(ARROW_SEEK_SECONDS);
          break;
        case ',':
          actions.stepRate(-1);
          break;
        case '.':
          actions.stepRate(1);
          break;
        case '-':
          actions.zoomBy(-1);
          break;
        case '+':
        case '=':
          actions.zoomBy(1);
          break;
        case 'm':
        case 'M':
          actions.addCuePoint();
          break;
        case '?':
          setShowShortcuts((shown) => !shown);
          break;
        default:
          return;
      }
      e.preventDefault();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [jobId]);

  // Calculate progress percentage
  const progressPercentage = duration > 0 ? (currentTime / duration) * 100 : 0;

  if (!jobId) {
    return null;
  }

  const keySpace = t('audioPlayer.keySpace');
  const playTitle = `${isPlaying ? t('audioPlayer.pause') : t('audioPlayer.play')} (${keySpace})`;

  const channelTitle = !isMultichannel
    ? t('audioPlayer.monoAudioHint')
    : channelRoutingSupported
      ? t('audioPlayer.channelHint')
      : t('audioPlayer.channelUnsupported');

  const renderSpeedSelect = () => (
    <label
      className={`audio-speed d-flex align-items-center gap-1 ${
        playbackRate !== DEFAULT_PLAYBACK_RATE ? 'audio-speed-changed' : ''
      }`}
      title={`${t('audioPlayer.playbackSpeed')} (, .)`}
    >
      <Gauge size={16} aria-hidden="true" />
      <select
        className="form-select form-select-sm audio-speed-select"
        value={playbackRate}
        onChange={(e) => changePlaybackRate(Number(e.target.value))}
        aria-label={t('audioPlayer.playbackSpeed')}
      >
        {PLAYBACK_RATES.map((rate) => (
          <option key={rate} value={rate}>
            {formatPlaybackRate(rate, i18n.language)}
          </option>
        ))}
      </select>
    </label>
  );

  const renderChannelSelect = () => (
    <label
      className={`audio-channel d-flex align-items-center gap-1 ${
        effectiveChannelMode !== 'stereo' ? 'audio-channel-changed' : ''
      }`}
      title={channelTitle}
    >
      <Headphones size={16} aria-hidden="true" />
      <select
        className="form-select form-select-sm audio-channel-select"
        value={effectiveChannelMode}
        onChange={(e) => setChannelMode(e.target.value as ChannelMode)}
        aria-label={t('audioPlayer.channel')}
        disabled={!isMultichannel || !channelRoutingSupported}
      >
        <option value="stereo">
          {isMultichannel ? t('audioPlayer.channelStereo') : t('audioPlayer.monoAudio')}
        </option>
        {isMultichannel && (
          <>
            <option value="left">{t('audioPlayer.channelLeft')}</option>
            <option value="right">{t('audioPlayer.channelRight')}</option>
          </>
        )}
      </select>
    </label>
  );

  const renderWaveform = (laneHeight?: number) =>
    waveformPeaks && (
      <AudioWaveform
        peaks={waveformPeaks}
        channelPeaks={waveformChannelPeaks}
        layout={effectiveLayout}
        mutedChannels={MUTED_CHANNELS[effectiveChannelMode]}
        duration={duration}
        currentTime={currentTime}
        onSeek={seekTo}
        viewStart={isZoomed ? viewStart : 0}
        viewEnd={isZoomed ? viewEnd : duration}
        detailPeaks={detailPeaks}
        onZoom={zoomBy}
        onPan={panBy}
        laneHeight={laneHeight}
        markers={waveformMarkers}
        speakerSpans={speakerColors ? speakerSpans : undefined}
      />
    );

  return (
    <>
      <div ref={playerRef}>
        <Card className="audio-player-card mb-3">
          <Card.Body className="p-3">
            <div className="audio-player">
              {/* Hidden audio element */}
              <audio
                ref={audioRef}
                src={audioUrl ?? undefined}
                preload="metadata"
                onLoadedMetadata={handleLoadedMetadata}
                onTimeUpdate={handleTimeUpdate}
                onEnded={handleEnded}
                onError={handleError}
                onCanPlay={handleCanPlay}
                onPlay={() => setIsPlaying(true)}
                onPause={() => setIsPlaying(false)}
              />

              {/* Error display */}
              {error && <div className="audio-error text-danger small mb-2">{error}</div>}

              {/* Loading state */}
              {isLoading && !error && (
                <div className="audio-loading text-muted small mb-2">
                  {t('audioPlayer.loading')}
                </div>
              )}

              {/* Progress: waveform when available, falling back to a plain bar */}
              {waveformPeaks && waveformPeaks.length > 0 ? (
                <div className="mb-2">
                  {renderWaveform()}
                  {isZoomed && (
                    <div className="audio-zoom-view d-flex align-items-center gap-2 mt-1">
                      <small className="text-muted audio-zoom-edge">{formatTime(viewStart)}</small>
                      <input
                        type="range"
                        className="audio-zoom-pan flex-grow-1"
                        min={0}
                        max={Math.max(0, duration - span)}
                        step={span / 100 || 1}
                        value={viewStart}
                        onChange={(e) => panBy(Number(e.target.value) - viewStart)}
                        aria-label={t('audioPlayer.panView')}
                        title={t('audioPlayer.viewRange', {
                          start: formatTime(viewStart),
                          end: formatTime(viewEnd),
                        })}
                      />
                      <small className="text-muted audio-zoom-edge">{formatTime(viewEnd)}</small>
                    </div>
                  )}
                </div>
              ) : (
                <div
                  ref={progressRef}
                  className="audio-progress-container"
                  onClick={handleProgressClick}
                  role="slider"
                  aria-label={t('audioPlayer.progress')}
                  aria-valuenow={currentTime}
                  aria-valuemin={0}
                  aria-valuemax={duration}
                  tabIndex={0}
                >
                  <div className="audio-progress-bar">
                    <div
                      className="audio-progress-fill"
                      style={{ width: `${progressPercentage}%` }}
                    />
                    <div
                      className="audio-progress-handle"
                      style={{ left: `${progressPercentage}%` }}
                    />
                  </div>
                </div>
              )}

              {/* Time display */}
              <div className="audio-time-display d-flex justify-content-between mb-2">
                <small className="text-muted">{formatTime(currentTime)}</small>
                <small className="text-muted">{formatTime(duration)}</small>
              </div>

              {/* Controls and tools: one line under the waveform when there is room */}
              <div className="audio-controls-bar">
                <div className="audio-controls d-flex align-items-center justify-content-center gap-2">
                  {/* Skip backward */}
                  <Button
                    variant="link"
                    size="sm"
                    className="audio-control-btn p-1"
                    onClick={skipBackward}
                    title={t('audioPlayer.skipBack')}
                    disabled={isLoading}
                  >
                    <SkipBack size={18} />
                  </Button>

                  {/* Play/Pause */}
                  <Button
                    variant="primary"
                    size="sm"
                    className="audio-play-btn rounded-circle p-2"
                    onClick={togglePlay}
                    title={playTitle}
                    disabled={isLoading || !!error}
                  >
                    {isPlaying ? <Pause size={20} /> : <Play size={20} />}
                  </Button>

                  {/* Skip forward */}
                  <Button
                    variant="link"
                    size="sm"
                    className="audio-control-btn p-1"
                    onClick={skipForward}
                    title={t('audioPlayer.skipForward')}
                    disabled={isLoading}
                  >
                    <SkipForward size={18} />
                  </Button>

                  {/* Volume control */}
                  <div className="audio-volume-control d-flex align-items-center ms-3">
                    <Button
                      variant="link"
                      size="sm"
                      className="audio-control-btn p-1"
                      onClick={toggleMute}
                      title={isMuted ? t('audioPlayer.unmute') : t('audioPlayer.mute')}
                    >
                      {isMuted || volume === 0 ? <VolumeX size={18} /> : <Volume2 size={18} />}
                    </Button>
                    <input
                      type="range"
                      min="0"
                      max="1"
                      step="0.1"
                      value={isMuted ? 0 : volume}
                      onChange={handleVolumeChange}
                      className="audio-volume-slider"
                      aria-label={t('audioPlayer.volume')}
                    />
                  </div>
                </div>

                {/* Speed, zoom and shortcuts */}
                <div className="audio-tools d-flex flex-wrap align-items-center justify-content-center gap-3">
                  {renderSpeedSelect()}
                  {renderChannelSelect()}

                  {speakerSpans.length > 0 && waveformPeaks && (
                    <Button
                      size="sm"
                      variant={speakerColors ? 'primary' : 'outline-primary'}
                      aria-pressed={speakerColors}
                      onClick={toggleSpeakerColors}
                      title={t('audioPlayer.speakerColorsHint')}
                      aria-label={t('audioPlayer.speakerColors')}
                    >
                      <Palette size={16} aria-hidden="true" />
                    </Button>
                  )}

                  {isMultichannel && (
                    <div
                      className="btn-group btn-group-sm audio-layout-toggle"
                      role="group"
                      aria-label={t('audioPlayer.waveformLayout')}
                    >
                      <Button
                        size="sm"
                        variant={effectiveLayout === 'combined' ? 'primary' : 'outline-primary'}
                        aria-pressed={effectiveLayout === 'combined'}
                        onClick={() => setWaveformLayout('combined')}
                        title={t('audioPlayer.waveformCombinedHint')}
                      >
                        {t('audioPlayer.waveformCombined')}
                      </Button>
                      <Button
                        size="sm"
                        variant={effectiveLayout === 'split' ? 'primary' : 'outline-primary'}
                        aria-pressed={effectiveLayout === 'split'}
                        onClick={() => setWaveformLayout('split')}
                        title={t('audioPlayer.waveformSplitHint')}
                      >
                        {t('audioPlayer.waveformSplit')}
                      </Button>
                    </div>
                  )}

                  <div
                    className="audio-zoom-controls d-flex align-items-center gap-1"
                    role="group"
                    aria-label={t('audioPlayer.zoomGroup')}
                  >
                    <Button
                      variant="link"
                      size="sm"
                      className="audio-control-btn p-1"
                      onClick={() => zoomBy(-1)}
                      disabled={zoom <= 1 || duration <= 0}
                      title={`${t('audioPlayer.zoomOut')} (−)`}
                    >
                      <ZoomOut size={18} />
                    </Button>
                    <small className="audio-zoom-level text-muted" aria-live="polite">
                      {t('audioPlayer.zoomLevel', { level: zoom })}
                    </small>
                    <Button
                      variant="link"
                      size="sm"
                      className="audio-control-btn p-1"
                      onClick={() => zoomBy(1)}
                      disabled={zoom >= MAX_ZOOM || duration <= 0}
                      title={`${t('audioPlayer.zoomIn')} (+)`}
                    >
                      <ZoomIn size={18} />
                    </Button>
                  </div>

                  <Button
                    variant="link"
                    size="sm"
                    className={`audio-control-btn p-1 ${showShortcuts ? 'active' : ''}`}
                    onClick={() => setShowShortcuts((shown) => !shown)}
                    aria-expanded={showShortcuts}
                    aria-controls="audio-shortcuts"
                    title={`${t('audioPlayer.shortcuts')} (?)`}
                  >
                    <Keyboard size={18} />
                  </Button>
                </div>
              </div>

              {showShortcuts && (
                <div id="audio-shortcuts" className="audio-shortcuts mt-2">
                  <h6 className="audio-shortcuts-title">{t('audioPlayer.shortcuts')}</h6>
                  <dl className="mb-1">
                    <dt>
                      <kbd>{keySpace}</kbd>
                    </dt>
                    <dd>{t('audioPlayer.shortcutPlayPause')}</dd>
                    <dt>
                      <kbd>←</kbd> <kbd>→</kbd>
                    </dt>
                    <dd>{t('audioPlayer.shortcutSeek', { seconds: ARROW_SEEK_SECONDS })}</dd>
                    <dt>
                      <kbd>,</kbd> <kbd>.</kbd>
                    </dt>
                    <dd>{t('audioPlayer.shortcutSpeed')}</dd>
                    <dt>
                      <kbd>−</kbd> <kbd>+</kbd>
                    </dt>
                    <dd>{t('audioPlayer.shortcutZoom')}</dd>
                    <dt>
                      <kbd>M</kbd>
                    </dt>
                    <dd>{t('audioPlayer.shortcutCuePoint')}</dd>
                    <dt>
                      <kbd>Ctrl</kbd> + {t('audioPlayer.mouseWheel')}
                    </dt>
                    <dd>{t('audioPlayer.shortcutWheelZoom')}</dd>
                    <dt>
                      <kbd>Shift</kbd> + {t('audioPlayer.mouseWheel')}
                    </dt>
                    <dd>{t('audioPlayer.shortcutWheelPan')}</dd>
                    <dt>
                      <kbd>N</kbd> / <kbd>Shift</kbd> + <kbd>N</kbd>
                    </dt>
                    <dd>{t('audioPlayer.shortcutReviewNext')}</dd>
                    <dt>
                      <kbd>R</kbd>
                    </dt>
                    <dd>{t('audioPlayer.shortcutReviewMark')}</dd>
                    <dt>
                      <kbd>F</kbd>
                    </dt>
                    <dd>{t('audioPlayer.shortcutFind')}</dd>
                    <dt>
                      <kbd>Ctrl</kbd> + <kbd>Z</kbd> / <kbd>Ctrl</kbd> + <kbd>Y</kbd>
                    </dt>
                    <dd>{t('audioPlayer.shortcutUndo')}</dd>
                    <dt>
                      <kbd>?</kbd>
                    </dt>
                    <dd>{t('audioPlayer.shortcutHelp')}</dd>
                  </dl>
                  <small className="text-muted">{t('audioPlayer.shortcutsNote')}</small>
                  <h6 className="audio-shortcuts-title mt-3">{t('audioPlayer.editShortcuts')}</h6>
                  <dl className="mb-1">
                    <dt>
                      <kbd>Enter</kbd>
                    </dt>
                    <dd>{t('audioPlayer.shortcutEditSave')}</dd>
                    <dt>
                      <kbd>Shift</kbd> + <kbd>Enter</kbd>
                    </dt>
                    <dd>{t('audioPlayer.shortcutEditNewLine')}</dd>
                    <dt>
                      <kbd>Tab</kbd> / <kbd>Alt</kbd> + <kbd>↓</kbd>
                    </dt>
                    <dd>{t('audioPlayer.shortcutEditNext')}</dd>
                    <dt>
                      <kbd>Shift</kbd> + <kbd>Tab</kbd> / <kbd>Alt</kbd> + <kbd>↑</kbd>
                    </dt>
                    <dd>{t('audioPlayer.shortcutEditPrevious')}</dd>
                    <dt>
                      <kbd>Ctrl</kbd> + <kbd>{keySpace}</kbd>
                    </dt>
                    <dd>{t('audioPlayer.shortcutEditPlay')}</dd>
                    <dt>
                      <kbd>Esc</kbd>
                    </dt>
                    <dd>{t('audioPlayer.shortcutEditCancel')}</dd>
                    <dt>
                      <kbd>Alt</kbd> + {t('audioPlayer.click')}
                    </dt>
                    <dd>{t('audioPlayer.shortcutEditCut')}</dd>
                  </dl>
                </div>
              )}

              <CuePointList
                cuePoints={cuePoints}
                addedId={addedId}
                error={cuePointError}
                onAdd={addCuePointHere}
                onSeek={seekTo}
                onUpdateNote={updateNote}
                onRemove={removeCuePoint}
              />
            </div>
          </Card.Body>
        </Card>
      </div>

      {pinned && (
        <div
          className="audio-player-pinned"
          style={{ top: pinnedTop }}
          role="region"
          aria-label={t('audioPlayer.pinnedPlayer')}
        >
          <div className="container d-flex flex-wrap align-items-center gap-2">
            <Button
              variant="primary"
              size="sm"
              className="audio-play-btn audio-play-btn-sm rounded-circle p-1"
              onClick={togglePlay}
              title={playTitle}
              disabled={isLoading || !!error}
            >
              {isPlaying ? <Pause size={16} /> : <Play size={16} />}
            </Button>
            <small className="audio-pinned-time text-muted">
              {formatTime(currentTime)} / {formatTime(duration)}
            </small>
            <div className="audio-pinned-waveform flex-grow-1">
              {renderWaveform(effectiveLayout === 'split' ? 22 : 32)}
            </div>
            {renderSpeedSelect()}
            {renderChannelSelect()}
          </div>
        </div>
      )}
    </>
  );
}
