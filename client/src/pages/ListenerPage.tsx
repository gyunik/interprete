import { FormEvent, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  BookOpen,
  ExternalLink,
  FileText,
  MessageSquareText,
  Send,
  Sparkles,
  Subtitles,
  CheckCircle2,
  AlertCircle,
  Loader2,
  ArrowLeft,
  Copy,
  Check,
  Download,
  SunMoon,
  Smartphone,
  ChevronDown,
  Clock,
  X,
  Video,
  Eye,
  EyeOff,
  Volume2,
  VolumeX,
  Mic,
  Square,
} from 'lucide-react';
import { BrandLogo } from '../components/BrandLogo';
import { FlagIcon } from '../components/FlagIcon';
import { ThemeToggle } from '../components/ThemeToggle';
import { getSocket } from '../socket';
import { getRtcConfig } from '../webrtc';
import { SimpleMarkdown } from '../components/SimpleMarkdown';
import { isTtsSupported, LiveSpeechQueue } from '../tts';
import {
  buildObsidianFileName,
  buildObsidianMarkdown,
  buildTranscriptMarkdown,
  downloadMarkdownFile,
  exportTalkAsPdf,
  openTalkInObsidian,
  QaPair,
} from '../exportTalk';
import {
  getLanguageOption,
  Room,
  SUPPORTED_LANGUAGES,
  TranscriptSegment,
} from '../types';

type Tab = 'subtitles' | 'summary' | 'qa';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  grounded?: boolean;
  questionText?: string;
  sentToSpeaker?: boolean;
}

const FONT_SIZES = ['0.96rem', '1.12rem', '1.3rem', '1.52rem'];
const TTS_RATES = [1.0, 1.2, 1.4];

const QUICK_QUESTIONS = [
  '¿Cuál fue la idea principal de la charla?',
  '¿Qué ejemplos o casos concretos mencionó?',
  '¿Qué recomendaciones o próximos pasos dio?',
];

function formatOffset(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const min = Math.floor(totalSec / 60).toString().padStart(2, '0');
  const sec = (totalSec % 60).toString().padStart(2, '0');
  return `${min}:${sec}`;
}

export function ListenerPage() {
  const { roomId = '' } = useParams();
  const normalizedId = roomId.toUpperCase();

  const [room, setRoom] = useState<Room | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [language, setLanguage] = useState(() => {
    return localStorage.getItem('interprete_lang') || 'es';
  });
  const [langModalOpen, setLangModalOpen] = useState(false);
  const [showOriginal, setShowOriginal] = useState(false);
  const [fontScaleIdx, setFontScaleIdx] = useState(() => {
    const saved = Number(localStorage.getItem('interprete_font_idx'));
    return Number.isFinite(saved) && saved >= 0 && saved < FONT_SIZES.length
      ? saved
      : 1;
  });
  const [oledMode, setOledMode] = useState(() => {
    return localStorage.getItem('interprete_oled') === '1';
  });
  const [keepAwake, setKeepAwake] = useState(false);
  const wakeLockSupported =
    typeof navigator !== 'undefined' && 'wakeLock' in navigator;

  const ttsSupported = isTtsSupported();
  const [audioEnabled, setAudioEnabled] = useState(false);
  const [audioSpeaking, setAudioSpeaking] = useState(false);
  const [ttsRateIdx, setTtsRateIdx] = useState(() => {
    const saved = Number(localStorage.getItem('interprete_tts_rate_idx'));
    return Number.isFinite(saved) && saved >= 0 && saved < TTS_RATES.length
      ? saved
      : 1;
  });

  const [activeTab, setActiveTab] = useState<Tab>('subtitles');
  const [interimText, setInterimText] = useState('');

  const [summaryText, setSummaryText] = useState('');
  const [loadingSummary, setLoadingSummary] = useState(false);
  const [summaryError, setSummaryError] = useState('');
  const [copiedSummary, setCopiedSummary] = useState(false);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [questionInput, setQuestionInput] = useState('');
  const [authorName, setAuthorName] = useState(() => {
    return localStorage.getItem('interprete_author_name') || '';
  });
  const [asking, setAsking] = useState(false);

  const [voiceRecording, setVoiceRecording] = useState(false);
  const [voiceSeconds, setVoiceSeconds] = useState(0);
  const [sendingVoice, setSendingVoice] = useState(false);
  const [voiceError, setVoiceError] = useState('');

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraLimitReached, setCameraLimitReached] = useState(false);
  const [videoVisible, setVideoVisible] = useState(true);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);

  const subtitlesBoxRef = useRef<HTMLDivElement | null>(null);
  const chatBoxRef = useRef<HTMLDivElement | null>(null);
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const peerRef = useRef<RTCPeerConnection | null>(null);
  const endedAudioRef = useRef<HTMLAudioElement | null>(null);
  const voiceRecorderRef = useRef<MediaRecorder | null>(null);
  const voiceStreamRef = useRef<MediaStream | null>(null);
  const voiceTimerRef = useRef<number | null>(null);
  const voiceCancelledRef = useRef(false);

  const speechQueueRef = useRef<LiveSpeechQueue | null>(null);
  const audioEnabledRef = useRef(audioEnabled);
  const languageRef = useRef(language);
  const sourceLanguageRef = useRef(room?.sourceLanguage ?? 'es');
  const pendingAudioSegIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const queue = new LiveSpeechQueue(setAudioSpeaking);
    speechQueueRef.current = queue;
    return () => {
      queue.clear();
      speechQueueRef.current = null;
    };
  }, []);

  useEffect(() => {
    audioEnabledRef.current = audioEnabled;
    if (!audioEnabled) {
      pendingAudioSegIdsRef.current.clear();
      speechQueueRef.current?.clear();
    }
  }, [audioEnabled]);

  useEffect(() => {
    languageRef.current = language;
    pendingAudioSegIdsRef.current.clear();
    speechQueueRef.current?.clear();
  }, [language]);

  useEffect(() => {
    sourceLanguageRef.current = room?.sourceLanguage ?? 'es';
  }, [room?.sourceLanguage]);

  useEffect(() => {
    const rate = TTS_RATES[ttsRateIdx] ?? 1.2;
    speechQueueRef.current?.setRate(rate);
    localStorage.setItem('interprete_tts_rate_idx', String(ttsRateIdx));
  }, [ttsRateIdx]);

  useEffect(() => {
    if (oledMode) {
      document.body.classList.remove('light-mode');
      document.body.classList.add('oled-mode');
      localStorage.setItem('interprete_oled', '1');
    } else {
      document.body.classList.remove('oled-mode');
      localStorage.setItem('interprete_oled', '0');
    }
    return () => {
      document.body.classList.remove('oled-mode');
    };
  }, [oledMode]);

  useEffect(() => {
    localStorage.setItem('interprete_font_idx', String(fontScaleIdx));
  }, [fontScaleIdx]);

  useEffect(() => {
    let active = true;

    async function acquireWakeLock() {
      if (!keepAwake || !wakeLockSupported) return;
      try {
        const sentinel = await navigator.wakeLock.request('screen');
        if (active) {
          wakeLockRef.current = sentinel;
        } else {
          sentinel.release().catch(() => {});
        }
      } catch {
        // Ignore if battery saver or browser blocks wake lock
      }
    }

    function onVisibilityChange() {
      if (document.visibilityState === 'visible' && keepAwake) {
        acquireWakeLock();
      }
    }

    if (keepAwake) {
      acquireWakeLock();
      document.addEventListener('visibilitychange', onVisibilityChange);
    } else if (wakeLockRef.current) {
      wakeLockRef.current.release().catch(() => {});
      wakeLockRef.current = null;
    }

    return () => {
      active = false;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (wakeLockRef.current) {
        wakeLockRef.current.release().catch(() => {});
        wakeLockRef.current = null;
      }
    };
  }, [keepAwake, wakeLockSupported]);

  useEffect(() => {
    async function loadRoom() {
      try {
        const res = await fetch(`/api/rooms/${normalizedId}`);
        if (!res.ok) throw new Error('Sala no encontrada');
        const data = await res.json();
        const loadedRoom: Room = data.room;
        setRoom(loadedRoom);

        const preferred =
          localStorage.getItem('interprete_lang') || loadedRoom.sourceLanguage;
        setLanguage(preferred);

        if (loadedRoom.summaries[preferred]) {
          setSummaryText(loadedRoom.summaries[preferred]);
        }

        if (
          preferred !== loadedRoom.sourceLanguage &&
          loadedRoom.segments.some((s) => !s.translations[preferred])
        ) {
          fetch(`/api/rooms/${normalizedId}/translate-history`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ language: preferred }),
          })
            .then((r) => (r.ok ? r.json() : null))
            .then((trData) => {
              if (!trData?.translations) return;
              const map: Record<string, string> = trData.translations;
              setRoom((prev) =>
                prev
                  ? {
                      ...prev,
                      segments: prev.segments.map((s) =>
                        map[s.id]
                          ? {
                              ...s,
                              translations: {
                                ...s.translations,
                                [preferred]: map[s.id],
                              },
                            }
                          : s
                      ),
                    }
                  : prev
              );
            })
            .catch(() => {});
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Error cargando charla');
      } finally {
        setLoading(false);
      }
    }
    loadRoom();
  }, [normalizedId]);

  useEffect(() => {
    if (!room) return;
    const socket = getSocket();
    socket.emit('join-room', {
      roomId: normalizedId,
      role: 'listener',
      language,
    });

    const onTalkStarted = (payload: { startedAt?: number }) => {
      setRoom((prev) =>
        prev
          ? {
              ...prev,
              status: 'live',
              startedAt: payload.startedAt ?? prev.startedAt ?? Date.now(),
              endedAt: undefined,
            }
          : prev
      );
    };

    const onInterim = (payload: { text: string }) => {
      setInterimText(payload.text || '');
    };

    const onSegmentCreated = (seg: TranscriptSegment) => {
      setRoom((prev) => {
        if (!prev) return prev;
        if (prev.segments.some((s) => s.id === seg.id)) return prev;
        return { ...prev, segments: [...prev.segments, seg] };
      });

      if (audioEnabledRef.current) {
        const targetLang = languageRef.current;
        if (targetLang === sourceLanguageRef.current) {
          speechQueueRef.current?.enqueue(seg.text, targetLang);
        } else if (seg.translations[targetLang]) {
          speechQueueRef.current?.enqueue(seg.translations[targetLang], targetLang);
        } else {
          pendingAudioSegIdsRef.current.add(seg.id);
        }
      }
    };

    const onSegmentTranslated = (payload: {
      segmentId: string;
      translations: Record<string, string>;
    }) => {
      setRoom((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          segments: prev.segments.map((s) =>
            s.id === payload.segmentId
              ? {
                  ...s,
                  translations: { ...s.translations, ...payload.translations },
                }
              : s
          ),
        };
      });

      if (audioEnabledRef.current) {
        const targetLang = languageRef.current;
        const translatedText = payload.translations[targetLang];
        if (translatedText && pendingAudioSegIdsRef.current.has(payload.segmentId)) {
          pendingAudioSegIdsRef.current.delete(payload.segmentId);
          speechQueueRef.current?.enqueue(translatedText, targetLang);
        }
      }
    };

    const onTalkEnded = () => {
      setInterimText('');
      setRoom((prev) =>
        prev ? { ...prev, status: 'ended', endedAt: Date.now() } : prev
      );
    };

    const onTalkReopened = () => {
      setRoom((prev) =>
        prev ? { ...prev, status: 'live', endedAt: undefined } : prev
      );
    };

    const onTalkAudioReady = (payload: {
      hasAudio?: boolean;
      audioMimeType?: string;
    }) => {
      setRoom((prev) =>
        prev
          ? {
              ...prev,
              hasAudio: Boolean(payload.hasAudio),
              audioMimeType: payload.audioMimeType ?? prev.audioMimeType,
            }
          : prev
      );
    };

    const cleanupPeer = () => {
      if (peerRef.current) {
        peerRef.current.close();
        peerRef.current = null;
      }
      setRemoteStream(null);
    };

    const onCameraStatus = (payload: {
      active: boolean;
      limitReached?: boolean;
    }) => {
      setCameraActive(Boolean(payload.active));
      setCameraLimitReached(Boolean(payload.limitReached));
      if (!payload.active || payload.limitReached) {
        cleanupPeer();
      }
    };

    const onWebRtcOffer = async (payload: {
      from: string;
      offer: RTCSessionDescriptionInit;
    }) => {
      const rtcConfig = await getRtcConfig();
      cleanupPeer();
      const pc = new RTCPeerConnection(rtcConfig);
      peerRef.current = pc;

      pc.ontrack = (ev) => {
        if (ev.streams && ev.streams[0]) {
          setRemoteStream(ev.streams[0]);
        }
      };

      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          socket.emit('webrtc-ice-candidate', {
            to: payload.from,
            candidate: ev.candidate,
          });
        }
      };

      try {
        await pc.setRemoteDescription(new RTCSessionDescription(payload.offer));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        socket.emit('webrtc-answer', { to: payload.from, answer });
      } catch {
        cleanupPeer();
      }
    };

    const onWebRtcIce = async (payload: {
      from: string;
      candidate: RTCIceCandidateInit;
    }) => {
      if (!peerRef.current) return;
      try {
        await peerRef.current.addIceCandidate(new RTCIceCandidate(payload.candidate));
      } catch {
        // ignore invalid candidate
      }
    };

    socket.on('talk-started', onTalkStarted);
    socket.on('interim-subtitle', onInterim);
    socket.on('segment-created', onSegmentCreated);
    socket.on('segment-translated', onSegmentTranslated);
    socket.on('talk-ended', onTalkEnded);
    socket.on('talk-reopened', onTalkReopened);
    socket.on('talk-audio-ready', onTalkAudioReady);
    socket.on('camera-status', onCameraStatus);
    socket.on('webrtc-offer', onWebRtcOffer);
    socket.on('webrtc-ice-candidate', onWebRtcIce);

    return () => {
      socket.off('talk-started', onTalkStarted);
      socket.off('interim-subtitle', onInterim);
      socket.off('segment-created', onSegmentCreated);
      socket.off('segment-translated', onSegmentTranslated);
      socket.off('talk-ended', onTalkEnded);
      socket.off('talk-reopened', onTalkReopened);
      socket.off('talk-audio-ready', onTalkAudioReady);
      socket.off('camera-status', onCameraStatus);
      socket.off('webrtc-offer', onWebRtcOffer);
      socket.off('webrtc-ice-candidate', onWebRtcIce);
      cleanupPeer();
    };
  }, [normalizedId, Boolean(room)]);

  useEffect(() => {
    if (cameraActive && videoVisible && remoteVideoRef.current && remoteStream) {
      remoteVideoRef.current.srcObject = remoteStream;
    }
  }, [cameraActive, videoVisible, remoteStream]);

  useEffect(() => {
    if (activeTab === 'subtitles' && subtitlesBoxRef.current) {
      subtitlesBoxRef.current.scrollTop = subtitlesBoxRef.current.scrollHeight;
    }
  }, [room?.segments.length, interimText, activeTab]);

  useEffect(() => {
    if (activeTab === 'qa' && chatBoxRef.current) {
      chatBoxRef.current.scrollTop = chatBoxRef.current.scrollHeight;
    }
  }, [messages.length, activeTab]);

  async function handleLanguageChange(nextLang: string) {
    setLanguage(nextLang);
    setLangModalOpen(false);
    localStorage.setItem('interprete_lang', nextLang);
    getSocket().emit('change-language', {
      roomId: normalizedId,
      language: nextLang,
    });

    if (room?.summaries[nextLang]) {
      setSummaryText(room.summaries[nextLang]);
    } else {
      setSummaryText('');
    }

    if (room && nextLang !== room.sourceLanguage) {
      const hasMissing = room.segments.some((s) => !s.translations[nextLang]);
      if (hasMissing) {
        try {
          const res = await fetch(
            `/api/rooms/${normalizedId}/translate-history`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ language: nextLang }),
            }
          );
          if (res.ok) {
            const data = await res.json();
            const map: Record<string, string> = data.translations || {};
            setRoom((prev) => {
              if (!prev) return prev;
              return {
                ...prev,
                segments: prev.segments.map((s) =>
                  map[s.id]
                    ? {
                        ...s,
                        translations: { ...s.translations, [nextLang]: map[s.id] },
                      }
                    : s
                ),
              };
            });
          }
        } catch {
          // ignore
        }
      }
    }
  }

  async function handleGenerateSummary(force = false) {
    setLoadingSummary(true);
    setSummaryError('');
    try {
      const res = await fetch(`/api/rooms/${normalizedId}/summary`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ language, force }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'No se pudo generar el resumen');
      }
      setSummaryText(data.summary);
      setRoom((prev) =>
        prev
          ? { ...prev, summaries: { ...prev.summaries, [language]: data.summary } }
          : prev
      );
    } catch (err) {
      setSummaryError(
        err instanceof Error ? err.message : 'Error generando resumen'
      );
    } finally {
      setLoadingSummary(false);
    }
  }

  async function handleCopySummary() {
    if (!summaryText) return;
    try {
      await navigator.clipboard.writeText(summaryText);
      setCopiedSummary(true);
      setTimeout(() => setCopiedSummary(false), 2000);
    } catch {
      // ignore
    }
  }

  function handleDownloadSummary() {
    if (!summaryText || !room) return;
    const content = `# Resumen: ${room.title}\nOrador: ${room.speakerName}\nIdioma: ${getLanguageOption(language).name}\n\n${summaryText}\n`;
    downloadMarkdownFile(`resumen-${room.id.toLowerCase()}-${language}.md`, content);
  }

  function handleDownloadTranscript() {
    if (!room || room.segments.length === 0) return;
    const content = buildTranscriptMarkdown({
      room,
      language,
      includeOriginal: showOriginal,
      summaryText: summaryText || room.summaries?.[language],
    });
    downloadMarkdownFile(`transcripcion-${room.id.toLowerCase()}-${language}.md`, content);
  }

  function handleExportPdf() {
    if (!room || room.segments.length === 0) return;
    exportTalkAsPdf({
      room,
      language,
      includeOriginal: showOriginal,
      summaryText: summaryText || room.summaries?.[language],
    });
  }

  function collectQaPairs(): QaPair[] {
    const pairs: QaPair[] = [];
    for (let i = 0; i < messages.length; i += 1) {
      const current = messages[i];
      const next = messages[i + 1];
      if (current.role === 'user' && next?.role === 'assistant') {
        pairs.push({ question: current.text, answer: next.text });
        i += 1;
      }
    }
    return pairs;
  }

  function handleDownloadObsidian() {
    if (!room || room.segments.length === 0) return;
    const content = buildObsidianMarkdown({
      room,
      language,
      includeOriginal: showOriginal,
      summaryText: summaryText || room.summaries?.[language],
      qaPairs: collectQaPairs(),
    });
    downloadMarkdownFile(`${buildObsidianFileName(room)}.md`, content);
  }

  function handleOpenInObsidian() {
    if (!room || room.segments.length === 0) return;
    openTalkInObsidian({
      room,
      language,
      includeOriginal: showOriginal,
      summaryText: summaryText || room.summaries?.[language],
      qaPairs: collectQaPairs(),
    });
  }

  async function submitQuestion(text: string) {
    const q = text.trim();
    if (!q || asking) return;

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: q,
    };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setQuestionInput('');
    setAsking(true);

    try {
      const res = await fetch(`/api/rooms/${normalizedId}/ask`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: q,
          language,
          history: nextHistory.map((m) => ({ role: m.role, text: m.text })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Error respondiendo la pregunta');
      }
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: data.answer,
          grounded: data.grounded,
          questionText: q,
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: 'assistant',
          text:
            err instanceof Error
              ? err.message
              : 'Hubo un problema al procesar tu consulta.',
          grounded: false,
        },
      ]);
    } finally {
      setAsking(false);
    }
  }

  function handleAskQuestion(e: FormEvent) {
    e.preventDefault();
    submitQuestion(questionInput);
  }

  function cleanupVoiceResources() {
    if (voiceTimerRef.current !== null) {
      window.clearInterval(voiceTimerRef.current);
      voiceTimerRef.current = null;
    }
    voiceStreamRef.current?.getTracks().forEach((t) => t.stop());
    voiceStreamRef.current = null;
    voiceRecorderRef.current = null;
  }

  useEffect(() => {
    return () => {
      voiceCancelledRef.current = true;
      if (voiceRecorderRef.current && voiceRecorderRef.current.state !== 'inactive') {
        voiceRecorderRef.current.stop();
      }
      cleanupVoiceResources();
    };
  }, []);

  async function uploadVoiceQuestion(blob: Blob, mimeType: string) {
    setSendingVoice(true);
    setVoiceError('');
    try {
      const res = await fetch(
        `/api/rooms/${normalizedId}/voice-question?language=${encodeURIComponent(language)}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': mimeType || 'audio/webm',
            'X-Listener-Language': language,
            ...(authorName.trim()
              ? { 'X-Author-Name': encodeURIComponent(authorName.trim()) }
              : {}),
          },
          body: blob,
        }
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'No se pudo procesar la pregunta de voz.');
      }

      const item = data.item as {
        id: string;
        question: string;
        originalQuestion?: string;
      };
      const userText = item.originalQuestion || item.question;
      setMessages((prev) => [
        ...prev,
        {
          id: `${Date.now()}-vq-u`,
          role: 'user',
          text: `🎤 ${userText}`,
        },
        {
          id: `${Date.now()}-vq-a`,
          role: 'assistant',
          text:
            item.originalQuestion && item.originalQuestion !== item.question
              ? `Pregunta enviada al orador ✓ (traducida: "${item.question}")`
              : 'Pregunta enviada al orador ✓',
          sentToSpeaker: true,
        },
      ]);
    } catch (err) {
      setVoiceError(
        err instanceof Error ? err.message : 'Error enviando la pregunta de voz.'
      );
    } finally {
      setSendingVoice(false);
    }
  }

  async function startVoiceQuestion() {
    if (voiceRecording || sendingVoice) return;
    setVoiceError('');

    if (
      typeof MediaRecorder === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      setVoiceError('Tu navegador no soporta grabación de voz. Escribí tu pregunta abajo.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      voiceStreamRef.current = stream;
      voiceCancelledRef.current = false;

      const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];
      const preferredMime =
        MediaRecorder.isTypeSupported
          ? candidates.find((t) => MediaRecorder.isTypeSupported(t)) ?? ''
          : '';
      const recorder = new MediaRecorder(
        stream,
        preferredMime ? { mimeType: preferredMime } : undefined
      );
      const resolvedMime = (recorder.mimeType || preferredMime || 'audio/webm')
        .split(';')[0]
        .trim();
      const chunks: BlobPart[] = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };

      recorder.onstop = () => {
        cleanupVoiceResources();
        setVoiceRecording(false);
        setVoiceSeconds(0);
        if (voiceCancelledRef.current) return;
        if (chunks.length > 0) {
          const blob = new Blob(chunks, { type: resolvedMime });
          void uploadVoiceQuestion(blob, resolvedMime);
        }
      };

      voiceRecorderRef.current = recorder;
      setVoiceSeconds(0);
      setVoiceRecording(true);
      recorder.start();

      voiceTimerRef.current = window.setInterval(() => {
        setVoiceSeconds((prev) => {
          const next = prev + 1;
          if (next >= 30) {
            if (recorder.state !== 'inactive') {
              recorder.stop();
            }
            return 30;
          }
          return next;
        });
      }, 1000);
    } catch {
      cleanupVoiceResources();
      setVoiceRecording(false);
      setVoiceError('No se pudo acceder al micrófono. Verificá los permisos del navegador.');
    }
  }

  function stopAndSendVoiceQuestion() {
    voiceCancelledRef.current = false;
    if (voiceRecorderRef.current && voiceRecorderRef.current.state !== 'inactive') {
      voiceRecorderRef.current.stop();
    }
  }

  function cancelVoiceQuestion() {
    voiceCancelledRef.current = true;
    if (voiceRecorderRef.current && voiceRecorderRef.current.state !== 'inactive') {
      voiceRecorderRef.current.stop();
    } else {
      cleanupVoiceResources();
      setVoiceRecording(false);
      setVoiceSeconds(0);
    }
  }

  async function sendQuestionToSpeaker(msgId: string, questionText: string) {
    try {
      const res = await fetch(`/api/rooms/${normalizedId}/unanswered`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: questionText,
          language,
          authorName: authorName.trim() || undefined,
        }),
      });
      if (res.ok) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === msgId ? { ...m, sentToSpeaker: true } : m
          )
        );
      }
    } catch {
      // ignore
    }
  }

  if (loading) {
    return <div className="container-narrow">Conectando con la charla...</div>;
  }

  if (error || !room) {
    return (
      <div className="container-narrow">
        <div className="card">
          <p style={{ color: '#fca5a5' }}>{error || 'Sala no encontrada'}</p>
          <Link className="btn btn-secondary" to="/">
            Volver al inicio
          </Link>
        </div>
      </div>
    );
  }

  const isTranslated = language !== room.sourceLanguage;
  const activeLangObj = getLanguageOption(language);
  const activeFontSize = FONT_SIZES[fontScaleIdx];
  const featuredFontSize =
    FONT_SIZES[Math.min(FONT_SIZES.length - 1, fontScaleIdx + 1)];

  return (
    <div className="listener-viewport">
      {/* Top Bar */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexShrink: 0 }}>
        <Link to="/">
          <BrandLogo size="sm" />
        </Link>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <ThemeToggle />
          <Link to="/" className="btn btn-ghost">
            <ArrowLeft size={13} /> Salas
          </Link>
        </div>
      </div>

      {/* Fixed Event & Language Header */}
      <header className="card" style={{ padding: '12px 14px', flexShrink: 0 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
          <div>
            <h1 style={{ margin: 0, fontSize: '1.15rem', lineHeight: 1.25 }}>
              {room.title}
            </h1>
            <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)', marginTop: 3 }}>
              {room.speakerName} · Habla en {getLanguageOption(room.sourceLanguage).name}
              {room.scheduledStart ? ` · Inicio: ${room.scheduledStart} hs` : ''}
            </div>
          </div>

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

        {/* Single Clean Language Picker Trigger */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="lang-picker-btn"
            onClick={() => setLangModalOpen(true)}
          >
            <FlagIcon code={activeLangObj.code} size={22} />
            <span>
              {activeLangObj.name}
              {activeLangObj.code === room.sourceLanguage ? ' (Original)' : ''}
            </span>
            <ChevronDown size={15} color="var(--text-muted)" />
          </button>

          {isTranslated && (
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.8rem', color: 'var(--text-muted)', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={showOriginal}
                onChange={(e) => setShowOriginal(e.target.checked)}
              />
              Ver original
            </label>
          )}
        </div>

        {/* Auditorium Reading Controls */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 10, paddingTop: 10, borderTop: '1px solid var(--border)', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => setFontScaleIdx((i) => Math.max(0, i - 1))}
            disabled={fontScaleIdx === 0}
            title="Achicar letra"
          >
            A-
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() =>
              setFontScaleIdx((i) => Math.min(FONT_SIZES.length - 1, i + 1))
            }
            disabled={fontScaleIdx === FONT_SIZES.length - 1}
            title="Agrandar letra"
          >
            A+
          </button>

          <button
            type="button"
            className={`btn btn-ghost ${oledMode ? 'active' : ''}`}
            onClick={() => setOledMode((v) => !v)}
            title="Fondo negro puro para auditorios oscuros"
          >
            <SunMoon size={14} /> OLED
          </button>

          {wakeLockSupported && (
            <button
              type="button"
              className={`btn btn-ghost ${keepAwake ? 'active' : ''}`}
              onClick={() => setKeepAwake((v) => !v)}
              title="Evitar que la pantalla del celular se apague"
            >
              <Smartphone size={14} /> {keepAwake ? 'Pantalla activa' : 'Mantener encendida'}
            </button>
          )}

          {ttsSupported && (
            <>
              <button
                type="button"
                className={`btn btn-ghost ${audioEnabled ? 'active' : ''}`}
                onClick={() => {
                  const next = !audioEnabled;
                  if (next) {
                    speechQueueRef.current?.unlock();
                  }
                  setAudioEnabled(next);
                }}
                title="Escuchar en vivo los subtítulos en tu idioma"
              >
                {audioEnabled ? <Volume2 size={14} /> : <VolumeX size={14} />}
                {audioEnabled
                  ? audioSpeaking
                    ? 'Hablando...'
                    : 'Audio activo'
                  : 'Escuchar audio'}
              </button>

              {audioEnabled && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() =>
                    setTtsRateIdx((i) => (i + 1) % TTS_RATES.length)
                  }
                  title="Cambiar velocidad de lectura"
                >
                  {TTS_RATES[ttsRateIdx]}x
                </button>
              )}
            </>
          )}
        </div>
      </header>

      {/* Optional Live Speaker Video (fixed above tabs/subtitles, never covered) */}
      {cameraActive && (
        <section className="card" style={{ padding: '10px 12px', flexShrink: 0 }}>
          {cameraLimitReached ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.84rem', color: 'var(--text-muted)' }}>
              <AlertCircle size={16} color="#f59e0b" />
              <span>
                <strong>Video al límite de espectadores.</strong> Seguí la charla por subtítulos.
              </span>
            </div>
          ) : (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: videoVisible ? 8 : 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: '0.84rem', fontWeight: 600 }}>
                  <Video size={15} color="#10b981" />
                  Video del orador
                </div>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => setVideoVisible((v) => !v)}
                >
                  {videoVisible ? (
                    <>
                      <EyeOff size={14} /> Ocultar
                    </>
                  ) : (
                    <>
                      <Eye size={14} /> Ver video
                    </>
                  )}
                </button>
              </div>

              {videoVisible && (
                remoteStream ? (
                  <video
                    ref={remoteVideoRef}
                    autoPlay
                    playsInline
                    muted
                    style={{
                      width: '100%',
                      maxHeight: 175,
                      borderRadius: 10,
                      background: '#000',
                      objectFit: 'cover',
                      display: 'block',
                    }}
                  />
                ) : (
                  <div
                    style={{
                      height: 96,
                      borderRadius: 10,
                      background: 'var(--bg)',
                      border: '1px solid var(--border)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 8,
                      color: 'var(--text-muted)',
                      fontSize: '0.84rem',
                    }}
                  >
                    <Loader2 size={16} /> Conectando video del orador...
                  </div>
                )
              )}
            </>
          )}
        </section>
      )}

      {/* Waiting State vs Active Talk */}
      {room.status === 'waiting' ? (
        <section className="card" style={{ textAlign: 'center', padding: '36px 20px' }}>
          <div
            style={{
              width: 52,
              height: 52,
              borderRadius: 16,
              background: 'rgba(245, 158, 11, 0.14)',
              border: '1px solid rgba(245, 158, 11, 0.35)',
              display: 'grid',
              placeItems: 'center',
              margin: '0 auto 14px',
              color: '#fcd34d',
            }}
          >
            <Clock size={24} />
          </div>
          <h2 style={{ margin: '0 0 8px', fontSize: '1.25rem' }}>
            La charla todavía no comenzó
          </h2>
          {room.scheduledStart && (
            <p style={{ margin: '0 0 10px', color: '#fcd34d', fontWeight: 600, fontSize: '1rem' }}>
              Horario de inicio programado: {room.scheduledStart} hs
            </p>
          )}
          <p style={{ margin: '0 auto', maxWidth: 440, color: 'var(--text-muted)', fontSize: '0.92rem', lineHeight: 1.55 }}>
            Ya estás conectado. Podés elegir tu idioma arriba mientras esperás; los subtítulos aparecerán automáticamente apenas {room.speakerName} inicie la charla.
          </p>
        </section>
      ) : (
        <>
          {/* Navigation Tabs */}
          <div className="tabs" style={{ flexShrink: 0 }}>
            <button
              className={`tab-btn ${activeTab === 'subtitles' ? 'active' : ''}`}
              onClick={() => setActiveTab('subtitles')}
            >
              <Subtitles size={16} /> Subtítulos
            </button>
            <button
              className={`tab-btn ${activeTab === 'summary' ? 'active' : ''}`}
              onClick={() => {
                setActiveTab('summary');
                if (!summaryText && room.segments.length > 0 && !loadingSummary) {
                  handleGenerateSummary(false);
                }
              }}
            >
              <FileText size={16} /> Resumen
            </button>
            <button
              className={`tab-btn ${activeTab === 'qa' ? 'active' : ''}`}
              onClick={() => setActiveTab('qa')}
            >
              <MessageSquareText size={16} /> Preguntar
            </button>
          </div>

          {/* Tab 1: Subtitles */}
          {activeTab === 'subtitles' && (
            <section style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
              {room.status === 'ended' && (
                <div
                  style={{
                    flexShrink: 0,
                    padding: '10px 12px',
                    borderRadius: 12,
                    background: 'rgba(99, 102, 241, 0.14)',
                    border: '1px solid rgba(99, 102, 241, 0.35)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      flexWrap: 'wrap',
                    }}
                  >
                    <span style={{ fontSize: '0.85rem' }}>
                      La charla finalizó. Ya podés ver el resumen o preguntar lo que quedó pendiente.
                    </span>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button
                        className="btn btn-primary"
                        style={{ padding: '6px 11px', fontSize: '0.8rem' }}
                        onClick={() => {
                          setActiveTab('summary');
                          if (!summaryText && room.segments.length > 0) {
                            handleGenerateSummary(false);
                          }
                        }}
                      >
                        Ver resumen
                      </button>
                      <button
                        className="btn btn-secondary"
                        style={{ padding: '6px 11px', fontSize: '0.8rem' }}
                        onClick={() => setActiveTab('qa')}
                      >
                        Hacer pregunta
                      </button>
                    </div>
                  </div>
                  {room.hasAudio && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                        <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                          Audio de la charla (7 días · tocá un minuto abajo para saltar)
                        </span>
                        <a
                          href={`/api/rooms/${room.id}/audio?download=1`}
                          className="btn btn-secondary"
                          style={{ padding: '4px 9px', fontSize: '0.75rem', textDecoration: 'none' }}
                        >
                          <Download size={13} /> Descargar audio
                        </a>
                      </div>
                      <audio
                        ref={endedAudioRef}
                        controls
                        src={`/api/rooms/${room.id}/audio`}
                        preload="metadata"
                        style={{ width: '100%', height: 38 }}
                      />
                    </div>
                  )}
                </div>
              )}

              {room.segments.length > 0 && (
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, flexShrink: 0, flexWrap: 'wrap' }}>
                  <button
                    className="btn btn-secondary"
                    style={{ padding: '5px 10px', fontSize: '0.78rem' }}
                    onClick={handleDownloadTranscript}
                    title="Descargar transcripción en tu idioma (.md)"
                  >
                    <Download size={13} /> Transcripción .md
                  </button>
                  <button
                    className="btn btn-secondary"
                    style={{ padding: '5px 10px', fontSize: '0.78rem' }}
                    onClick={handleExportPdf}
                    title="Exportar transcripción y resumen en PDF"
                  >
                    <FileText size={13} /> Exportar PDF
                  </button>
                  <button
                    className="btn btn-secondary"
                    style={{ padding: '5px 10px', fontSize: '0.78rem' }}
                    onClick={handleDownloadObsidian}
                    title="Descargar nota Markdown para Obsidian (Plantilla Charla)"
                  >
                    <BookOpen size={13} /> Obsidian .md
                  </button>
                  <button
                    className="btn btn-secondary"
                    style={{ padding: '5px 10px', fontSize: '0.78rem' }}
                    onClick={handleOpenInObsidian}
                    title="Abrir o crear esta charla directamente en Obsidian"
                  >
                    <ExternalLink size={13} /> Abrir en Obsidian
                  </button>
                </div>
              )}

              <div ref={subtitlesBoxRef} className="listener-scroll-area">
                {room.segments.length === 0 && !interimText && (
                  <div className="card" style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 32 }}>
                    Charla iniciada. Esperando las primeras palabras de {room.speakerName}...
                  </div>
                )}

                {room.segments.map((seg, idx) => {
                  const isLatest = idx === room.segments.length - 1 && !interimText;
                  const displayText = seg.translations[language] || seg.text;
                  const waitingTranslation =
                    isTranslated && !seg.translations[language];

                  return (
                    <div
                      key={seg.id}
                      className={`subtitle-item ${isLatest ? 'featured' : 'history'}`}
                    >
                      <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginBottom: 4 }}>
                        {room.status === 'ended' && room.hasAudio ? (
                          <button
                            type="button"
                            onClick={() => {
                              const el = endedAudioRef.current;
                              if (!el) return;
                              el.currentTime = Math.max(0, seg.offsetMs / 1000);
                              el.play().catch(() => {});
                            }}
                            style={{
                              background: 'transparent',
                              border: 'none',
                              padding: 0,
                              color: '#a5b4fc',
                              cursor: 'pointer',
                              fontSize: 'inherit',
                              fontWeight: 600,
                            }}
                            title="Reproducir audio desde este momento"
                          >
                            ▶ {formatOffset(seg.offsetMs)}
                          </button>
                        ) : (
                          formatOffset(seg.offsetMs)
                        )}
                      </div>
                      <div
                        style={{
                          fontSize: isLatest ? featuredFontSize : activeFontSize,
                          lineHeight: 1.5,
                          fontWeight: isLatest ? 600 : 400,
                        }}
                      >
                        {displayText}
                        {waitingTranslation && (
                          <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginLeft: 8 }}>
                            (traduciendo...)
                          </span>
                        )}
                      </div>
                      {showOriginal && isTranslated && seg.translations[language] && (
                        <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)', marginTop: 6 }}>
                          {seg.text}
                        </div>
                      )}
                    </div>
                  );
                })}

                {interimText && (
                  <div className="subtitle-item interim">
                    <div style={{ fontSize: featuredFontSize, color: 'var(--text)', lineHeight: 1.5, fontWeight: 500 }}>
                      {interimText}
                    </div>
                  </div>
                )}
              </div>
            </section>
          )}

          {/* Tab 2: Summary */}
          {activeTab === 'summary' && (
            <section className="card" style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 14, flexWrap: 'wrap' }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: '1.08rem', display: 'flex', alignItems: 'center', gap: 7 }}>
                    <Sparkles size={17} color="#a5b4fc" />
                    Resumen en {activeLangObj.name}
                  </h2>
                  <p style={{ margin: '2px 0 0', fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                    Generado estrictamente a partir de lo que dijo {room.speakerName}.
                  </p>
                </div>

                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {summaryText && (
                    <>
                      <button
                        className="btn btn-secondary"
                        onClick={handleCopySummary}
                        style={{ padding: '7px 10px', fontSize: '0.82rem' }}
                      >
                        {copiedSummary ? <Check size={14} color="#6ee7b7" /> : <Copy size={14} />}
                        {copiedSummary ? 'Copiado' : 'Copiar'}
                      </button>
                      <button
                        className="btn btn-secondary"
                        onClick={handleDownloadSummary}
                        style={{ padding: '7px 10px', fontSize: '0.82rem' }}
                      >
                        <Download size={14} /> Descargar
                      </button>
                    </>
                  )}
                  <button
                    className="btn btn-secondary"
                    onClick={() => handleGenerateSummary(true)}
                    disabled={loadingSummary || room.segments.length === 0}
                    style={{ padding: '7px 10px', fontSize: '0.82rem' }}
                  >
                    {loadingSummary ? 'Generando...' : 'Regenerar'}
                  </button>
                </div>
              </div>

              {room.segments.length === 0 && (
                <div style={{ color: 'var(--text-muted)', fontSize: '0.9rem' }}>
                  Todavía no hay texto transcrito para resumir.
                </div>
              )}

              {loadingSummary && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: '#c7d2fe', padding: '16px 0' }}>
                  <Loader2 size={18} /> Resumiendo la charla en {activeLangObj.name}...
                </div>
              )}

              {summaryError && (
                <div style={{ color: '#fca5a5', fontSize: '0.9rem' }}>{summaryError}</div>
              )}

              {!loadingSummary && summaryText && <SimpleMarkdown content={summaryText} />}
            </section>
          )}

          {/* Tab 3: Strict Grounded Q&A */}
          {activeTab === 'qa' && (
            <section className="card" style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ flexShrink: 0 }}>
                <h2 style={{ margin: 0, fontSize: '1.08rem' }}>
                  Preguntale a la charla
                </h2>
                <p style={{ margin: '3px 0 0', fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                  La IA responde <strong>únicamente</strong> con información dicha por el orador. Si no se mencionó en el evento, te avisará.
                </p>
              </div>

              <div
                ref={chatBoxRef}
                style={{
                  flex: 1,
                  minHeight: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                  overflowY: 'auto',
                  padding: 12,
                  background: 'var(--bg)',
                  borderRadius: 12,
                  border: '1px solid var(--border)',
                }}
              >
                {messages.length === 0 && (
                  <div style={{ margin: 'auto', textAlign: 'center', padding: 12, maxWidth: 460 }}>
                    <div style={{ color: 'var(--text-muted)', fontSize: '0.88rem', marginBottom: 12 }}>
                      ¿Te quedó alguna duda que no te animaste a preguntar? Escribila abajo o probá con una de estas:
                    </div>
                    {room.segments.length > 0 && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                        {QUICK_QUESTIONS.map((q) => (
                          <button
                            key={q}
                            type="button"
                            className="btn btn-secondary"
                            style={{ fontSize: '0.82rem', padding: '8px 12px', justifyContent: 'flex-start', textAlign: 'left' }}
                            onClick={() => submitQuestion(q)}
                          >
                            {q}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {messages.map((msg) => (
                  <div
                    key={msg.id}
                    style={{
                      alignSelf: msg.role === 'user' ? 'flex-end' : 'flex-start',
                      maxWidth: '88%',
                      background:
                        msg.role === 'user' ? 'var(--primary)' : 'var(--surface-2)',
                      color: 'var(--text)',
                      padding: '10px 13px',
                      borderRadius: 12,
                      fontSize: '0.92rem',
                      lineHeight: 1.5,
                    }}
                  >
                    {msg.role === 'assistant' && msg.grounded !== undefined && (
                      <div style={{ marginBottom: 6 }}>
                        {msg.grounded ? (
                          <span className="badge badge-grounded">
                            <CheckCircle2 size={12} /> Basado en lo hablado
                          </span>
                        ) : (
                          <span className="badge badge-ungrounded">
                            <AlertCircle size={12} /> No mencionado en la charla
                          </span>
                        )}
                      </div>
                    )}

                    <div>{msg.text}</div>

                    {msg.role === 'assistant' &&
                      msg.grounded === false &&
                      msg.questionText && (
                        <div style={{ marginTop: 8 }}>
                          <button
                            className="btn btn-secondary"
                            style={{ padding: '6px 10px', fontSize: '0.78rem' }}
                            disabled={msg.sentToSpeaker}
                            onClick={() =>
                              sendQuestionToSpeaker(msg.id, msg.questionText!)
                            }
                          >
                            {msg.sentToSpeaker
                              ? 'Enviada al orador ✓'
                              : 'Enviar esta pregunta al orador'}
                          </button>
                        </div>
                      )}
                  </div>
                ))}
              </div>

              {voiceError && (
                <div style={{ fontSize: '0.82rem', color: '#fca5a5', flexShrink: 0 }}>
                  {voiceError}
                </div>
              )}

              <input
                className="input"
                style={{ padding: '7px 11px', fontSize: '0.82rem', flexShrink: 0 }}
                placeholder="Tu nombre para preguntas al orador (opcional · por defecto Anónimo)"
                value={authorName}
                onChange={(e) => {
                  setAuthorName(e.target.value);
                  localStorage.setItem('interprete_author_name', e.target.value);
                }}
              />

              {voiceRecording ? (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    padding: '9px 12px',
                    borderRadius: 12,
                    background: 'rgba(239, 68, 68, 0.12)',
                    border: '1px solid rgba(239, 68, 68, 0.35)',
                    flexShrink: 0,
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.86rem', fontWeight: 600 }}>
                    <span className="pulse-dot" />
                    <span>
                      Grabando pregunta para el orador · 0:{String(voiceSeconds).padStart(2, '0')} / 0:30
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      style={{ padding: '6px 10px', fontSize: '0.8rem' }}
                      onClick={cancelVoiceQuestion}
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary"
                      style={{ padding: '6px 12px', fontSize: '0.82rem' }}
                      onClick={stopAndSendVoiceQuestion}
                    >
                      <Square size={12} /> Enviar al orador
                    </button>
                  </div>
                </div>
              ) : sendingVoice ? (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 8,
                    padding: '10px 12px',
                    borderRadius: 12,
                    background: 'var(--surface-2)',
                    border: '1px solid var(--border)',
                    fontSize: '0.86rem',
                    color: 'var(--text-muted)',
                    flexShrink: 0,
                  }}
                >
                  <Loader2 size={15} /> Transcribiendo y enviando pregunta al orador...
                </div>
              ) : (
                <form onSubmit={handleAskQuestion} style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
                  <input
                    className="input"
                    placeholder={`Escribí tu pregunta en ${activeLangObj.name}...`}
                    value={questionInput}
                    onChange={(e) => setQuestionInput(e.target.value)}
                    disabled={asking || room.segments.length === 0}
                  />
                  <button
                    className="btn btn-secondary"
                    type="button"
                    onClick={startVoiceQuestion}
                    disabled={asking || sendingVoice}
                    title={`Enviar pregunta por voz al orador en ${activeLangObj.name} (máx. 30s)`}
                  >
                    <Mic size={16} />
                  </button>
                  <button
                    className="btn btn-primary"
                    type="submit"
                    disabled={asking || !questionInput.trim() || room.segments.length === 0}
                  >
                    {asking ? <Loader2 size={16} /> : <Send size={16} />}
                  </button>
                </form>
              )}
            </section>
          )}
        </>
      )}

      {/* Language Picker Panel with Flags */}
      {langModalOpen && (
        <div
          className="lang-modal-backdrop"
          onClick={() => setLangModalOpen(false)}
        >
          <div
            className="lang-modal-panel"
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <div>
                <h2 style={{ margin: 0, fontSize: '1.1rem' }}>Elegí tu idioma</h2>
                <p style={{ margin: '2px 0 0', fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                  Los subtítulos, el resumen y el Q&A se mostrarán en este idioma
                </p>
              </div>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setLangModalOpen(false)}
                aria-label="Cerrar selector de idiomas"
              >
                <X size={16} />
              </button>
            </div>

            <div className="lang-grid">
              {SUPPORTED_LANGUAGES.map((lang) => {
                const isSelected = language === lang.code;
                const isSource = lang.code === room.sourceLanguage;
                return (
                  <button
                    key={lang.code}
                    type="button"
                    className={`lang-option-card ${isSelected ? 'active' : ''}`}
                    onClick={() => handleLanguageChange(lang.code)}
                  >
                    <FlagIcon code={lang.code} size={28} />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: '0.93rem', display: 'flex', alignItems: 'center', gap: 6 }}>
                        {lang.name}
                        {isSource && (
                          <span style={{ fontSize: '0.7rem', color: '#a5b4fc', fontWeight: 600 }}>
                            (Orig.)
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                        {lang.countryLabel}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
