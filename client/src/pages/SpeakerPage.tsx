import { FormEvent, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileText,
  HelpCircle,
  Loader2,
  Maximize2,
  Mic,
  MicOff,
  Monitor,
  Play,
  RotateCcw,
  Send,
  Square,
  Users,
  VideoOff,
  Volume2,
  X,
  KeyRound,
  CheckCircle2,
} from 'lucide-react';
import { BrandLogo } from '../components/BrandLogo';
import { ThemeToggle } from '../components/ThemeToggle';
import { getSocket } from '../socket';
import { getRtcConfig } from '../webrtc';
import {
  buildObsidianFileName,
  buildObsidianMarkdown,
  buildTranscriptMarkdown,
  downloadMarkdownFile,
  exportTalkAsPdf,
  openTalkInObsidian,
} from '../exportTalk';
import {
  getLanguageOption,
  Room,
  RoomStats,
  RoomStatus,
  TranscriptSegment,
  UnansweredQuestion,
} from '../types';

interface SpeechRecognitionAlternative {
  transcript: string;
}

interface SpeechRecognitionResult {
  isFinal: boolean;
  0: SpeechRecognitionAlternative;
}

interface SpeechRecognitionResultList {
  length: number;
  [index: number]: SpeechRecognitionResult;
}

interface SpeechRecognitionEvent extends Event {
  resultIndex: number;
  results: SpeechRecognitionResultList;
}

interface SpeechRecognitionInstance extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onaudiostart: (() => void) | null;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEvent) => void) | null;
  onerror: ((event: Event & { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;
type MicState = 'off' | 'initializing' | 'ready';

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

function formatOffset(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const min = Math.floor(totalSec / 60).toString().padStart(2, '0');
  const sec = (totalSec % 60).toString().padStart(2, '0');
  return `${min}:${sec}`;
}

const BACKEND_STT_CLIP_MS = 4000;
const BACKEND_STT_SILENCE_THRESHOLD = 0.035;

export function SpeakerPage() {
  const { roomId = '' } = useParams();
  const normalizedId = roomId.toUpperCase();

  const [room, setRoom] = useState<Room | null>(null);
  const [stats, setStats] = useState<RoomStats>({
    listenerCount: 0,
    activeLanguages: [],
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [lanOrigins, setLanOrigins] = useState<string[]>([]);
  const [selectedOrigin, setSelectedOrigin] = useState(window.location.origin);
  const [copied, setCopied] = useState(false);
  const [copiedSpeakerLink, setCopiedSpeakerLink] = useState(false);
  const [qrFullscreen, setQrFullscreen] = useState(false);

  const [speakerToken, setSpeakerToken] = useState(() => {
    const urlToken = new URLSearchParams(window.location.search).get('token')?.trim();
    if (urlToken) {
      try {
        localStorage.setItem(`interprete_speaker_token_${normalizedId}`, urlToken);
      } catch {
        // ignore
      }
      return urlToken;
    }
    return localStorage.getItem(`interprete_speaker_token_${normalizedId}`) || '';
  });
  const [speakerAuthorized, setSpeakerAuthorized] = useState(true);
  const [tokenInput, setTokenInput] = useState('');
  const [authError, setAuthError] = useState('');

  const [micState, setMicState] = useState<MicState>('off');
  const [audioLevel, setAudioLevel] = useState(0);
  const [speechError, setSpeechError] = useState('');
  const [interimText, setInterimText] = useState('');
  const [localPreviewLines, setLocalPreviewLines] = useState<string[]>([]);
  const [localPreviewInterim, setLocalPreviewInterim] = useState('');
  const [recordingTestAudio, setRecordingTestAudio] = useState(false);
  const [testAudioUrl, setTestAudioUrl] = useState<string | null>(null);
  const [recordingAudio, setRecordingAudio] = useState(false);
  const [manualText, setManualText] = useState('');

  // Independent camera controls: local preview vs public WebRTC broadcast
  const [cameraPreviewOn, setCameraPreviewOn] = useState(false);
  const [broadcastCamera, setBroadcastCamera] = useState(false);
  const [cameraError, setCameraError] = useState('');

  const roomStatusRef = useRef<RoomStatus>('waiting');
  const broadcastCameraRef = useRef(false);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const shouldKeepListeningRef = useRef(false);
  const transcriptBoxRef = useRef<HTMLDivElement | null>(null);
  const audioStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const videoStreamRef = useRef<MediaStream | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const peerConnectionsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const testRecorderRef = useRef<MediaRecorder | null>(null);
  const testStreamRef = useRef<MediaStream | null>(null);
  const testTimerRef = useRef<number | null>(null);
  const testAudioUrlRef = useRef<string | null>(null);
  const talkRecorderRef = useRef<MediaRecorder | null>(null);
  const talkStreamRef = useRef<MediaStream | null>(null);
  const talkMimeTypeRef = useRef<string>('audio/webm');
  const chunkUploadQueueRef = useRef<Promise<void>>(Promise.resolve());
  const recorderStopPromiseRef = useRef<Promise<void> | null>(null);
  const sttRecorderRef = useRef<MediaRecorder | null>(null);
  const sttStreamRef = useRef<MediaStream | null>(null);
  const sttCycleTimerRef = useRef<number | null>(null);
  const sttQueueRef = useRef<Promise<void>>(Promise.resolve());
  const audioMeterActiveRef = useRef<boolean>(false);
  const sttWindowPeakLevelRef = useRef<number>(0);

  const speechSupported = getSpeechRecognitionCtor() !== null;
  const mediaRecorderSupported =
    typeof MediaRecorder !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia);
  const [useBackendStt, setUseBackendStt] = useState<boolean>(
    () => getSpeechRecognitionCtor() === null
  );
  const isMobileDevice = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  const listening = micState !== 'off';

  useEffect(() => {
    if (room) {
      roomStatusRef.current = room.status;
      try {
        localStorage.setItem(
          `interprete_room_backup_${room.id}`,
          JSON.stringify(room)
        );
      } catch {
        // Ignore storage quota errors
      }
    }
  }, [room]);

  useEffect(() => {
    broadcastCameraRef.current = broadcastCamera;
  }, [broadcastCamera]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      await Promise.resolve();
      if (cancelled) return;
      setLoading(true);
      setAuthError('');
      try {
        const headers = speakerToken
          ? { 'x-speaker-token': speakerToken }
          : undefined;
        const [roomRes, healthRes] = await Promise.all([
          fetch(`/api/rooms/${normalizedId}`, { headers }),
          fetch('/api/health'),
        ]);

        let roomData: {
          room: Room;
          stats?: RoomStats;
          speakerAuthorized?: boolean;
        } | null = null;

        if (roomRes.ok) {
          roomData = await roomRes.json();
        } else if (roomRes.status === 404) {
          const rawBackup = localStorage.getItem(
            `interprete_room_backup_${normalizedId}`
          );
          if (rawBackup) {
            const parsedBackup = JSON.parse(rawBackup) as Room;
            const restoreRes = await fetch(
              `/api/rooms/${normalizedId}/restore`,
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  room: parsedBackup,
                  speakerToken: speakerToken || undefined,
                }),
              }
            );
            if (restoreRes.ok) {
              roomData = await restoreRes.json();
            }
          }
        }

        if (!roomData) {
          throw new Error('No se encontró la sala');
        }

        setRoom(roomData.room);
        setSpeakerAuthorized(roomData.speakerAuthorized !== false);
        roomStatusRef.current = roomData.room.status;
        setStats(roomData.stats || { listenerCount: 0, activeLanguages: [] });

        if (healthRes.ok) {
          const healthData = await healthRes.json();
          const isLocalhost =
            window.location.hostname === 'localhost' ||
            window.location.hostname === '127.0.0.1';
          if (isLocalhost) {
            const ips: string[] = healthData.lanIps || [];
            const currentPort = window.location.port
              ? `:${window.location.port}`
              : '';
            const origins = ips.map((ip) => `http://${ip}${currentPort}`);
            setLanOrigins(origins);
            if (origins.length > 0) {
              setSelectedOrigin(origins[0]);
            }
          }
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Error cargando sala');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [normalizedId, speakerToken]);

  // Auto-open speaker's local camera preview silently when entering (if webcam exists)
  useEffect(() => {
    if (!room || !speakerAuthorized || room.status === 'ended') return;
    let cancelled = false;

    async function initLocalPreview() {
      if (videoStreamRef.current || !navigator.mediaDevices?.getUserMedia) return;
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            width: { ideal: 640 },
            height: { ideal: 360 },
            frameRate: { ideal: 24 },
          },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        videoStreamRef.current = stream;
        setCameraPreviewOn(true);
      } catch {
        // Silent if user has no webcam or hasn't granted permission yet
      }
    }

    initLocalPreview();
    return () => {
      cancelled = true;
    };
  }, [Boolean(room), speakerAuthorized]);

  useEffect(() => {
    if (!room || !speakerAuthorized) return;
    const socket = getSocket();
    socket.emit('join-room', {
      roomId: normalizedId,
      role: 'speaker',
      speakerToken: speakerToken || undefined,
    });

    const onSpeakerAuthError = (payload: { message?: string }) => {
      setSpeakerAuthorized(false);
      setAuthError(
        payload.message || 'Acceso de orador restringido. Ingresá el token de la sala.'
      );
    };

    const onStats = (nextStats: RoomStats) => setStats(nextStats);
    const onSegmentCreated = (seg: TranscriptSegment) => {
      setRoom((prev) => {
        if (!prev) return prev;
        if (prev.segments.some((s) => s.id === seg.id)) return prev;
        return { ...prev, segments: [...prev.segments, seg] };
      });
    };
    const onUnanswered = (item: UnansweredQuestion) => {
      setRoom((prev) => {
        if (!prev) return prev;
        if (prev.unansweredQuestions.some((q) => q.id === item.id)) return prev;
        return {
          ...prev,
          unansweredQuestions: [...prev.unansweredQuestions, item],
        };
      });
    };
    const onUnansweredUpdated = (updated: UnansweredQuestion) => {
      setRoom((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          unansweredQuestions: prev.unansweredQuestions.map((q) =>
            q.id === updated.id ? updated : q
          ),
        };
      });
    };

    const createPeerForWatcher = async (watcherId: string) => {
      const stream = videoStreamRef.current;
      if (!stream || !broadcastCameraRef.current) return;

      const rtcConfig = await getRtcConfig();
      const existing = peerConnectionsRef.current.get(watcherId);
      if (existing) {
        existing.close();
      }

      const pc = new RTCPeerConnection(rtcConfig);
      peerConnectionsRef.current.set(watcherId, pc);

      stream.getTracks().forEach((track) => {
        pc.addTrack(track, stream);
      });

      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          socket.emit('webrtc-ice-candidate', {
            to: watcherId,
            candidate: ev.candidate,
          });
        }
      };

      try {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        socket.emit('webrtc-offer', { to: watcherId, offer });
      } catch {
        pc.close();
        peerConnectionsRef.current.delete(watcherId);
      }
    };

    const onWatchersSync = (payload: { watcherIds: string[] }) => {
      payload.watcherIds.forEach((id) => {
        createPeerForWatcher(id);
      });
    };

    const onWatcherJoined = (payload: { watcherId: string }) => {
      createPeerForWatcher(payload.watcherId);
    };

    const onWatcherLeft = (payload: { watcherId: string }) => {
      const pc = peerConnectionsRef.current.get(payload.watcherId);
      if (pc) {
        pc.close();
        peerConnectionsRef.current.delete(payload.watcherId);
      }
    };

    const onWebRtcAnswer = async (payload: {
      from: string;
      answer: RTCSessionDescriptionInit;
    }) => {
      const pc = peerConnectionsRef.current.get(payload.from);
      if (!pc) return;
      try {
        await pc.setRemoteDescription(new RTCSessionDescription(payload.answer));
      } catch {
        // ignore stale answer
      }
    };

    const onWebRtcIce = async (payload: {
      from: string;
      candidate: RTCIceCandidateInit;
    }) => {
      const pc = peerConnectionsRef.current.get(payload.from);
      if (!pc) return;
      try {
        await pc.addIceCandidate(new RTCIceCandidate(payload.candidate));
      } catch {
        // ignore invalid candidate
      }
    };

    socket.on('speaker-auth-error', onSpeakerAuthError);
    socket.on('room-stats', onStats);
    socket.on('segment-created', onSegmentCreated);
    socket.on('unanswered-added', onUnanswered);
    socket.on('unanswered-updated', onUnansweredUpdated);
    socket.on('webrtc-watchers-sync', onWatchersSync);
    socket.on('webrtc-watcher-joined', onWatcherJoined);
    socket.on('webrtc-watcher-left', onWatcherLeft);
    socket.on('webrtc-answer', onWebRtcAnswer);
    socket.on('webrtc-ice-candidate', onWebRtcIce);

    return () => {
      socket.off('speaker-auth-error', onSpeakerAuthError);
      socket.off('room-stats', onStats);
      socket.off('segment-created', onSegmentCreated);
      socket.off('unanswered-added', onUnanswered);
      socket.off('unanswered-updated', onUnansweredUpdated);
      socket.off('webrtc-watchers-sync', onWatchersSync);
      socket.off('webrtc-watcher-joined', onWatcherJoined);
      socket.off('webrtc-watcher-left', onWatcherLeft);
      socket.off('webrtc-answer', onWebRtcAnswer);
      socket.off('webrtc-ice-candidate', onWebRtcIce);
    };
  }, [normalizedId, Boolean(room), speakerAuthorized, speakerToken]);

  // Scroll ONLY the internal transcription box (never the page)
  useEffect(() => {
    const el = transcriptBoxRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [
    room?.segments.length,
    interimText,
    localPreviewLines.length,
    localPreviewInterim,
  ]);

  function stopAudioMeter() {
    if (animFrameRef.current !== null) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }
    audioMeterActiveRef.current = false;
    audioStreamRef.current?.getTracks().forEach((t) => t.stop());
    audioStreamRef.current = null;
    if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
      audioCtxRef.current.close().catch(() => {});
    }
    audioCtxRef.current = null;
    setAudioLevel(0);
  }

  async function startAudioMeter() {
    if (audioStreamRef.current) return;
    try {
      if (!navigator.mediaDevices?.getUserMedia) return;
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioStreamRef.current = stream;
      const ctx = new AudioContext();
      audioCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      source.connect(analyser);
      audioMeterActiveRef.current = true;

      const data = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        analyser.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i += 1) sum += data[i];
        const avg = sum / data.length;
        const level = Math.min(1, avg / 70);
        if (level > sttWindowPeakLevelRef.current) {
          sttWindowPeakLevelRef.current = level;
        }
        setAudioLevel(level);
        animFrameRef.current = requestAnimationFrame(tick);
      };
      tick();
    } catch {
      // Optional visual meter
    }
  }

  async function ensureCameraStream(): Promise<boolean> {
    if (videoStreamRef.current) return true;
    setCameraError('');
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Tu navegador no permite acceso a cámara.');
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 640 },
          height: { ideal: 360 },
          frameRate: { ideal: 24 },
        },
        audio: false,
      });
      videoStreamRef.current = stream;
      setCameraPreviewOn(true);
      return true;
    } catch (err) {
      setCameraError(
        err instanceof Error
          ? err.message
          : 'No se pudo acceder a la cámara.'
      );
      return false;
    }
  }

  function stopBroadcastOnly() {
    peerConnectionsRef.current.forEach((pc) => pc.close());
    peerConnectionsRef.current.clear();
    broadcastCameraRef.current = false;
    setBroadcastCamera(false);
    getSocket().emit('speaker-camera-state', {
      roomId: normalizedId,
      active: false,
    });
  }

  function stopCameraCompletely() {
    stopBroadcastOnly();
    videoStreamRef.current?.getTracks().forEach((t) => t.stop());
    videoStreamRef.current = null;
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = null;
    }
    setCameraPreviewOn(false);
  }

  async function handleToggleLocalPreview() {
    if (cameraPreviewOn) {
      stopCameraCompletely();
    } else {
      await ensureCameraStream();
    }
  }

  async function handleToggleBroadcast() {
    if (broadcastCamera) {
      stopBroadcastOnly();
      return;
    }
    const ok = await ensureCameraStream();
    if (!ok) return;
    broadcastCameraRef.current = true;
    setBroadcastCamera(true);
    getSocket().emit('speaker-camera-state', {
      roomId: normalizedId,
      active: true,
    });
  }

  useEffect(() => {
    if (cameraPreviewOn && localVideoRef.current && videoStreamRef.current) {
      localVideoRef.current.srcObject = videoStreamRef.current;
    }
  }, [cameraPreviewOn]);

  function clearTestAudio() {
    if (testTimerRef.current !== null) {
      window.clearTimeout(testTimerRef.current);
      testTimerRef.current = null;
    }
    if (testRecorderRef.current && testRecorderRef.current.state !== 'inactive') {
      testRecorderRef.current.stop();
    }
    testRecorderRef.current = null;
    testStreamRef.current?.getTracks().forEach((t) => t.stop());
    testStreamRef.current = null;
    if (testAudioUrlRef.current) {
      URL.revokeObjectURL(testAudioUrlRef.current);
      testAudioUrlRef.current = null;
    }
    setRecordingTestAudio(false);
    setTestAudioUrl(null);
  }

  async function handleToggleTestAudio() {
    if (recordingTestAudio) {
      if (testTimerRef.current !== null) {
        window.clearTimeout(testTimerRef.current);
        testTimerRef.current = null;
      }
      if (testRecorderRef.current && testRecorderRef.current.state !== 'inactive') {
        testRecorderRef.current.stop();
      }
      return;
    }

    setSpeechError('');
    if (testAudioUrlRef.current) {
      URL.revokeObjectURL(testAudioUrlRef.current);
      testAudioUrlRef.current = null;
      setTestAudioUrl(null);
    }

    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
        throw new Error('Tu navegador no soporta grabación de prueba de audio.');
      }
      const reusedStream = audioStreamRef.current;
      const stream = reusedStream || (await navigator.mediaDevices.getUserMedia({ audio: true }));
      if (!reusedStream) {
        testStreamRef.current = stream;
      }

      const chunks: BlobPart[] = [];
      const recorder = new MediaRecorder(stream);
      testRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };

      recorder.onstop = () => {
        testStreamRef.current?.getTracks().forEach((t) => t.stop());
        testStreamRef.current = null;
        testRecorderRef.current = null;
        setRecordingTestAudio(false);
        if (chunks.length > 0) {
          const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
          const url = URL.createObjectURL(blob);
          testAudioUrlRef.current = url;
          setTestAudioUrl(url);
        }
      };

      setRecordingTestAudio(true);
      recorder.start();
      testTimerRef.current = window.setTimeout(() => {
        testTimerRef.current = null;
        if (recorder.state !== 'inactive') {
          recorder.stop();
        }
      }, 5000);
    } catch (err) {
      setRecordingTestAudio(false);
      setSpeechError(
        err instanceof Error ? err.message : 'No se pudo grabar el audio de prueba.'
      );
    }
  }

  function pickSupportedAudioMimeType(): string {
    if (typeof MediaRecorder === 'undefined' || !MediaRecorder.isTypeSupported) {
      return '';
    }
    const candidates = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/mp4',
    ];
    return candidates.find((type) => MediaRecorder.isTypeSupported(type)) ?? '';
  }

  function enqueueAudioChunkUpload(blob: Blob, mimeType: string) {
    chunkUploadQueueRef.current = chunkUploadQueueRef.current
      .catch(() => {})
      .then(async () => {
        await fetch(`/api/rooms/${normalizedId}/audio-chunk`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-Audio-Mime-Type': mimeType,
            ...(speakerToken ? { 'X-Speaker-Token': speakerToken } : {}),
          },
          body: blob,
        });
      });
  }

  async function startTalkRecording() {
    if (
      isMobileDevice ||
      typeof MediaRecorder === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      return;
    }

    const existing = talkRecorderRef.current;
    if (existing) {
      if (existing.state === 'paused') {
        existing.resume();
        setRecordingAudio(true);
      }
      return;
    }

    try {
      const sourceTrack = audioStreamRef.current?.getAudioTracks()[0];
      const stream = sourceTrack
        ? new MediaStream([sourceTrack.clone()])
        : await navigator.mediaDevices.getUserMedia({ audio: true });

      if (roomStatusRef.current !== 'live') {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      talkStreamRef.current = stream;
      const preferredMime = pickSupportedAudioMimeType();
      const recorder = new MediaRecorder(
        stream,
        preferredMime
          ? { mimeType: preferredMime, audioBitsPerSecond: 48000 }
          : { audioBitsPerSecond: 48000 }
      );
      const resolvedMime = (recorder.mimeType || preferredMime || 'audio/webm')
        .split(';')[0]
        .trim();
      talkMimeTypeRef.current = resolvedMime;
      talkRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) {
          enqueueAudioChunkUpload(ev.data, resolvedMime);
        }
      };

      recorderStopPromiseRef.current = new Promise<void>((resolve) => {
        recorder.onstop = async () => {
          talkStreamRef.current?.getTracks().forEach((t) => t.stop());
          talkStreamRef.current = null;
          talkRecorderRef.current = null;
          setRecordingAudio(false);
          try {
            await chunkUploadQueueRef.current;
          } finally {
            resolve();
          }
        };
      });

      recorder.start(5000);
      setRecordingAudio(true);
    } catch (err) {
      console.warn('No se pudo iniciar grabación de audio de la charla:', err);
    }
  }

  function pauseTalkRecording() {
    const recorder = talkRecorderRef.current;
    if (recorder && recorder.state === 'recording') {
      recorder.pause();
      setRecordingAudio(false);
    }
  }

  async function stopAndFinalizeTalkRecording() {
    const recorder = talkRecorderRef.current;
    const stopPromise = recorderStopPromiseRef.current;

    if (recorder && recorder.state !== 'inactive') {
      recorder.stop();
    }
    if (stopPromise) {
      await stopPromise.catch(() => {});
      recorderStopPromiseRef.current = null;
    }

    try {
      const res = await fetch(`/api/rooms/${normalizedId}/audio-finalize`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(speakerToken ? { 'X-Speaker-Token': speakerToken } : {}),
        },
        body: JSON.stringify({ mimeType: talkMimeTypeRef.current }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          hasAudio?: boolean;
          audioMimeType?: string;
        };
        if (data.hasAudio) {
          setRoom((prev) =>
            prev
              ? {
                  ...prev,
                  hasAudio: true,
                  audioMimeType: data.audioMimeType ?? prev.audioMimeType,
                }
              : prev
          );
        }
      }
    } catch {
      // Ignore network finalize error; server also has fallback timer
    }
  }

  useEffect(() => {
    const peerConnections = peerConnectionsRef.current;
    return () => {
      shouldKeepListeningRef.current = false;
      recognitionRef.current?.stop();
      stopBackendSttLoop();
      if (talkRecorderRef.current && talkRecorderRef.current.state !== 'inactive') {
        talkRecorderRef.current.stop();
      }
      talkStreamRef.current?.getTracks().forEach((t) => t.stop());
      talkStreamRef.current = null;
      stopAudioMeter();
      clearTestAudio();
      peerConnections.forEach((pc) => pc.close());
      peerConnections.clear();
      videoStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  function emitFinalSegment(text: string) {
    const cleaned = text.trim();
    if (!cleaned) return;
    getSocket().emit('speaker-segment', {
      roomId: normalizedId,
      text: cleaned,
    });
  }

  function stopBackendSttLoop() {
    if (sttCycleTimerRef.current !== null) {
      window.clearTimeout(sttCycleTimerRef.current);
      sttCycleTimerRef.current = null;
    }
    if (sttRecorderRef.current && sttRecorderRef.current.state !== 'inactive') {
      try {
        sttRecorderRef.current.stop();
      } catch {
        // Ignore stop errors if stream already ended
      }
    }
    sttRecorderRef.current = null;
    sttStreamRef.current?.getTracks().forEach((t) => t.stop());
    sttStreamRef.current = null;
  }

  function enqueueBackendTranscription(blob: Blob, mimeType: string) {
    if (blob.size < 400) return;
    sttQueueRef.current = sttQueueRef.current
      .catch(() => {})
      .then(async () => {
        try {
          const res = await fetch(`/api/rooms/${normalizedId}/transcribe-chunk`, {
            method: 'POST',
            headers: {
              'Content-Type': mimeType,
              ...(speakerToken ? { 'X-Speaker-Token': speakerToken } : {}),
            },
            body: blob,
          });
          const data = (await res.json().catch(() => null)) as
            | { text?: string; error?: string }
            | null;
          if (!res.ok) {
            if (data?.error) setSpeechError(data.error);
            return;
          }
          const text = data?.text?.trim();
          if (!text) return;

          if (roomStatusRef.current === 'live') {
            emitFinalSegment(text);
          } else if (roomStatusRef.current === 'waiting') {
            setLocalPreviewLines((prev) => [...prev.slice(-15), text]);
          }
        } catch {
          setSpeechError('Error de red al transcribir audio en el servidor.');
        }
      });
  }

  async function startBackendSttLoop() {
    if (
      typeof MediaRecorder === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      shouldKeepListeningRef.current = false;
      setMicState('off');
      setSpeechError(
        'Tu navegador no permite capturar audio con MediaRecorder. Escribí abajo manualmente.'
      );
      return;
    }

    try {
      const sourceTrack = audioStreamRef.current?.getAudioTracks()[0];
      const stream = sourceTrack
        ? new MediaStream([sourceTrack.clone()])
        : await navigator.mediaDevices.getUserMedia({ audio: true });

      if (!shouldKeepListeningRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      sttStreamRef.current = stream;
      const preferredMime = pickSupportedAudioMimeType();

      const recordNextClip = () => {
        if (!shouldKeepListeningRef.current || !sttStreamRef.current) {
          stopBackendSttLoop();
          setMicState('off');
          return;
        }

        sttWindowPeakLevelRef.current = 0;
        const chunks: BlobPart[] = [];
        const recorder = new MediaRecorder(
          sttStreamRef.current,
          preferredMime
            ? { mimeType: preferredMime, audioBitsPerSecond: 32000 }
            : { audioBitsPerSecond: 32000 }
        );
        const resolvedMime = (recorder.mimeType || preferredMime || 'audio/webm')
          .split(';')[0]
          .trim();
        sttRecorderRef.current = recorder;

        recorder.ondataavailable = (ev) => {
          if (ev.data.size > 0) chunks.push(ev.data);
        };

        recorder.onstop = () => {
          const peakLevel = sttWindowPeakLevelRef.current;
          const blob = new Blob(chunks, { type: resolvedMime });
          const hasVoiceActivity =
            !audioMeterActiveRef.current ||
            peakLevel >= BACKEND_STT_SILENCE_THRESHOLD;

          if (hasVoiceActivity) {
            enqueueBackendTranscription(blob, resolvedMime);
          }

          if (shouldKeepListeningRef.current) {
            recordNextClip();
          }
        };

        recorder.start();
        sttCycleTimerRef.current = window.setTimeout(() => {
          sttCycleTimerRef.current = null;
          if (recorder.state !== 'inactive') {
            recorder.stop();
          }
        }, BACKEND_STT_CLIP_MS);
      };

      setMicState('ready');
      recordNextClip();
    } catch (err) {
      shouldKeepListeningRef.current = false;
      stopBackendSttLoop();
      stopAudioMeter();
      setMicState('off');
      setSpeechError(
        err instanceof Error
          ? err.message
          : 'No se pudo acceder al micrófono para STT en servidor.'
      );
    }
  }

  async function startListening() {
    if (!room) return;
    if (!useBackendStt && !getSpeechRecognitionCtor()) {
      setUseBackendStt(true);
    }
    const runBackendStt = useBackendStt || !getSpeechRecognitionCtor();

    setSpeechError('');
    setMicState('initializing');
    shouldKeepListeningRef.current = true;

    // On mobile, skip getUserMedia audio meter when Web Speech API is used so it keeps exclusive mic access
    if (!isMobileDevice || runBackendStt) {
      await startAudioMeter();
      if (!shouldKeepListeningRef.current) return;
      if (roomStatusRef.current === 'live' && !isMobileDevice) {
        void startTalkRecording();
      }
    }

    if (runBackendStt) {
      await startBackendSttLoop();
      return;
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return;

    const recognition = new Ctor();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = getLanguageOption(room.sourceLanguage).speechRecognitionLocale;

    const markReady = () => {
      setMicState('ready');
    };

    recognition.onaudiostart = markReady;

    recognition.onresult = (event: SpeechRecognitionEvent) => {
      setMicState('ready');
      let currentInterim = '';
      const statusNow = roomStatusRef.current;

      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        const transcript = result[0]?.transcript || '';

        if (result.isFinal) {
          const cleaned = transcript.trim();
          if (statusNow === 'live') {
            emitFinalSegment(cleaned);
            setInterimText('');
            getSocket().emit('speaker-interim', {
              roomId: normalizedId,
              text: '',
            });
          } else if (statusNow === 'waiting' && cleaned) {
            setLocalPreviewLines((prev) => [...prev.slice(-15), cleaned]);
            setLocalPreviewInterim('');
          }
        } else {
          currentInterim += transcript;
        }
      }

      if (statusNow === 'live') {
        if (currentInterim) {
          setInterimText(currentInterim);
          getSocket().emit('speaker-interim', {
            roomId: normalizedId,
            text: currentInterim,
          });
        }
      } else if (statusNow === 'waiting') {
        setLocalPreviewInterim(currentInterim);
      }
    };

    recognition.onerror = (ev) => {
      if (ev.error === 'no-speech') return;
      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
        shouldKeepListeningRef.current = false;
        setMicState('off');
        stopAudioMeter();
        setSpeechError(
          'Permiso de micrófono denegado. Habilitalo en el navegador para transcribir.'
        );
        return;
      }
      setSpeechError(`Aviso de micrófono: ${ev.error || 'error'}`);
    };

    recognition.onend = () => {
      if (shouldKeepListeningRef.current) {
        setMicState('initializing');
        try {
          recognition.start();
        } catch {
          setMicState('off');
          shouldKeepListeningRef.current = false;
          stopAudioMeter();
        }
      } else {
        setMicState('off');
        stopAudioMeter();
      }
    };

    recognitionRef.current = recognition;
    try {
      recognition.start();
    } catch (err) {
      setMicState('off');
      setSpeechError(
        err instanceof Error ? err.message : 'No se pudo iniciar el micrófono'
      );
    }
  }

  function stopListening() {
    shouldKeepListeningRef.current = false;
    recognitionRef.current?.stop();
    stopBackendSttLoop();
    if (roomStatusRef.current === 'live') {
      pauseTalkRecording();
    }
    stopAudioMeter();
    setMicState('off');
    setInterimText('');
    setLocalPreviewInterim('');
    getSocket().emit('speaker-interim', { roomId: normalizedId, text: '' });
  }

  function handleToggleBackendStt() {
    if (!speechSupported && useBackendStt) return;
    if (listening) {
      stopListening();
    }
    setSpeechError('');
    setUseBackendStt((prev) => !prev);
  }

  function handleStartTalk() {
    roomStatusRef.current = 'live';
    setLocalPreviewLines([]);
    setLocalPreviewInterim('');
    clearTestAudio();
    getSocket().emit('start-talk', { roomId: normalizedId });
    setRoom((prev) =>
      prev
        ? {
            ...prev,
            status: 'live',
            startedAt: prev.startedAt ?? Date.now(),
            endedAt: undefined,
          }
        : prev
    );
    if (shouldKeepListeningRef.current || audioStreamRef.current) {
      void startTalkRecording();
    }
  }

  function handleEndTalk() {
    roomStatusRef.current = 'ended';
    stopListening();
    if (cameraPreviewOn || broadcastCamera) {
      stopCameraCompletely();
    }
    getSocket().emit('end-talk', { roomId: normalizedId });
    setRoom((prev) =>
      prev ? { ...prev, status: 'ended', endedAt: Date.now() } : prev
    );
    void stopAndFinalizeTalkRecording();
  }

  function handleReopenTalk() {
    roomStatusRef.current = 'live';
    getSocket().emit('reopen-talk', { roomId: normalizedId });
    setRoom((prev) =>
      prev ? { ...prev, status: 'live', endedAt: undefined } : prev
    );
    if (shouldKeepListeningRef.current || audioStreamRef.current) {
      void startTalkRecording();
    }
  }

  function handleManualSubmit(e: FormEvent) {
    e.preventDefault();
    if (!manualText.trim() || room?.status !== 'live') return;
    emitFinalSegment(manualText);
    setManualText('');
  }

  function handleDownloadTranscript() {
    if (!room) return;
    const content = buildTranscriptMarkdown({
      room,
      language: room.sourceLanguage,
      summaryText: room.summaries?.[room.sourceLanguage],
    });
    downloadMarkdownFile(`interprete-${room.id.toLowerCase()}.md`, content);
  }

  function handleExportPdf() {
    if (!room) return;
    exportTalkAsPdf({
      room,
      language: room.sourceLanguage,
      summaryText: room.summaries?.[room.sourceLanguage],
    });
  }

  function handleDownloadObsidian() {
    if (!room) return;
    const content = buildObsidianMarkdown({
      room,
      language: room.sourceLanguage,
      summaryText: room.summaries?.[room.sourceLanguage],
    });
    downloadMarkdownFile(`${buildObsidianFileName(room)}.md`, content);
  }

  function handleOpenInObsidian() {
    if (!room) return;
    openTalkInObsidian({
      room,
      language: room.sourceLanguage,
      summaryText: room.summaries?.[room.sourceLanguage],
    });
  }

  const shareUrl = `${selectedOrigin}/room/${normalizedId}`;

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore
    }
  }

  async function copySpeakerPrivateLink() {
    if (!speakerToken) return;
    const url = `${window.location.origin}/speaker/${normalizedId}?token=${encodeURIComponent(speakerToken)}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedSpeakerLink(true);
      setTimeout(() => setCopiedSpeakerLink(false), 2200);
    } catch {
      // ignore
    }
  }

  async function handleToggleQuestionAnswered(q: UnansweredQuestion) {
    try {
      const res = await fetch(`/api/rooms/${normalizedId}/questions/${q.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...(speakerToken ? { 'X-Speaker-Token': speakerToken } : {}),
        },
        body: JSON.stringify({
          answered: !q.answered,
          speakerToken: speakerToken || undefined,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as { item: UnansweredQuestion };
        setRoom((prev) =>
          prev
            ? {
                ...prev,
                unansweredQuestions: prev.unansweredQuestions.map((item) =>
                  item.id === data.item.id ? data.item : item
                ),
              }
            : prev
        );
      }
    } catch {
      // ignore
    }
  }

  function handleApplyToken(e: FormEvent) {
    e.preventDefault();
    const cleaned = tokenInput.trim();
    if (!cleaned) return;
    try {
      localStorage.setItem(`interprete_speaker_token_${normalizedId}`, cleaned);
    } catch {
      // ignore
    }
    setAuthError('');
    setSpeakerToken(cleaned);
  }

  if (loading) {
    return <div className="container">Cargando consola del orador...</div>;
  }

  if (error || !room) {
    return (
      <div className="container">
        <div className="card">
          <p style={{ color: '#fca5a5' }}>{error || 'Sala no encontrada'}</p>
          <Link className="btn btn-secondary" to="/">
            Volver al inicio
          </Link>
        </div>
      </div>
    );
  }

  if (!speakerAuthorized) {
    return (
      <div className="speaker-page" style={{ overflow: 'auto' }}>
        <div className="container" style={{ maxWidth: 520, margin: 'auto' }}>
          <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <KeyRound size={20} color="var(--sp-primary)" />
              <h2 style={{ margin: 0, fontSize: '1.25rem' }}>Acceso de orador restringido</h2>
            </div>
            <p style={{ margin: 0, fontSize: '0.9rem', color: 'var(--sp-text-muted)', lineHeight: 1.5 }}>
              {authError ||
                `La sala "${room.title}" (${room.id}) está protegida. Abrila desde el navegador donde la creaste o pegá el token privado de orador.`}
            </p>
            <form onSubmit={handleApplyToken} style={{ display: 'flex', gap: 8 }}>
              <input
                className="input"
                placeholder="Pegá el token de orador..."
                value={tokenInput}
                onChange={(e) => setTokenInput(e.target.value)}
              />
              <button className="btn btn-primary" type="submit" disabled={!tokenInput.trim()}>
                Entrar
              </button>
            </form>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'space-between', flexWrap: 'wrap' }}>
              <Link className="btn btn-secondary" to={`/room/${normalizedId}`}>
                Ir a vista de asistente
              </Link>
              <Link className="btn btn-ghost" to="/">
                <ArrowLeft size={14} /> Volver al inicio
              </Link>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const barMultipliers = [0.45, 0.85, 1, 0.7, 0.5];

  return (
    <div className="speaker-page">
      {/* Clean Sticky Header aligned with HomePage */}
      <header className="speaker-header">
        <div className="speaker-header-inner">
          <div className="speaker-header-left">
            <Link to="/" title="Volver al inicio" className="home-brand-link">
              <BrandLogo size="sm" />
            </Link>

            <div className="speaker-divider" />

            <h1 className="speaker-title" title={room.title}>
              {room.title}
            </h1>

            {room.status === 'waiting' && (
              <span className="badge badge-waiting">
                <Clock size={12} /> EN ESPERA
              </span>
            )}
            {room.status === 'live' && (
              <span className="badge badge-live">
                <span className="pulse-dot" /> EN VIVO
              </span>
            )}
            {room.status === 'live' && recordingAudio && (
              <span className="badge speaker-rec-badge">REC</span>
            )}
            {room.status === 'ended' && (
              <span className="badge badge-ended">FINALIZADA</span>
            )}

            {room.scheduledStart && (
              <span className="speaker-scheduled-time">
                · {room.scheduledStart} hs
              </span>
            )}
          </div>

          <div className="speaker-header-right">
            <div className="speaker-listeners-pill">
              <Users size={14} color="var(--sp-primary)" />
              <strong>{stats.listenerCount}</strong>
              <span>conectado{stats.listenerCount === 1 ? '' : 's'}</span>
            </div>

            {room.segments.length > 0 && (
              <>
                <button
                  className="btn btn-secondary"
                  style={{ padding: '7px 11px', fontSize: '0.82rem' }}
                  onClick={handleDownloadTranscript}
                  title="Descargar transcripción en Markdown (.md)"
                >
                  <Download size={14} /> .md
                </button>
                <button
                  className="btn btn-secondary"
                  style={{ padding: '7px 11px', fontSize: '0.82rem' }}
                  onClick={handleExportPdf}
                  title="Exportar documento profesional en PDF"
                >
                  <FileText size={14} /> PDF
                </button>
                <button
                  className="btn btn-secondary"
                  style={{ padding: '7px 11px', fontSize: '0.82rem' }}
                  onClick={handleDownloadObsidian}
                  title="Descargar nota Markdown para Obsidian (Plantilla Charla)"
                >
                  <BookOpen size={14} /> Obsidian .md
                </button>
                <button
                  className="btn btn-secondary"
                  style={{ padding: '7px 11px', fontSize: '0.82rem' }}
                  onClick={handleOpenInObsidian}
                  title="Abrir o crear esta charla directamente en Obsidian"
                >
                  <ExternalLink size={14} /> Obsidian
                </button>
              </>
            )}

            {room.status === 'waiting' && (
              <button
                className="btn btn-success"
                style={{ padding: '8px 15px', fontSize: '0.85rem', color: '#ffffff' }}
                onClick={handleStartTalk}
              >
                <Play size={14} /> Iniciar transmisión
              </button>
            )}

            {room.status === 'live' && (
              <button
                className="btn btn-danger"
                style={{ padding: '8px 14px', fontSize: '0.84rem' }}
                onClick={handleEndTalk}
              >
                <Square size={14} /> Finalizar charla
              </button>
            )}

            {room.status === 'ended' && (
              <button
                className="btn btn-secondary"
                style={{ padding: '8px 14px', fontSize: '0.84rem' }}
                onClick={handleReopenTalk}
              >
                <RotateCcw size={14} /> Reabrir sala
              </button>
            )}

            <ThemeToggle />

            <Link to="/" className="btn btn-ghost">
              <ArrowLeft size={13} /> Inicio
            </Link>
          </div>
        </div>
      </header>

      <div className="speaker-viewport">
        {/* Main Two-Column Console */}
        <div className="speaker-main-grid">
          {/* Left/Center: Camera/Audio Stage + Live Transcription */}
          <div className="speaker-left-col">
            {(room.status !== 'ended' || speechError || cameraError) && (
              <section
                className={`speaker-stage-card ${room.status === 'ended' ? 'is-ended' : ''}`}
              >
                {room.status !== 'ended' && (
                  <div className="speaker-camera-frame">
                    {cameraPreviewOn ? (
                      <video
                        ref={localVideoRef}
                        autoPlay
                        muted
                        playsInline
                        className="speaker-camera-video"
                      />
                    ) : (
                      <div className="speaker-camera-off">
                        <VideoOff size={18} />
                        <span>Cámara apagada</span>
                      </div>
                    )}
                  </div>
                )}

                {room.status !== 'ended' && (
                  <div className="speaker-stage-controls">
                    <div className="speaker-control-row">
                      <div className="speaker-mic-group">
                        <button
                          className={`btn ${listening ? 'btn-danger' : 'btn-primary'}`}
                          style={{ padding: '8px 14px', fontSize: '0.85rem' }}
                          onClick={listening ? stopListening : startListening}
                        >
                          {listening ? (
                            <>
                              <MicOff size={15} /> Pausar micrófono
                            </>
                          ) : (
                            <>
                              <Mic size={15} />{' '}
                              {room.status === 'waiting'
                                ? 'Probar micrófono'
                                : 'Activar micrófono'}
                            </>
                          )}
                        </button>

                        {micState === 'initializing' && (
                          <span className="badge badge-waiting" style={{ padding: '6px 10px' }}>
                            <Loader2 size={13} /> Iniciando micrófono...
                          </span>
                        )}

                        {micState === 'ready' && (
                          <span
                            className="badge badge-grounded"
                            style={{ padding: '5px 11px', gap: 8 }}
                          >
                            {isMobileDevice ? (
                              <span className="pulse-dot" style={{ background: '#10b981' }} />
                            ) : (
                              <span className="vu-meter" style={{ height: 14 }}>
                                {barMultipliers.map((m, idx) => (
                                  <span
                                    key={idx}
                                    className="vu-bar"
                                    style={{
                                      height: `${Math.max(3, Math.round(3 + audioLevel * 11 * m))}px`,
                                    }}
                                  />
                                ))}
                              </span>
                            )}
                            Listo, ya podés hablar
                          </span>
                        )}

                        {micState === 'off' && (
                          <span className="speaker-idle-vu">
                            <Mic size={12} /> Micrófono en pausa
                          </span>
                        )}
                      </div>

                      {room.status === 'waiting' && (
                        <button
                          type="button"
                          className={`btn ${recordingTestAudio ? 'btn-danger' : 'btn-secondary'}`}
                          style={{ padding: '7px 11px', fontSize: '0.8rem' }}
                          onClick={handleToggleTestAudio}
                          title="Graba hasta 5 segundos de tu micrófono para escucharte antes de empezar"
                        >
                          {recordingTestAudio ? (
                            <>
                              <Square size={12} /> Detener (5s)
                            </>
                          ) : (
                            <>
                              <Volume2 size={13} /> Escuchar mi voz
                            </>
                          )}
                        </button>
                      )}
                    </div>

                    <div className="speaker-camera-switches">
                      <label className="switch-label" title="Verte en tu pantalla">
                        <span>Mi cámara</span>
                        <input
                          type="checkbox"
                          checked={cameraPreviewOn}
                          onChange={handleToggleLocalPreview}
                          style={{ display: 'none' }}
                        />
                        <span className={`switch-track ${cameraPreviewOn ? 'on' : ''}`}>
                          <span className="switch-thumb" />
                        </span>
                      </label>

                      <label
                        className="switch-label"
                        title="Si está activo, los asistentes también ven tu cámara además de los subtítulos"
                      >
                        <span>Mostrar video al público</span>
                        <input
                          type="checkbox"
                          checked={broadcastCamera}
                          onChange={handleToggleBroadcast}
                          style={{ display: 'none' }}
                        />
                        <span className={`switch-track ${broadcastCamera ? 'on' : ''}`}>
                          <span className="switch-thumb" />
                        </span>
                      </label>

                      {mediaRecorderSupported && speechSupported && (
                        <label
                          className="switch-label"
                          title="Usa transcripción de audio en servidor (clips de 4s) como alternativa al micrófono nativo del navegador"
                        >
                          <span>STT servidor (compatibilidad)</span>
                          <input
                            type="checkbox"
                            checked={useBackendStt}
                            onChange={handleToggleBackendStt}
                            style={{ display: 'none' }}
                          />
                          <span className={`switch-track ${useBackendStt ? 'on' : ''}`}>
                            <span className="switch-thumb" />
                          </span>
                        </label>
                      )}
                    </div>
                  </div>
                )}

                {(speechError || cameraError || (room.status !== 'ended' && (!speechSupported || useBackendStt))) && (
                  <div
                    className="speaker-stage-error"
                    style={
                      !speechError && !cameraError && (useBackendStt || !speechSupported)
                        ? {
                            background: 'rgba(99, 102, 241, 0.1)',
                            borderColor: 'rgba(99, 102, 241, 0.25)',
                            color: 'var(--text-primary)',
                          }
                        : undefined
                    }
                  >
                    {speechError ||
                      cameraError ||
                      (!speechSupported && !mediaRecorderSupported
                        ? 'Tu navegador no soporta reconocimiento de voz ni MediaRecorder. Usá Chrome/Edge o escribí abajo manualmente.'
                        : !speechSupported
                          ? 'Navegador sin Web Speech API: modo compatibilidad activo (transcripción por servidor en clips de 4 s).'
                          : 'Modo compatibilidad activo: transcripción por servidor (clips de 4 s vía Gemini).')}
                  </div>
                )}
              </section>
            )}

            {/* Bottom Transcription Window (internal scroll only) */}
            <section className="speaker-transcript-card">
              <div className="speaker-transcript-header">
                <div className="speaker-transcript-title">
                  <span
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: '50%',
                      background:
                        room.status === 'live'
                          ? '#10b981'
                          : room.status === 'waiting'
                            ? '#f59e0b'
                            : '#94a3b8',
                    }}
                  />
                  {room.status === 'waiting'
                    ? 'Prueba local (no se publica hasta iniciar la transmisión)'
                    : room.status === 'live'
                      ? 'Transcripción en tiempo real'
                      : 'Transcripción de la charla'}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  {room.status === 'waiting' &&
                    (localPreviewLines.length > 0 || testAudioUrl) && (
                      <button
                        type="button"
                        className="btn btn-ghost"
                        style={{ padding: '4px 10px', fontSize: '0.76rem' }}
                        onClick={() => {
                          setLocalPreviewLines([]);
                          setLocalPreviewInterim('');
                          clearTestAudio();
                        }}
                      >
                        Limpiar prueba
                      </button>
                    )}
                  <span className="speaker-lang-pill">
                    {getLanguageOption(room.sourceLanguage).name}
                  </span>
                </div>
              </div>

              {room.status === 'waiting' && testAudioUrl && (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    marginBottom: 10,
                    padding: '6px 10px',
                    borderRadius: 10,
                    background: 'var(--sp-bg)',
                    border: '1px solid var(--sp-border)',
                    flexShrink: 0,
                  }}
                >
                  <span
                    style={{
                      fontSize: '0.76rem',
                      color: 'var(--sp-text-muted)',
                      whiteSpace: 'nowrap',
                      fontWeight: 600,
                    }}
                  >
                    Audio de prueba:
                  </span>
                  <audio
                    controls
                    autoPlay
                    src={testAudioUrl}
                    style={{ height: 30, flex: 1, minWidth: 0 }}
                  />
                </div>
              )}

              {room.status === 'ended' && room.hasAudio && (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    marginBottom: 10,
                    padding: '7px 10px',
                    borderRadius: 10,
                    background: 'var(--sp-bg)',
                    border: '1px solid var(--sp-border)',
                    flexShrink: 0,
                    flexWrap: 'wrap',
                  }}
                >
                  <span
                    style={{
                      fontSize: '0.76rem',
                      color: 'var(--sp-text-muted)',
                      whiteSpace: 'nowrap',
                      fontWeight: 600,
                    }}
                  >
                    Grabación:
                  </span>
                  <audio
                    controls
                    src={`/api/rooms/${room.id}/audio`}
                    preload="metadata"
                    style={{ height: 32, flex: 1, minWidth: 180 }}
                  />
                  <a
                    href={`/api/rooms/${room.id}/audio?download=1`}
                    className="btn btn-secondary"
                    style={{ padding: '5px 10px', fontSize: '0.76rem', textDecoration: 'none' }}
                  >
                    <Download size={13} /> Descargar audio
                  </a>
                </div>
              )}

              <div ref={transcriptBoxRef} className="speaker-transcript-scroll">
                {room.status === 'waiting' ? (
                  <>
                    {localPreviewLines.length === 0 && !localPreviewInterim && (
                      <div className="speaker-empty-state">
                        Tocá <strong>Probar micrófono</strong>, esperá el cartel verde{' '}
                        <strong>&ldquo;Listo, ya podés hablar&rdquo;</strong> y comprobá que tu
                        voz se transcribe acá. Cuando quieras empezar, tocá{' '}
                        <strong>Iniciar transmisión</strong> arriba.
                      </div>
                    )}

                    {localPreviewLines.map((line, i) => (
                      <div
                        key={i}
                        className="subtitle-item"
                        style={{ borderColor: 'rgba(245, 158, 11, 0.4)', padding: '9px 12px' }}
                      >
                        <div
                          style={{
                            fontSize: '0.68rem',
                            fontWeight: 700,
                            color: 'var(--sp-warning-text)',
                            marginBottom: 2,
                          }}
                        >
                          PRUEBA LOCAL
                        </div>
                        <div style={{ fontSize: '0.94rem', lineHeight: 1.45 }}>{line}</div>
                      </div>
                    ))}

                    {localPreviewInterim && (
                      <div className="subtitle-item interim" style={{ padding: '9px 12px' }}>
                        <div style={{ fontSize: '0.94rem', color: 'var(--sp-preview-interim-text)' }}>
                          {localPreviewInterim}
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    {room.segments.length === 0 && !interimText && (
                      <div className="speaker-empty-state">
                        {room.status === 'live' ? (
                          <>
                            Sala en vivo. Hablá cuando el cartel marque{' '}
                            <strong>&ldquo;Listo, ya podés hablar&rdquo;</strong> o escribí abajo.
                          </>
                        ) : (
                          'No se registraron segmentos de transcripción en esta charla.'
                        )}
                      </div>
                    )}

                    {room.segments.map((seg) => (
                      <div key={seg.id} className="subtitle-item" style={{ padding: '9px 12px' }}>
                        <div
                          style={{
                            fontSize: '0.7rem',
                            color: 'var(--sp-text-muted)',
                            marginBottom: 2,
                          }}
                        >
                          {formatOffset(seg.offsetMs)}
                        </div>
                        <div style={{ fontSize: '0.95rem', lineHeight: 1.45 }}>{seg.text}</div>
                      </div>
                    ))}

                    {interimText && (
                      <div className="subtitle-item interim" style={{ padding: '9px 12px' }}>
                        <div style={{ fontSize: '0.95rem', color: 'var(--sp-interim-text)' }}>
                          {interimText}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>

              {room.status === 'live' && (
                <form
                  onSubmit={handleManualSubmit}
                  style={{ display: 'flex', gap: 8, marginTop: 10, flexShrink: 0 }}
                >
                  <input
                    className="input"
                    style={{ padding: '9px 12px', fontSize: '0.88rem' }}
                    placeholder="Escribir frase manual para el público..."
                    value={manualText}
                    onChange={(e) => setManualText(e.target.value)}
                  />
                  <button
                    className="btn btn-secondary"
                    type="submit"
                    disabled={!manualText.trim()}
                    style={{ padding: '9px 12px' }}
                    title="Enviar frase manual"
                  >
                    <Send size={15} />
                  </button>
                </form>
              )}
            </section>
          </div>

          {/* Right Compact Sidebar: QR & Audience Info */}
          <aside className="speaker-right-col">
            <section className="speaker-qr-card">
              <div style={{ width: '100%', textAlign: 'left' }}>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 8,
                    flexWrap: 'wrap',
                  }}
                >
                  <h2 style={{ margin: 0, fontSize: '1.08rem', fontWeight: 700 }}>
                    Acceso para el público
                  </h2>
                  <span className="speaker-code-badge">
                    Código: <strong>{room.id}</strong>
                  </span>
                </div>
                <p
                  style={{
                    margin: '6px 0 0',
                    fontSize: '0.8rem',
                    color: 'var(--sp-text-muted)',
                    lineHeight: 1.45,
                  }}
                >
                  El público escanea este QR con su celular para leer subtítulos en su idioma sin
                  instalar nada.
                </p>
              </div>

              <div className="speaker-qr-frame">
                <QRCodeSVG value={shareUrl} size={180} level="M" />
              </div>

              <button
                className="btn btn-primary"
                onClick={() => setQrFullscreen(true)}
                style={{ width: '100%', padding: '10px 14px', fontSize: '0.88rem' }}
              >
                <Maximize2 size={15} /> Proyectar QR en pantalla completa
              </button>

              <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 8 }}>
                {lanOrigins.length > 0 && (
                  <div style={{ textAlign: 'left' }}>
                    <label
                      style={{
                        display: 'block',
                        fontSize: '0.75rem',
                        color: 'var(--sp-text-muted)',
                        marginBottom: 4,
                        fontWeight: 500,
                      }}
                    >
                      IP Wi-Fi para escanear desde el celular:
                    </label>
                    <select
                      className="select"
                      value={selectedOrigin}
                      onChange={(e) => setSelectedOrigin(e.target.value)}
                      style={{ fontSize: '0.8rem', padding: '7px 9px' }}
                    >
                      {lanOrigins.map((origin) => (
                        <option key={origin} value={origin}>
                          {origin} (Wi-Fi local)
                        </option>
                      ))}
                      <option value={window.location.origin}>
                        {window.location.origin} (Actual)
                      </option>
                    </select>
                  </div>
                )}

                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    className="input"
                    readOnly
                    value={shareUrl}
                    style={{ fontSize: '0.78rem', padding: '8px 10px' }}
                  />
                  <button
                    className="btn btn-secondary"
                    onClick={copyLink}
                    title="Copiar enlace"
                    style={{ padding: '8px 11px' }}
                  >
                    {copied ? <Check size={15} color="#10b981" /> : <Copy size={15} />}
                  </button>
                </div>

                <div className="speaker-quick-links">
                  <a
                    href={`/room/${normalizedId}`}
                    target="_blank"
                    rel="noreferrer"
                    className="speaker-action-link"
                  >
                    <span className="speaker-action-link-label">
                      <Users size={14} /> Abrir vista de asistente
                    </span>
                    <ArrowRight size={14} />
                  </a>
                  <a
                    href={`/stage/${normalizedId}`}
                    target="_blank"
                    rel="noreferrer"
                    className="speaker-action-link is-emerald"
                  >
                    <span className="speaker-action-link-label">
                      <Monitor size={14} /> Modo Pantalla Gigante / OBS
                    </span>
                    <ArrowRight size={14} />
                  </a>
                  {speakerToken && (
                    <button
                      type="button"
                      onClick={copySpeakerPrivateLink}
                      className="speaker-action-link"
                      style={{ cursor: 'pointer', textAlign: 'left' }}
                      title="Copia un enlace privado para abrir la consola del orador en otro dispositivo"
                    >
                      <span className="speaker-action-link-label">
                        {copiedSpeakerLink ? (
                          <Check size={14} color="#10b981" />
                        ) : (
                          <KeyRound size={14} />
                        )}
                        {copiedSpeakerLink
                          ? 'Enlace privado copiado ✓'
                          : 'Copiar acceso privado de orador'}
                      </span>
                      <Copy size={13} />
                    </button>
                  )}
                </div>
              </div>

              {stats.activeLanguages.length > 0 && (
                <div
                  style={{
                    width: '100%',
                    textAlign: 'left',
                    borderTop: '1px solid var(--sp-border)',
                    paddingTop: 10,
                  }}
                >
                  <div
                    style={{
                      fontSize: '0.76rem',
                      color: 'var(--sp-text-muted)',
                      marginBottom: 6,
                      fontWeight: 600,
                    }}
                  >
                    Idiomas activos en la audiencia:
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                    {stats.activeLanguages.map((code) => (
                      <span key={code} className="badge badge-ended">
                        {getLanguageOption(code).name}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </section>

            {room.unansweredQuestions.length > 0 && (
              <section className="speaker-questions-card">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 7, marginBottom: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                    <HelpCircle size={16} color="var(--sp-warning-text)" />
                    <h3 style={{ margin: 0, fontSize: '0.96rem', fontWeight: 700 }}>
                      Preguntas de la audiencia (
                      {room.unansweredQuestions.filter((q) => !q.answered).length} pendientes)
                    </h3>
                  </div>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {[...room.unansweredQuestions]
                    .sort((a, b) => Number(Boolean(a.answered)) - Number(Boolean(b.answered)))
                    .map((q) => (
                      <div
                        key={q.id}
                        style={{
                          background: 'var(--sp-bg)',
                          border: '1px solid var(--sp-border)',
                          borderRadius: 10,
                          padding: '9px 11px',
                          fontSize: '0.85rem',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 6,
                          opacity: q.answered ? 0.62 : 1,
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                          <span
                            style={{
                              lineHeight: 1.4,
                              textDecoration: q.answered ? 'line-through' : 'none',
                            }}
                          >
                            {q.question}
                          </span>
                          {q.language !== room.sourceLanguage && (
                            <span className="speaker-lang-pill" style={{ flexShrink: 0 }}>
                              {getLanguageOption(q.language).name}
                            </span>
                          )}
                        </div>
                        {q.originalQuestion && q.originalQuestion !== q.question && (
                          <div style={{ fontSize: '0.76rem', color: 'var(--sp-text-muted)', fontStyle: 'italic' }}>
                            Original: {q.originalQuestion}
                          </div>
                        )}
                        {q.hasAudio && (
                          <audio
                            controls
                            preload="none"
                            src={`/api/rooms/${room.id}/questions/${q.id}/audio`}
                            style={{ width: '100%', height: 32, marginTop: 2 }}
                          />
                        )}
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                          <span style={{ fontSize: '0.74rem', color: 'var(--sp-text-muted)', fontWeight: 600 }}>
                            {q.authorName ? `De: ${q.authorName}` : 'Anónimo'}
                          </span>
                          <button
                            type="button"
                            className={`btn ${q.answered ? 'btn-ghost' : 'btn-secondary'}`}
                            style={{ padding: '4px 9px', fontSize: '0.74rem' }}
                            onClick={() => handleToggleQuestionAnswered(q)}
                          >
                            <CheckCircle2 size={12} color={q.answered ? '#10b981' : undefined} />
                            {q.answered ? 'Respondida' : 'Marcar respondida'}
                          </button>
                        </div>
                      </div>
                    ))}
                </div>
              </section>
            )}
          </aside>
        </div>
      </div>

      {/* Fullscreen Event Slide QR Modal (always dark cinematic background) */}
      {qrFullscreen && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: '#05070e',
            backgroundImage:
              'radial-gradient(circle at 50% 20%, rgba(99, 102, 241, 0.22), transparent 65%)',
            color: '#f8fafc',
            zIndex: 50,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 28,
            textAlign: 'center',
          }}
        >
          <button
            className="btn"
            onClick={() => setQrFullscreen(false)}
            style={{
              position: 'absolute',
              top: 20,
              right: 20,
              background: 'rgba(255, 255, 255, 0.08)',
              color: '#f8fafc',
              borderColor: 'rgba(255, 255, 255, 0.16)',
            }}
          >
            <X size={18} /> Cerrar
          </button>

          <div style={{ marginBottom: 18, ['--text' as string]: '#f8fafc', ['--text-muted' as string]: '#94a3b8' }}>
            <BrandLogo size="lg" showTagline />
          </div>

          <h2
            style={{
              fontSize: 'clamp(1.6rem, 3.5vw, 2.5rem)',
              margin: '0 0 8px',
              maxWidth: 800,
              color: '#f8fafc',
            }}
          >
            {room.title}
          </h2>
          <p style={{ color: '#94a3b8', margin: '0 0 24px', fontSize: '1.1rem' }}>
            {room.speakerName}
            {room.scheduledStart ? ` · Comienza a las ${room.scheduledStart} hs` : ''}
            {' · Subtítulos en vivo en tu idioma'}
          </p>

          <div
            style={{
              background: 'white',
              padding: 24,
              borderRadius: 28,
              boxShadow: '0 24px 64px rgba(0, 0, 0, 0.5)',
            }}
          >
            <QRCodeSVG value={shareUrl} size={300} level="M" />
          </div>

          <div
            style={{
              marginTop: 22,
              display: 'flex',
              gap: 18,
              flexWrap: 'wrap',
              justifyContent: 'center',
              color: '#cbd5e1',
              fontSize: '0.98rem',
            }}
          >
            <span>1. Escaneá el QR</span>
            <span>·</span>
            <span>2. Elegí tu idioma</span>
            <span>·</span>
            <span>3. Preguntá al finalizar</span>
          </div>

          <div
            style={{
              marginTop: 14,
              padding: '8px 20px',
              borderRadius: 999,
              background: 'rgba(255,255,255,0.06)',
              border: '1px solid rgba(255,255,255,0.16)',
              color: '#f8fafc',
              fontSize: '1.25rem',
              fontWeight: 700,
              letterSpacing: '0.16em',
            }}
          >
            CÓDIGO: {room.id}
          </div>
        </div>
      )}
    </div>
  );
}
