import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { Eye, EyeOff, Maximize2, Minimize2, Monitor, Video, VideoOff } from 'lucide-react';
import { getSocket } from '../socket';
import { getRtcConfig } from '../webrtc';
import {
  getLanguageOption,
  Room,
  SUPPORTED_LANGUAGES,
  TranscriptSegment,
} from '../types';

type StageTheme = 'dark' | 'light' | 'chroma' | 'transparent';

const STAGE_SIZES = [
  'clamp(1.35rem, 2.6vw, 2.2rem)',
  'clamp(1.75rem, 3.6vw, 3.1rem)',
  'clamp(2.2rem, 4.6vw, 4.1rem)',
  'clamp(2.7rem, 5.6vw, 5rem)',
];

function parseTheme(raw: string | null): StageTheme {
  if (raw === 'light' || raw === 'chroma' || raw === 'transparent') {
    return raw;
  }
  return 'dark';
}

export function StagePage() {
  const { roomId = '' } = useParams();
  const normalizedId = roomId.toUpperCase();
  const [searchParams] = useSearchParams();

  const [room, setRoom] = useState<Room | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [language, setLanguage] = useState(
    () => searchParams.get('lang') || 'es'
  );
  const [theme, setTheme] = useState<StageTheme>(() =>
    parseTheme(searchParams.get('theme'))
  );
  const [sizeIdx, setSizeIdx] = useState(() => {
    const raw = Number(searchParams.get('size'));
    return Number.isFinite(raw) && raw >= 0 && raw < STAGE_SIZES.length
      ? raw
      : 1;
  });
  const [showOriginal, setShowOriginal] = useState(
    () => searchParams.get('dual') === '1'
  );
  const [controlsHidden, setControlsHidden] = useState(
    () => searchParams.get('controls') === '0'
  );
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [interimText, setInterimText] = useState('');

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraLimitReached, setCameraLimitReached] = useState(false);
  const [videoVisible, setVideoVisible] = useState(true);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const peerRef = useRef<RTCPeerConnection | null>(null);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  useEffect(() => {
    if (theme === 'transparent') {
      document.body.classList.add('stage-transparent');
    } else {
      document.body.classList.remove('stage-transparent');
    }
    return () => {
      document.body.classList.remove('stage-transparent');
    };
  }, [theme]);

  useEffect(() => {
    let active = true;
    async function loadRoom() {
      try {
        const res = await fetch(`/api/rooms/${normalizedId}`);
        if (!res.ok) throw new Error('Sala no encontrada');
        const data = await res.json();
        if (!active) return;
        const loadedRoom: Room = data.room;
        setRoom(loadedRoom);

        const initialLang =
          searchParams.get('lang') || loadedRoom.sourceLanguage;
        setLanguage(initialLang);

        if (
          initialLang !== loadedRoom.sourceLanguage &&
          loadedRoom.segments.some((s) => !s.translations[initialLang])
        ) {
          fetch(`/api/rooms/${normalizedId}/translate-history`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ language: initialLang }),
          })
            .then((r) => (r.ok ? r.json() : null))
            .then((trData) => {
              if (!active || !trData?.translations) return;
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
                                [initialLang]: map[s.id],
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
        if (active) {
          setError(err instanceof Error ? err.message : 'Error cargando sala');
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    loadRoom();
    return () => {
      active = false;
    };
  }, [normalizedId, searchParams]);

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
        await peerRef.current.addIceCandidate(
          new RTCIceCandidate(payload.candidate)
        );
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
      socket.off('camera-status', onCameraStatus);
      socket.off('webrtc-offer', onWebRtcOffer);
      socket.off('webrtc-ice-candidate', onWebRtcIce);
      cleanupPeer();
    };
  }, [normalizedId, Boolean(room), language]);

  useEffect(() => {
    if (cameraActive && videoVisible && remoteVideoRef.current && remoteStream) {
      remoteVideoRef.current.srcObject = remoteStream;
    }
  }, [cameraActive, videoVisible, remoteStream]);

  async function handleLanguageChange(nextLang: string) {
    setLanguage(nextLang);
    if (!room || nextLang === room.sourceLanguage) return;

    const hasMissing = room.segments.some((s) => !s.translations[nextLang]);
    if (!hasMissing) return;

    try {
      const res = await fetch(`/api/rooms/${normalizedId}/translate-history`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ language: nextLang }),
      });
      if (!res.ok) return;
      const trData = await res.json();
      const map: Record<string, string> = trData.translations || {};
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
                        [nextLang]: map[s.id],
                      },
                    }
                  : s
              ),
            }
          : prev
      );
    } catch {
      // ignore
    }
  }

  function toggleFullscreen() {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      containerRef.current.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }

  const recentSegments = useMemo(() => {
    if (!room) return [];
    return room.segments.slice(-3);
  }, [room]);

  if (loading) {
    return (
      <div
        style={{
          minHeight: '100vh',
          display: 'grid',
          placeItems: 'center',
          background: '#000',
          color: '#e2e8f0',
          fontSize: '1.25rem',
        }}
      >
        Conectando pantalla gigante...
      </div>
    );
  }

  if (error || !room) {
    return (
      <div
        style={{
          minHeight: '100vh',
          display: 'grid',
          placeItems: 'center',
          background: '#000',
          color: '#fca5a5',
          fontSize: '1.25rem',
        }}
      >
        {error || 'Sala no encontrada'}
      </div>
    );
  }

  const isTranslated = language !== room.sourceLanguage;
  const activeFontSize = STAGE_SIZES[sizeIdx] ?? STAGE_SIZES[1];
  const showingVideo =
    cameraActive &&
    videoVisible &&
    !cameraLimitReached &&
    Boolean(remoteStream) &&
    theme !== 'chroma' &&
    theme !== 'transparent';

  const bgStyle: Record<StageTheme, string> = {
    dark: '#000000',
    light: '#ffffff',
    chroma: '#00b140',
    transparent: 'transparent',
  };

  const textColor = showingVideo
    ? '#ffffff'
    : theme === 'light'
    ? '#0f172a'
    : '#ffffff';
  const mutedColor = showingVideo
    ? 'rgba(255, 255, 255, 0.72)'
    : theme === 'light'
    ? 'rgba(15, 23, 42, 0.55)'
    : 'rgba(255, 255, 255, 0.65)';
  const textShadow =
    showingVideo || theme === 'chroma' || theme === 'transparent'
      ? '0 2px 10px rgba(0, 0, 0, 0.92), 0 0 3px rgba(0, 0, 0, 0.92)'
      : 'none';

  return (
    <div
      ref={containerRef}
      style={{
        minHeight: '100vh',
        width: '100%',
        background: bgStyle[theme],
        color: textColor,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        padding: 'clamp(16px, 3vw, 40px)',
        boxSizing: 'border-box',
        position: 'relative',
        overflow: 'hidden',
      }}
    >
      {showingVideo && (
        <>
          <video
            ref={remoteVideoRef}
            autoPlay
            playsInline
            muted
            style={{
              position: 'absolute',
              inset: 0,
              width: '100%',
              height: '100%',
              objectFit: 'cover',
              zIndex: 0,
            }}
          />
          <div
            style={{
              position: 'absolute',
              inset: 0,
              background:
                'linear-gradient(to top, rgba(0,0,0,0.85) 0%, rgba(0,0,0,0.35) 45%, rgba(0,0,0,0.15) 100%)',
              zIndex: 1,
              pointerEvents: 'none',
            }}
          />
        </>
      )}

      {/* Top Minimalist Controls */}
      {!controlsHidden ? (
        <div
          style={{
            position: 'relative',
            zIndex: 2,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
            padding: '10px 14px',
            borderRadius: 12,
            background:
              theme === 'light'
                ? 'rgba(15, 23, 42, 0.06)'
                : 'rgba(15, 23, 42, 0.72)',
            border:
              theme === 'light'
                ? '1px solid rgba(15, 23, 42, 0.14)'
                : '1px solid rgba(255, 255, 255, 0.16)',
            backdropFilter: 'blur(8px)',
            color: theme === 'light' ? '#0f172a' : '#f8fafc',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Monitor size={18} />
            <div>
              <div style={{ fontWeight: 700, fontSize: '0.95rem' }}>
                {room.title}
              </div>
              <div style={{ fontSize: '0.78rem', opacity: 0.75 }}>
                {room.speakerName} · Sala {room.id} ·{' '}
                {room.status === 'live'
                  ? 'EN VIVO'
                  : room.status === 'waiting'
                  ? 'EN ESPERA'
                  : 'FINALIZADA'}
              </div>
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              flexWrap: 'wrap',
            }}
          >
            <select
              value={language}
              onChange={(e) => handleLanguageChange(e.target.value)}
              style={{
                padding: '6px 10px',
                borderRadius: 8,
                background: theme === 'light' ? '#fff' : '#0f172a',
                color: theme === 'light' ? '#0f172a' : '#f8fafc',
                border: '1px solid rgba(148, 163, 184, 0.35)',
                fontSize: '0.85rem',
              }}
              aria-label="Idioma en pantalla"
            >
              {SUPPORTED_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.name}
                  {l.code === room.sourceLanguage ? ' (Original)' : ''}
                </option>
              ))}
            </select>

            <select
              value={theme}
              onChange={(e) => setTheme(e.target.value as StageTheme)}
              style={{
                padding: '6px 10px',
                borderRadius: 8,
                background: theme === 'light' ? '#fff' : '#0f172a',
                color: theme === 'light' ? '#0f172a' : '#f8fafc',
                border: '1px solid rgba(148, 163, 184, 0.35)',
                fontSize: '0.85rem',
              }}
              aria-label="Fondo de pantalla"
            >
              <option value="dark">Fondo Negro</option>
              <option value="light">Fondo Blanco</option>
              <option value="chroma">Chroma Verde (OBS)</option>
              <option value="transparent">Transparente (OBS)</option>
            </select>

            {cameraActive && !cameraLimitReached && (
              <button
                type="button"
                className={`btn btn-ghost ${videoVisible ? 'active' : ''}`}
                onClick={() => setVideoVisible((v) => !v)}
                title="Mostrar u ocultar cámara del orador"
                style={{ fontSize: '0.82rem' }}
              >
                {videoVisible ? <Video size={15} /> : <VideoOff size={15} />}
                {videoVisible ? 'Video' : 'Sin video'}
              </button>
            )}

            {isTranslated && (
              <button
                type="button"
                className={`btn btn-ghost ${showOriginal ? 'active' : ''}`}
                onClick={() => setShowOriginal((v) => !v)}
                style={{ fontSize: '0.82rem' }}
              >
                Bilingüe
              </button>
            )}

            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => setSizeIdx((i) => Math.max(0, i - 1))}
              disabled={sizeIdx === 0}
              title="Achicar subtítulos"
            >
              A-
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() =>
                setSizeIdx((i) => Math.min(STAGE_SIZES.length - 1, i + 1))
              }
              disabled={sizeIdx === STAGE_SIZES.length - 1}
              title="Agrandar subtítulos"
            >
              A+
            </button>

            <button
              type="button"
              className="btn btn-ghost"
              onClick={toggleFullscreen}
              title="Pantalla completa"
            >
              {isFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            </button>

            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => setControlsHidden(true)}
              title="Ocultar barra de controles"
            >
              <EyeOff size={15} /> Ocultar
            </button>
          </div>
        </div>
      ) : (
        <div style={{ position: 'relative', zIndex: 2, display: 'flex', justifyContent: 'flex-end' }}>
          <button
            type="button"
            onClick={() => setControlsHidden(false)}
            title="Mostrar controles"
            style={{
              opacity: 0.25,
              background: 'rgba(15, 23, 42, 0.65)',
              color: '#fff',
              border: '1px solid rgba(255,255,255,0.2)',
              borderRadius: 999,
              padding: '6px 10px',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: '0.75rem',
            }}
          >
            <Eye size={13} /> Controles
          </button>
        </div>
      )}

      {/* Main Giant Subtitles Area */}
      <main
        style={{
          position: 'relative',
          zIndex: 2,
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'flex-end',
          gap: 'clamp(14px, 2vw, 24px)',
          maxWidth: 1400,
          width: '100%',
          margin: '0 auto',
          padding:
            theme === 'transparent'
              ? '18px 24px'
              : 'clamp(12px, 2vw, 28px) 0',
          borderRadius: theme === 'transparent' ? 16 : 0,
          background:
            theme === 'transparent' ? 'rgba(0, 0, 0, 0.68)' : 'transparent',
        }}
      >
        {room.status === 'waiting' && (
          <div
            style={{
              fontSize: activeFontSize,
              fontWeight: 600,
              color: mutedColor,
              textShadow,
              textAlign: 'center',
              margin: 'auto 0',
            }}
          >
            Esperando el inicio de {room.speakerName} (
            {getLanguageOption(language).name})...
          </div>
        )}

        {room.status !== 'waiting' &&
          recentSegments.length === 0 &&
          !interimText && (
            <div
              style={{
                fontSize: activeFontSize,
                fontWeight: 600,
                color: mutedColor,
                textShadow,
                textAlign: 'center',
                margin: 'auto 0',
              }}
            >
              En vivo · Esperando las primeras palabras...
            </div>
          )}

        {recentSegments.map((seg, idx) => {
          const isLatest = idx === recentSegments.length - 1 && !interimText;
          const displayText = seg.translations[language] || seg.text;
          const waitingTranslation =
            isTranslated && !seg.translations[language];

          return (
            <div
              key={seg.id}
              style={{
                opacity: isLatest ? 1 : 0.52,
                transition: 'opacity 0.25s ease',
              }}
            >
              {showOriginal && isTranslated && (
                <div
                  style={{
                    fontSize: `calc(${activeFontSize} * 0.48)`,
                    color: mutedColor,
                    marginBottom: 4,
                    textShadow,
                  }}
                >
                  {seg.text}
                </div>
              )}
              <div
                style={{
                  fontSize: activeFontSize,
                  fontWeight: isLatest ? 700 : 500,
                  lineHeight: 1.28,
                  color: textColor,
                  textShadow,
                }}
              >
                {displayText}
                {waitingTranslation && (
                  <span
                    style={{
                      fontSize: '0.45em',
                      color: mutedColor,
                      marginLeft: 12,
                      fontWeight: 400,
                    }}
                  >
                    (traduciendo...)
                  </span>
                )}
              </div>
            </div>
          );
        })}

        {interimText && (
          <div
            style={{
              fontSize: activeFontSize,
              fontWeight: 600,
              lineHeight: 1.28,
              color: mutedColor,
              fontStyle: 'italic',
              textShadow,
            }}
          >
            {interimText}...
          </div>
        )}
      </main>
    </div>
  );
}
