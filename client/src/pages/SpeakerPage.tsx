import { FormEvent, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import {
  Check,
  Copy,
  Download,
  Maximize2,
  Mic,
  MicOff,
  Play,
  Send,
  Square,
  Users,
  X,
  RotateCcw,
  HelpCircle,
  ArrowLeft,
  Clock,
  FileText,
  Loader2,
  VideoOff,
  Volume2,
} from 'lucide-react';
import { BrandLogo } from '../components/BrandLogo';
import { ThemeToggle } from '../components/ThemeToggle';
import { getSocket } from '../socket';
import { RTC_CONFIG } from '../webrtc';
import {
  buildTranscriptMarkdown,
  downloadMarkdownFile,
  exportTalkAsPdf,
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
  const [qrFullscreen, setQrFullscreen] = useState(false);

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

  const speechSupported = getSpeechRecognitionCtor() !== null;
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
    async function load() {
      try {
        const [roomRes, healthRes] = await Promise.all([
          fetch(`/api/rooms/${normalizedId}`),
          fetch('/api/health'),
        ]);

        let roomData: { room: Room; stats?: RoomStats } | null = null;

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
                body: JSON.stringify({ room: parsedBackup }),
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
        setLoading(false);
      }
    }
    load();
  }, [normalizedId]);

  // Auto-open speaker's local camera preview silently when entering (if webcam exists)
  useEffect(() => {
    if (!room || room.status === 'ended') return;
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
  }, [Boolean(room)]);

  useEffect(() => {
    if (!room) return;
    const socket = getSocket();
    socket.emit('join-room', { roomId: normalizedId, role: 'speaker' });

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

    const createPeerForWatcher = async (watcherId: string) => {
      const stream = videoStreamRef.current;
      if (!stream || !broadcastCameraRef.current) return;

      const existing = peerConnectionsRef.current.get(watcherId);
      if (existing) {
        existing.close();
      }

      const pc = new RTCPeerConnection(RTC_CONFIG);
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

    socket.on('room-stats', onStats);
    socket.on('segment-created', onSegmentCreated);
    socket.on('unanswered-added', onUnanswered);
    socket.on('webrtc-watchers-sync', onWatchersSync);
    socket.on('webrtc-watcher-joined', onWatcherJoined);
    socket.on('webrtc-watcher-left', onWatcherLeft);
    socket.on('webrtc-answer', onWebRtcAnswer);
    socket.on('webrtc-ice-candidate', onWebRtcIce);

    return () => {
      socket.off('room-stats', onStats);
      socket.off('segment-created', onSegmentCreated);
      socket.off('unanswered-added', onUnanswered);
      socket.off('webrtc-watchers-sync', onWatchersSync);
      socket.off('webrtc-watcher-joined', onWatcherJoined);
      socket.off('webrtc-watcher-left', onWatcherLeft);
      socket.off('webrtc-answer', onWebRtcAnswer);
      socket.off('webrtc-ice-candidate', onWebRtcIce);
    };
  }, [normalizedId, Boolean(room)]);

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

      const data = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        analyser.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i += 1) sum += data[i];
        const avg = sum / data.length;
        setAudioLevel(Math.min(1, avg / 70));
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
        headers: { 'Content-Type': 'application/json' },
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
    return () => {
      shouldKeepListeningRef.current = false;
      recognitionRef.current?.stop();
      if (talkRecorderRef.current && talkRecorderRef.current.state !== 'inactive') {
        talkRecorderRef.current.stop();
      }
      talkStreamRef.current?.getTracks().forEach((t) => t.stop());
      talkStreamRef.current = null;
      stopAudioMeter();
      clearTestAudio();
      peerConnectionsRef.current.forEach((pc) => pc.close());
      peerConnectionsRef.current.clear();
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

  async function startListening() {
    if (!room) return;
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setSpeechError(
        'Tu navegador no soporta reconocimiento de voz Web Speech API. Usá Chrome o Edge, o escribí abajo manualmente.'
      );
      return;
    }

    setSpeechError('');
    setMicState('initializing');
    shouldKeepListeningRef.current = true;

    // On mobile, skip getUserMedia audio meter so SpeechRecognition keeps exclusive mic access
    if (!isMobileDevice) {
      await startAudioMeter();
      if (!shouldKeepListeningRef.current) return;
      if (roomStatusRef.current === 'live') {
        void startTalkRecording();
      }
    }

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
    if (roomStatusRef.current === 'live') {
      pauseTalkRecording();
    }
    stopAudioMeter();
    setMicState('off');
    setInterimText('');
    setLocalPreviewInterim('');
    getSocket().emit('speaker-interim', { roomId: normalizedId, text: '' });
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

  const barMultipliers = [0.45, 0.85, 1, 0.7, 0.5];

  return (
    <div className="speaker-viewport">
      {/* Compact Single-Row Top Bar */}
      <header className="speaker-topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap', minWidth: 0 }}>
          <Link to="/" title="Volver al inicio">
            <BrandLogo size="sm" />
          </Link>

          <div style={{ height: 20, width: 1, background: 'var(--border)' }} />

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <h1 style={{ margin: 0, fontSize: '1.08rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 300 }}>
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
              <span
                className="badge"
                style={{
                  background: 'rgba(239, 68, 68, 0.14)',
                  color: '#fca5a5',
                  border: '1px solid rgba(239, 68, 68, 0.3)',
                }}
              >
                REC
              </span>
            )}
            {room.status === 'ended' && (
              <span className="badge badge-ended">FINALIZADA</span>
            )}

            {room.scheduledStart && (
              <span style={{ fontSize: '0.78rem', color: '#fcd34d' }}>
                · {room.scheduledStart} hs
              </span>
            )}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div
            className="badge"
            style={{
              background: 'var(--bg)',
              border: '1px solid var(--border)',
              padding: '6px 10px',
              fontSize: '0.8rem',
            }}
          >
            <Users size={14} color="#a5b4fc" />
            {stats.listenerCount} conectado{stats.listenerCount === 1 ? '' : 's'}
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
            </>
          )}

          {room.status === 'waiting' && (
            <button
              className="btn btn-success"
              style={{ padding: '7px 14px', fontSize: '0.85rem' }}
              onClick={handleStartTalk}
            >
              <Play size={14} /> Iniciar transmisión
            </button>
          )}

          {room.status === 'live' && (
            <button
              className="btn btn-danger"
              style={{ padding: '7px 13px', fontSize: '0.84rem' }}
              onClick={handleEndTalk}
            >
              <Square size={14} /> Finalizar charla
            </button>
          )}

          {room.status === 'ended' && (
            <button
              className="btn btn-secondary"
              style={{ padding: '7px 13px', fontSize: '0.84rem' }}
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
      </header>

      {/* Main Single-Viewport Grid */}
      <div className="speaker-main-grid">
        {/* Left/Center: Camera Stage + Fixed-Window Live Transcription */}
        <div className="speaker-left-col">
          {/* Top Stage Card: Speaker Camera (centered under webcam) + Audio/Video Controls */}
          <section className="speaker-stage-card">
            {cameraPreviewOn ? (
              <video
                ref={localVideoRef}
                autoPlay
                muted
                playsInline
                style={{
                  height: 'clamp(150px, 25vh, 220px)',
                  width: 'auto',
                  maxWidth: '100%',
                  aspectRatio: '16 / 9',
                  objectFit: 'cover',
                  borderRadius: 12,
                  background: '#000',
                  border: '1px solid var(--border)',
                  display: 'block',
                }}
              />
            ) : (
              room.status !== 'ended' && (
                <div
                  style={{
                    width: '100%',
                    padding: '10px 14px',
                    borderRadius: 10,
                    background: 'var(--bg)',
                    border: '1px dashed var(--border)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 8,
                    fontSize: '0.82rem',
                    color: 'var(--text-muted)',
                  }}
                >
                  <VideoOff size={15} /> Vista previa de cámara apagada
                </div>
              )
            )}

            {/* Unified Mic + Readiness + Camera Switches */}
            {room.status !== 'ended' && (
              <div
                style={{
                  width: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    className={`btn ${listening ? 'btn-danger' : 'btn-primary'}`}
                    style={{ padding: '8px 13px', fontSize: '0.85rem' }}
                    onClick={listening ? stopListening : startListening}
                  >
                    {listening ? (
                      <>
                        <MicOff size={15} /> Pausar micrófono
                      </>
                    ) : (
                      <>
                        <Mic size={15} />{' '}
                        {room.status === 'waiting' ? 'Probar micrófono' : 'Activar micrófono'}
                      </>
                    )}
                  </button>

                  {micState === 'initializing' && (
                    <span className="badge badge-waiting" style={{ padding: '6px 10px' }}>
                      <Loader2 size={13} /> Iniciando micrófono...
                    </span>
                  )}

                  {micState === 'ready' && (
                    <span className="badge badge-grounded" style={{ padding: '5px 10px', gap: 8 }}>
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
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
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
                </div>
              </div>
            )}

            {(speechError || cameraError || !speechSupported) && (
              <div style={{ width: '100%', fontSize: '0.8rem', color: '#fca5a5' }}>
                {speechError || cameraError || 'Usá Chrome o Edge para reconocimiento de voz nativo, o escribí abajo manualmente.'}
              </div>
            )}
          </section>

          {/* Bottom Transcription Window (internal scroll only, never scrolls page) */}
          <section className="speaker-transcript-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 8, flexShrink: 0, flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: '0.86rem', fontWeight: 700 }}>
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
                  : 'Transcripción en tiempo real'}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                {room.status === 'waiting' && (
                  <button
                    type="button"
                    className={`btn ${recordingTestAudio ? 'btn-danger' : 'btn-ghost'}`}
                    style={{ padding: '4px 9px', fontSize: '0.76rem' }}
                    onClick={handleToggleTestAudio}
                    title="Graba hasta 5 segundos de tu micrófono para escucharte antes de empezar"
                  >
                    {recordingTestAudio ? (
                      <>
                        <Square size={11} /> Detener (5s)
                      </>
                    ) : (
                      <>
                        <Volume2 size={12} /> Escuchar mi voz
                      </>
                    )}
                  </button>
                )}
                {room.status === 'waiting' && (localPreviewLines.length > 0 || testAudioUrl) && (
                  <button
                    type="button"
                    className="btn btn-ghost"
                    style={{ padding: '4px 9px', fontSize: '0.76rem' }}
                    onClick={() => {
                      setLocalPreviewLines([]);
                      setLocalPreviewInterim('');
                      clearTestAudio();
                    }}
                  >
                    Limpiar prueba
                  </button>
                )}
                {room.status === 'waiting' && (
                  <button
                    type="button"
                    className="btn btn-success"
                    style={{ padding: '5px 11px', fontSize: '0.78rem' }}
                    onClick={handleStartTalk}
                  >
                    <Play size={12} /> Iniciar transmisión
                  </button>
                )}
                <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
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
                  marginBottom: 8,
                  padding: '6px 10px',
                  borderRadius: 10,
                  background: 'var(--bg)',
                  border: '1px solid var(--border)',
                  flexShrink: 0,
                }}
              >
                <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                  Audio de prueba:
                </span>
                <audio controls autoPlay src={testAudioUrl} style={{ height: 30, flex: 1, minWidth: 0 }} />
              </div>
            )}

            {room.status === 'ended' && room.hasAudio && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: '6px 10px',
                  borderRadius: 10,
                  background: 'var(--bg)',
                  border: '1px solid var(--border)',
                  flexShrink: 0,
                  flexWrap: 'wrap',
                }}
              >
                <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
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
                    <div style={{ color: 'var(--text-muted)', fontSize: '0.88rem', margin: 'auto', textAlign: 'center', maxWidth: 420 }}>
                      Tocá <strong>Probar micrófono</strong>, esperá el cartel verde <strong>&ldquo;Listo, ya podés hablar&rdquo;</strong> y comprobá que tu voz se transcribe acá. Cuando quieras empezar, tocá <strong>Iniciar charla</strong> arriba.
                    </div>
                  )}

                  {localPreviewLines.map((line, i) => (
                    <div key={i} className="subtitle-item" style={{ borderColor: 'rgba(245, 158, 11, 0.35)', padding: '9px 12px' }}>
                      <div style={{ fontSize: '0.68rem', color: '#fcd34d', marginBottom: 2 }}>
                        PRUEBA LOCAL
                      </div>
                      <div style={{ fontSize: '0.94rem', lineHeight: 1.45 }}>{line}</div>
                    </div>
                  ))}

                  {localPreviewInterim && (
                    <div className="subtitle-item interim" style={{ padding: '9px 12px' }}>
                      <div style={{ fontSize: '0.94rem', color: '#fde68a' }}>
                        {localPreviewInterim}
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <>
                  {room.segments.length === 0 && !interimText && (
                    <div style={{ color: 'var(--text-muted)', fontSize: '0.88rem', margin: 'auto', textAlign: 'center' }}>
                      Sala en vivo. Hablá cuando el cartel marque <strong>&ldquo;Listo, ya podés hablar&rdquo;</strong> o escribí abajo.
                    </div>
                  )}

                  {room.segments.map((seg) => (
                    <div key={seg.id} className="subtitle-item" style={{ padding: '9px 12px' }}>
                      <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginBottom: 2 }}>
                        {formatOffset(seg.offsetMs)}
                      </div>
                      <div style={{ fontSize: '0.95rem', lineHeight: 1.45 }}>{seg.text}</div>
                    </div>
                  ))}

                  {interimText && (
                    <div className="subtitle-item interim" style={{ padding: '9px 12px' }}>
                      <div style={{ fontSize: '0.95rem', color: '#c7d2fe' }}>{interimText}</div>
                    </div>
                  )}
                </>
              )}
            </div>

            <form
              onSubmit={handleManualSubmit}
              style={{ display: 'flex', gap: 8, marginTop: 10, flexShrink: 0 }}
            >
              <input
                className="input"
                style={{ padding: '9px 12px', fontSize: '0.88rem' }}
                placeholder={
                  room.status === 'live'
                    ? 'Escribir frase manual...'
                    : 'Iniciá la charla para poder enviar frases manuales al público'
                }
                value={manualText}
                onChange={(e) => setManualText(e.target.value)}
                disabled={room.status !== 'live'}
              />
              <button
                className="btn btn-secondary"
                type="submit"
                disabled={room.status !== 'live' || !manualText.trim()}
                style={{ padding: '9px 12px' }}
              >
                <Send size={15} />
              </button>
            </form>
          </section>
        </div>

        {/* Right Compact Sidebar: QR & Audience Info */}
        <aside className="speaker-right-col">
          <section
            className="card"
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              textAlign: 'center',
              gap: 12,
              padding: 16,
            }}
          >
            <div style={{ width: '100%', textAlign: 'left' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <h2 style={{ margin: 0, fontSize: '1rem' }}>Acceso para el público</h2>
                <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                  Código: <strong style={{ color: 'var(--text)', letterSpacing: '0.1em' }}>{room.id}</strong>
                </span>
              </div>
              <p style={{ margin: '4px 0 0', fontSize: '0.77rem', color: 'var(--text-muted)', lineHeight: 1.4 }}>
                El público escanea este QR con su celular para leer subtítulos en su idioma sin instalar nada.
              </p>
            </div>

            <div style={{ background: 'white', padding: 12, borderRadius: 16, border: '1px solid var(--border)' }}>
              <QRCodeSVG value={shareUrl} size={184} level="M" />
            </div>

            <button
              className="btn btn-primary"
              onClick={() => setQrFullscreen(true)}
              style={{ width: '100%', padding: '9px 12px', fontSize: '0.88rem' }}
            >
              <Maximize2 size={15} /> Proyectar QR en pantalla completa
            </button>

            <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 8 }}>
              {lanOrigins.length > 0 && (
                <div style={{ textAlign: 'left' }}>
                  <label style={{ display: 'block', fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: 3 }}>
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
                  style={{ fontSize: '0.78rem', padding: '7px 9px' }}
                />
                <button className="btn btn-secondary" onClick={copyLink} title="Copiar enlace" style={{ padding: '7px 10px' }}>
                  {copied ? <Check size={15} color="#6ee7b7" /> : <Copy size={15} />}
                </button>
              </div>

              <a
                href={`/room/${normalizedId}`}
                target="_blank"
                rel="noreferrer"
                style={{ fontSize: '0.82rem', color: '#a5b4fc', textDecoration: 'underline' }}
              >
                Abrir vista de asistente en otra pestaña →
              </a>
              <a
                href={`/stage/${normalizedId}`}
                target="_blank"
                rel="noreferrer"
                style={{ fontSize: '0.82rem', color: '#6ee7b7', textDecoration: 'underline' }}
              >
                Abrir modo Pantalla Gigante / OBS →
              </a>
            </div>

            {stats.activeLanguages.length > 0 && (
              <div style={{ width: '100%', textAlign: 'left', borderTop: '1px solid var(--border)', paddingTop: 10 }}>
                <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', marginBottom: 5 }}>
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
            <section className="card" style={{ padding: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 8 }}>
                <HelpCircle size={16} color="#fcd34d" />
                <h3 style={{ margin: 0, fontSize: '0.92rem' }}>
                  Preguntas sin cubrir ({room.unansweredQuestions.length})
                </h3>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {room.unansweredQuestions.map((q) => (
                  <div
                    key={q.id}
                    style={{
                      background: 'var(--bg)',
                      border: '1px solid var(--border)',
                      borderRadius: 9,
                      padding: '8px 10px',
                      fontSize: '0.84rem',
                    }}
                  >
                    {q.question}
                  </div>
                ))}
              </div>
            </section>
          )}
        </aside>
      </div>

      {/* Fullscreen Event Slide QR Modal (opaque background) */}
      {qrFullscreen && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: '#05070e',
            backgroundImage:
              'radial-gradient(circle at 50% 20%, rgba(99, 102, 241, 0.22), transparent 65%)',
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
            className="btn btn-secondary"
            onClick={() => setQrFullscreen(false)}
            style={{ position: 'absolute', top: 20, right: 20 }}
          >
            <X size={18} /> Cerrar
          </button>

          <div style={{ marginBottom: 18 }}>
            <BrandLogo size="lg" showTagline />
          </div>

          <h2 style={{ fontSize: 'clamp(1.6rem, 3.5vw, 2.5rem)', margin: '0 0 8px', maxWidth: 800 }}>
            {room.title}
          </h2>
          <p style={{ color: 'var(--text-muted)', margin: '0 0 24px', fontSize: '1.1rem' }}>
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
              border: '1px solid var(--border)',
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
