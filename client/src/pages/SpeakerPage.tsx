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
  AlertTriangle,
  Video,
  VideoOff,
} from 'lucide-react';
import { BrandLogo } from '../components/BrandLogo';
import { getSocket } from '../socket';
import { RTC_CONFIG } from '../webrtc';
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
  onresult: ((event: SpeechRecognitionEvent) => void) | null;
  onerror: ((event: Event & { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;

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

  const [listening, setListening] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [speechError, setSpeechError] = useState('');
  const [interimText, setInterimText] = useState('');
  const [localPreviewLines, setLocalPreviewLines] = useState<string[]>([]);
  const [localPreviewInterim, setLocalPreviewInterim] = useState('');
  const [manualText, setManualText] = useState('');

  const [cameraOn, setCameraOn] = useState(false);
  const [cameraError, setCameraError] = useState('');

  const roomStatusRef = useRef<RoomStatus>('waiting');
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const shouldKeepListeningRef = useRef(false);
  const feedEndRef = useRef<HTMLDivElement | null>(null);
  const audioStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const videoStreamRef = useRef<MediaStream | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const peerConnectionsRef = useRef<Map<string, RTCPeerConnection>>(new Map());

  const speechSupported = getSpeechRecognitionCtor() !== null;

  useEffect(() => {
    if (room) {
      roomStatusRef.current = room.status;
    }
  }, [room?.status]);

  useEffect(() => {
    async function load() {
      try {
        const [roomRes, healthRes] = await Promise.all([
          fetch(`/api/rooms/${normalizedId}`),
          fetch('/api/health'),
        ]);
        if (!roomRes.ok) {
          throw new Error('No se encontró la sala');
        }
        const roomData = await roomRes.json();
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
      if (!stream) return;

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

  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [room?.segments.length, interimText, localPreviewLines.length, localPreviewInterim]);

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

  function stopCamera() {
    peerConnectionsRef.current.forEach((pc) => pc.close());
    peerConnectionsRef.current.clear();
    videoStreamRef.current?.getTracks().forEach((t) => t.stop());
    videoStreamRef.current = null;
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = null;
    }
    setCameraOn(false);
    getSocket().emit('speaker-camera-state', {
      roomId: normalizedId,
      active: false,
    });
  }

  async function toggleCamera() {
    if (cameraOn) {
      stopCamera();
      return;
    }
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
      setCameraOn(true);
      getSocket().emit('speaker-camera-state', {
        roomId: normalizedId,
        active: true,
      });
    } catch (err) {
      setCameraError(
        err instanceof Error
          ? err.message
          : 'No se pudo acceder a la cámara.'
      );
    }
  }

  useEffect(() => {
    if (cameraOn && localVideoRef.current && videoStreamRef.current) {
      localVideoRef.current.srcObject = videoStreamRef.current;
    }
  }, [cameraOn]);

  useEffect(() => {
    return () => {
      shouldKeepListeningRef.current = false;
      recognitionRef.current?.stop();
      stopAudioMeter();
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

  function startListening() {
    if (!room) return;
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setSpeechError(
        'Tu navegador no soporta reconocimiento de voz Web Speech API. Usá Chrome o Edge, o escribí abajo manualmente.'
      );
      return;
    }

    setSpeechError('');
    shouldKeepListeningRef.current = true;
    const recognition = new Ctor();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = getLanguageOption(room.sourceLanguage).speechRecognitionLocale;

    recognition.onresult = (event: SpeechRecognitionEvent) => {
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
            setLocalPreviewLines((prev) => [...prev.slice(-12), cleaned]);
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
        setListening(false);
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
        try {
          recognition.start();
        } catch {
          setListening(false);
          shouldKeepListeningRef.current = false;
          stopAudioMeter();
        }
      } else {
        setListening(false);
        stopAudioMeter();
      }
    };

    recognitionRef.current = recognition;
    try {
      recognition.start();
      setListening(true);
      startAudioMeter();
    } catch (err) {
      setSpeechError(
        err instanceof Error ? err.message : 'No se pudo iniciar el micrófono'
      );
    }
  }

  function stopListening() {
    shouldKeepListeningRef.current = false;
    recognitionRef.current?.stop();
    stopAudioMeter();
    setListening(false);
    setInterimText('');
    setLocalPreviewInterim('');
    getSocket().emit('speaker-interim', { roomId: normalizedId, text: '' });
  }

  function handleStartTalk() {
    roomStatusRef.current = 'live';
    setLocalPreviewLines([]);
    setLocalPreviewInterim('');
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
  }

  function handleEndTalk() {
    roomStatusRef.current = 'ended';
    stopListening();
    if (cameraOn) {
      stopCamera();
    }
    getSocket().emit('end-talk', { roomId: normalizedId });
    setRoom((prev) =>
      prev ? { ...prev, status: 'ended', endedAt: Date.now() } : prev
    );
  }

  function handleReopenTalk() {
    roomStatusRef.current = 'live';
    getSocket().emit('reopen-talk', { roomId: normalizedId });
    setRoom((prev) =>
      prev ? { ...prev, status: 'live', endedAt: undefined } : prev
    );
  }

  function handleManualSubmit(e: FormEvent) {
    e.preventDefault();
    if (!manualText.trim() || room?.status !== 'live') return;
    emitFinalSegment(manualText);
    setManualText('');
  }

  function handleDownloadTranscript() {
    if (!room) return;
    const lines = [
      `# ${room.title}`,
      `Orador: ${room.speakerName}`,
      `Idioma base: ${getLanguageOption(room.sourceLanguage).name}`,
      `Código de sala: ${room.id}`,
      '',
      '## Transcripción',
      ...room.segments.map((s) => `[${formatOffset(s.offsetMs)}] ${s.text}`),
    ];
    if (room.unansweredQuestions.length > 0) {
      lines.push('', '## Preguntas pendientes de la audiencia');
      room.unansweredQuestions.forEach((q, idx) => {
        lines.push(`${idx + 1}. ${q.question}`);
      });
    }
    const blob = new Blob([lines.join('\n')], {
      type: 'text/markdown;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `interprete-${room.id.toLowerCase()}.md`;
    a.click();
    URL.revokeObjectURL(url);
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

  const barMultipliers = [0.45, 0.8, 1, 0.7, 0.5];

  return (
    <div className="container">
      <nav style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
        <Link to="/" style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
          <BrandLogo size="sm" />
        </Link>
        <Link to="/" className="btn btn-ghost">
          <ArrowLeft size={14} /> Inicio
        </Link>
      </nav>

      {/* Top Status & Controls Card */}
      <div
        className="card"
        style={{
          marginBottom: 18,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 14,
        }}
      >
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <h1 style={{ margin: 0, fontSize: '1.45rem' }}>{room.title}</h1>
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
            {room.status === 'ended' && (
              <span className="badge badge-ended">FINALIZADA</span>
            )}
          </div>
          <div style={{ fontSize: '0.86rem', color: 'var(--text-muted)', marginTop: 5, display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            <span>
              Orador: <strong>{room.speakerName}</strong>
            </span>
            <span>·</span>
            <span>
              Idioma: <strong>{getLanguageOption(room.sourceLanguage).name}</strong>
            </span>
            <span>·</span>
            <span>
              Código: <strong style={{ color: 'var(--text)', letterSpacing: '0.08em' }}>{room.id}</strong>
            </span>
            {room.scheduledStart && (
              <>
                <span>·</span>
                <span style={{ color: '#fcd34d' }}>
                  Inicio programado: <strong>{room.scheduledStart} hs</strong>
                </span>
              </>
            )}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div
            className="badge"
            style={{
              background: 'var(--bg)',
              border: '1px solid var(--border)',
              padding: '8px 12px',
              fontSize: '0.84rem',
            }}
          >
            <Users size={15} color="#a5b4fc" />
            {stats.listenerCount} conectado{stats.listenerCount === 1 ? '' : 's'}
          </div>

          {room.segments.length > 0 && (
            <button
              className="btn btn-secondary"
              onClick={handleDownloadTranscript}
              title="Descargar transcripción y preguntas"
            >
              <Download size={15} /> Exportar
            </button>
          )}

          {room.status === 'waiting' && (
            <button className="btn btn-success" onClick={handleStartTalk}>
              <Play size={15} /> Iniciar charla
            </button>
          )}

          {room.status === 'live' && (
            <button className="btn btn-danger" onClick={handleEndTalk}>
              <Square size={15} /> Finalizar charla
            </button>
          )}

          {room.status === 'ended' && (
            <button className="btn btn-secondary" onClick={handleReopenTalk}>
              <RotateCcw size={15} /> Reabrir sala
            </button>
          )}
        </div>
      </div>

      {/* Warning banner when mic is active during waiting mode */}
      {room.status === 'waiting' && listening && (
        <div
          style={{
            marginBottom: 16,
            padding: '11px 15px',
            borderRadius: 12,
            background: 'rgba(245, 158, 11, 0.13)',
            border: '1px solid rgba(245, 158, 11, 0.4)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 9, fontSize: '0.88rem', color: '#fde68a' }}>
            <AlertTriangle size={17} color="#fbbf24" />
            <span>
              <strong>Modo prueba local:</strong> verificá abajo que el micrófono te transcribe bien. El público todavía no ve nada hasta que toques <strong>Iniciar charla</strong>.
            </span>
          </div>
          <button
            className="btn btn-success"
            style={{ padding: '7px 14px', fontSize: '0.84rem' }}
            onClick={handleStartTalk}
          >
            <Play size={14} /> Iniciar charla ahora
          </button>
        </div>
      )}

      {/* Centered Top Camera Stage (aligned under webcam for natural eye-line) */}
      {cameraOn && (
        <section
          className="card"
          style={{
            marginBottom: 18,
            padding: 14,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 10,
          }}
        >
          <div
            style={{
              width: '100%',
              maxWidth: 520,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 10,
            }}
          >
            <span className="badge badge-grounded">
              Cámara activa (P2P para demo)
            </span>
            <button
              type="button"
              className="btn btn-danger"
              style={{ padding: '5px 10px', fontSize: '0.8rem' }}
              onClick={toggleCamera}
            >
              <VideoOff size={14} /> Apagar cámara
            </button>
          </div>

          <video
            ref={localVideoRef}
            autoPlay
            muted
            playsInline
            style={{
              width: '100%',
              maxWidth: 520,
              aspectRatio: '16 / 9',
              objectFit: 'cover',
              borderRadius: 14,
              background: '#000',
              border: '1px solid var(--border)',
              display: 'block',
            }}
          />
        </section>
      )}

      {/* Balanced Equal-Height Grid */}
      <div className="speaker-grid">
        {/* Left: Mic & Transcript Workspace (fills full height) */}
        <section className="card" style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <div>
              <h2 style={{ margin: '0 0 4px', fontSize: '1.08rem' }}>
                {room.status === 'waiting'
                  ? 'Prueba de micrófono y transcripción'
                  : 'Transcripción en vivo'}
              </h2>
              <p style={{ margin: 0, fontSize: '0.83rem', color: 'var(--text-muted)' }}>
                {room.status === 'waiting'
                  ? 'Probá que tu voz se reconozca bien antes de abrir la transmisión.'
                  : 'Cada frase finalizada se envía y traduce automáticamente al idioma de cada oyente.'}
              </p>
            </div>

            {room.status !== 'ended' && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                {listening && (
                  <div className="vu-meter" title="Nivel de audio entrando">
                    {barMultipliers.map((m, idx) => (
                      <div
                        key={idx}
                        className="vu-bar"
                        style={{
                          height: `${Math.max(4, Math.round(4 + audioLevel * 16 * m))}px`,
                        }}
                      />
                    ))}
                  </div>
                )}
                <button
                  className={`btn ${listening ? 'btn-danger' : 'btn-primary'}`}
                  onClick={listening ? stopListening : startListening}
                >
                  {listening ? (
                    <>
                      <MicOff size={17} /> Pausar micrófono
                    </>
                  ) : (
                    <>
                      <Mic size={17} />{' '}
                      {room.status === 'waiting' ? 'Probar micrófono' : 'Activar micrófono'}
                    </>
                  )}
                </button>

                <button
                  className={`btn ${cameraOn ? 'btn-danger' : 'btn-secondary'}`}
                  onClick={toggleCamera}
                  title="Transmisión opcional de video (recomendada solo para demos chicas)"
                >
                  {cameraOn ? (
                    <>
                      <VideoOff size={17} /> Apagar cámara
                    </>
                  ) : (
                    <>
                      <Video size={17} /> Cámara
                    </>
                  )}
                </button>
              </div>
            )}
          </div>

          {cameraError && (
            <div style={{ marginTop: 10, fontSize: '0.84rem', color: '#fca5a5' }}>
              {cameraError}
            </div>
          )}

          {!speechSupported && (
            <div style={{ marginTop: 12, fontSize: '0.84rem', color: '#fcd34d' }}>
              Este navegador no soporta reconocimiento de voz nativo. Usá Google Chrome o Edge para dictado por voz, o enviá texto manualmente abajo.
            </div>
          )}

          {speechError && (
            <div style={{ marginTop: 12, fontSize: '0.84rem', color: '#fca5a5' }}>
              {speechError}
            </div>
          )}

          {/* Transcript / Preview Box stretched to match right column */}
          <div
            className="subtitle-stream"
            style={{
              marginTop: 16,
              flex: 1,
              minHeight: 260,
              maxHeight: '48vh',
              background: 'var(--bg)',
              borderRadius: 12,
              border: '1px solid var(--border)',
              padding: 14,
            }}
          >
            {room.status === 'waiting' ? (
              <>
                {localPreviewLines.length === 0 && !localPreviewInterim && (
                  <div style={{ color: 'var(--text-muted)', fontSize: '0.9rem', margin: 'auto', textAlign: 'center', maxWidth: 380 }}>
                    Tocá <strong>Probar micrófono</strong> y decí una frase de prueba para comprobar que se transcribe sin demoras. Cuando estés listo, tocá <strong>Iniciar charla</strong>.
                  </div>
                )}

                {localPreviewLines.map((line, i) => (
                  <div key={i} className="subtitle-item" style={{ borderColor: 'rgba(245, 158, 11, 0.35)' }}>
                    <div style={{ fontSize: '0.7rem', color: '#fcd34d', marginBottom: 3 }}>
                      VISTA PREVIA LOCAL (NO PUBLICADA)
                    </div>
                    <div style={{ fontSize: '0.95rem', lineHeight: 1.5 }}>{line}</div>
                  </div>
                ))}

                {localPreviewInterim && (
                  <div className="subtitle-item interim">
                    <div style={{ fontSize: '0.7rem', color: '#fcd34d', marginBottom: 3 }}>
                      ESCUCHANDO EN PRUEBA...
                    </div>
                    <div style={{ fontSize: '0.95rem', color: '#fde68a' }}>
                      {localPreviewInterim}
                    </div>
                  </div>
                )}
              </>
            ) : (
              <>
                {room.segments.length === 0 && !interimText && (
                  <div style={{ color: 'var(--text-muted)', fontSize: '0.9rem', margin: 'auto', textAlign: 'center' }}>
                    Sala en vivo. Hablá cerca del micrófono o escribí una frase abajo.
                  </div>
                )}

                {room.segments.map((seg) => (
                  <div key={seg.id} className="subtitle-item">
                    <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginBottom: 4 }}>
                      {formatOffset(seg.offsetMs)}
                    </div>
                    <div style={{ fontSize: '0.96rem', lineHeight: 1.5 }}>{seg.text}</div>
                  </div>
                ))}

                {interimText && (
                  <div className="subtitle-item interim">
                    <div style={{ fontSize: '0.95rem', color: '#c7d2fe' }}>{interimText}</div>
                  </div>
                )}
              </>
            )}
            <div ref={feedEndRef} />
          </div>

          <form
            onSubmit={handleManualSubmit}
            style={{ display: 'flex', gap: 8, marginTop: 14 }}
          >
            <input
              className="input"
              placeholder={
                room.status === 'live'
                  ? 'Enviar frase manual (útil para probar sin micrófono)...'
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
            >
              <Send size={16} />
            </button>
          </form>
        </section>

        {/* Right: QR Code & Audience Info */}
        <section
          className="card"
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'space-between',
            textAlign: 'center',
            gap: 14,
            height: '100%',
          }}
        >
          <div style={{ width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h2 style={{ margin: 0, fontSize: '1.08rem' }}>QR para el público</h2>
            <button
              className="btn btn-primary"
              onClick={() => setQrFullscreen(true)}
              style={{ padding: '7px 12px', fontSize: '0.82rem' }}
            >
              <Maximize2 size={14} /> Proyectar
            </button>
          </div>

          <div style={{ background: 'white', padding: 11, borderRadius: 14 }}>
            <QRCodeSVG value={shareUrl} size={140} level="M" />
          </div>

          <div style={{ width: '100%' }}>
            <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)', marginBottom: 8 }}>
              Código de sala:{' '}
              <strong style={{ color: 'var(--text)', letterSpacing: '0.14em', fontSize: '1rem' }}>
                {room.id}
              </strong>
            </div>

            {lanOrigins.length > 0 && (
              <div style={{ marginBottom: 10, textAlign: 'left' }}>
                <label style={{ display: 'block', fontSize: '0.78rem', color: 'var(--text-muted)', marginBottom: 4 }}>
                  Dirección del QR (IP Wi-Fi para escanear desde el celular):
                </label>
                <select
                  className="select"
                  value={selectedOrigin}
                  onChange={(e) => setSelectedOrigin(e.target.value)}
                  style={{ fontSize: '0.83rem', padding: '8px 10px' }}
                >
                  {lanOrigins.map((origin) => (
                    <option key={origin} value={origin}>
                      {origin} (Red Wi-Fi local)
                    </option>
                  ))}
                  <option value={window.location.origin}>
                    {window.location.origin} (Actual)
                  </option>
                </select>
              </div>
            )}

            <div style={{ display: 'flex', gap: 8 }}>
              <input
                className="input"
                readOnly
                value={shareUrl}
                style={{ fontSize: '0.81rem', padding: '8px 10px' }}
              />
              <button className="btn btn-secondary" onClick={copyLink} title="Copiar enlace">
                {copied ? <Check size={16} color="#6ee7b7" /> : <Copy size={16} />}
              </button>
            </div>
            <div style={{ marginTop: 10 }}>
              <a
                href={`/room/${normalizedId}`}
                target="_blank"
                rel="noreferrer"
                style={{ fontSize: '0.84rem', color: '#a5b4fc', textDecoration: 'underline' }}
              >
                Abrir vista de asistente en otra pestaña →
              </a>
            </div>
          </div>

          {stats.activeLanguages.length > 0 && (
            <div style={{ width: '100%', textAlign: 'left', borderTop: '1px solid var(--border)', paddingTop: 12 }}>
              <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginBottom: 6 }}>
                Idiomas activos en la audiencia:
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {stats.activeLanguages.map((code) => (
                  <span key={code} className="badge badge-ended">
                    {getLanguageOption(code).name}
                  </span>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>

      {room.unansweredQuestions.length > 0 && (
        <section className="card" style={{ marginTop: 20 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
            <HelpCircle size={18} color="#fcd34d" />
            <h3 style={{ margin: 0, fontSize: '1rem' }}>
              Preguntas del público no cubiertas ({room.unansweredQuestions.length})
            </h3>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {room.unansweredQuestions.map((q) => (
              <div
                key={q.id}
                style={{
                  background: 'var(--bg)',
                  border: '1px solid var(--border)',
                  borderRadius: 10,
                  padding: '10px 12px',
                  fontSize: '0.9rem',
                }}
              >
                {q.question}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Fullscreen Event Slide QR Modal */}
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
            <BrandLogo size="lg" />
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
