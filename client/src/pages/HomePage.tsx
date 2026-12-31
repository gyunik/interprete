import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Mic,
  QrCode,
  MessageSquareText,
  ArrowRight,
  Subtitles,
  FileText,
  Clock,
  X,
  Volume2,
  Calendar,
  History,
  RefreshCw,
} from 'lucide-react';
import { BrandLogo } from '../components/BrandLogo';
import { ThemeToggle } from '../components/ThemeToggle';
import { getLanguageOption, RoomHistoryItem, SUPPORTED_LANGUAGES } from '../types';

export function HomePage() {
  const navigate = useNavigate();
  const [title, setTitle] = useState('');
  const [speakerName, setSpeakerName] = useState('');
  const [eventName, setEventName] = useState('');
  const [sourceLanguage, setSourceLanguage] = useState('es');
  const [scheduledStart, setScheduledStart] = useState('');
  const [glossary, setGlossary] = useState('');
  const [requiresOrganizerCode, setRequiresOrganizerCode] = useState(false);
  const [organizerCode, setOrganizerCode] = useState(() => {
    return localStorage.getItem('interprete_organizer_code') || '';
  });
  const [timePickerOpen, setTimePickerOpen] = useState(false);
  const timePickerRef = useRef<HTMLDivElement | null>(null);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');

  const [joinCode, setJoinCode] = useState('');

  const [historyRooms, setHistoryRooms] = useState<RoomHistoryItem[]>([]);
  const [historyEvents, setHistoryEvents] = useState<string[]>([]);
  const [selectedEventFilter, setSelectedEventFilter] = useState<string>('all');
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historyLocked, setHistoryLocked] = useState(false);
  const [historyError, setHistoryError] = useState('');

  const fetchHistory = useCallback(
    async (codeOverride?: string) => {
      setLoadingHistory(true);
      setHistoryError('');
      try {
        const effectiveCode = (codeOverride ?? organizerCode).trim();
        const headers: Record<string, string> = {};
        if (effectiveCode) {
          headers['x-organizer-code'] = effectiveCode;
        }
        const res = await fetch('/api/rooms', { headers });
        if (res.status === 403) {
          setHistoryLocked(true);
          setHistoryRooms([]);
          setHistoryEvents([]);
          return;
        }
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'No se pudo cargar el historial');
        }
        setHistoryLocked(false);
        setHistoryRooms(Array.isArray(data.rooms) ? data.rooms : []);
        setHistoryEvents(Array.isArray(data.events) ? data.events : []);
      } catch (err) {
        setHistoryError(
          err instanceof Error ? err.message : 'Error cargando historial'
        );
      } finally {
        setLoadingHistory(false);
      }
    },
    [organizerCode]
  );

  useEffect(() => {
    const savedOrgCode = (localStorage.getItem('interprete_organizer_code') || '').trim();
    fetch('/api/health')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        const reqOrg = Boolean(data?.requiresOrganizerCode);
        if (data && typeof data.requiresOrganizerCode === 'boolean') {
          setRequiresOrganizerCode(reqOrg);
        }
        if (!reqOrg || savedOrgCode) {
          fetchHistory(savedOrgCode);
        } else {
          setHistoryLocked(true);
        }
      })
      .catch(() => {});
    // Run only on initial mount; subsequent loads are triggered explicitly
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!timePickerOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        timePickerRef.current &&
        !timePickerRef.current.contains(e.target as Node)
      ) {
        setTimePickerOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTimePickerOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [timePickerOpen]);

  const nowDate = new Date();
  const defaultHour = String(nowDate.getHours()).padStart(2, '0');
  const [selectedHour, selectedMinute] = scheduledStart
    ? scheduledStart.split(':')
    : [defaultHour, '00'];

  const hourOptions = Array.from({ length: 24 }, (_, i) =>
    String(i).padStart(2, '0')
  );
  const minuteOptions = [
    '00',
    '05',
    '10',
    '15',
    '20',
    '25',
    '30',
    '35',
    '40',
    '45',
    '50',
    '55',
  ];

  function applyQuickOffset(minutesToAdd: number) {
    const target = new Date(Date.now() + minutesToAdd * 60_000);
    const hh = String(target.getHours()).padStart(2, '0');
    const roundedMin = Math.round(target.getMinutes() / 5) * 5;
    if (roundedMin === 60) {
      const nextH = String((target.getHours() + 1) % 24).padStart(2, '0');
      setScheduledStart(`${nextH}:00`);
    } else {
      setScheduledStart(`${hh}:${String(roundedMin).padStart(2, '0')}`);
    }
    setTimePickerOpen(false);
  }

  async function handleCreateRoom(e: FormEvent) {
    e.preventDefault();
    setCreateError('');
    setCreating(true);
    try {
      const res = await fetch('/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: title.trim() || 'Charla en vivo',
          speakerName: speakerName.trim() || 'Orador',
          eventName: eventName.trim() || undefined,
          sourceLanguage,
          scheduledStart: scheduledStart.trim() || undefined,
          glossary: glossary.trim() || undefined,
          organizerCode: organizerCode.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'No se pudo crear la sala');
      }
      if (organizerCode.trim()) {
        localStorage.setItem('interprete_organizer_code', organizerCode.trim());
      }
      if (data.speakerToken) {
        localStorage.setItem(
          `interprete_speaker_token_${data.room.id}`,
          data.speakerToken
        );
      }
      navigate(`/speaker/${data.room.id}`);
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Error de conexión');
    } finally {
      setCreating(false);
    }
  }

  function handleJoinRoom(e: FormEvent) {
    e.preventDefault();
    const cleaned = joinCode.trim().toUpperCase();
    if (!cleaned) return;
    navigate(`/room/${cleaned}`);
  }

  return (
    <div className="home-page">
      {/* Header minimalista */}
      <header className="home-header">
        <div className="home-container home-header-inner">
          <a href="#top" className="home-brand-link" aria-label="Inicio de Interprete">
            <BrandLogo size="md" showTagline />
          </a>

          <div className="home-header-actions">
            <span className="home-status-pill" role="status">
              <span className="home-status-dot" aria-hidden="true" />
              <span>En vivo por QR</span>
            </span>
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main id="top" className="home-main">
        {/* Hero compacto + Tarjetas principales (above the fold) */}
        <section className="home-container home-hero-section">
          <div className="home-hero-copy">
            <h1 className="home-hero-title">
              Cada charla, entendida{' '}
              <span className="home-hero-break">en cualquier idioma</span>
            </h1>
            <p className="home-hero-subtitle">
              Proyectá un código QR al empezar tu evento. El público escanea desde el navegador —sin instalar apps—, sigue subtítulos y audio en tiempo real y obtiene resumen y Q&amp;A con IA.
            </p>
          </div>

          <div className="home-cards-grid">
            {/* Tarjeta 1: Soy Orador / Organizador (Protagonista) */}
            <article className="home-card home-card-elevated home-card-speaker">
              <div className="home-card-top">
                <div className="home-card-header">
                  <div className="home-icon-box home-icon-primary">
                    <Mic size={20} />
                  </div>
                  <div className="home-card-heading">
                    <h2>Soy Orador / Organizador</h2>
                    <p>Creá la sala, probá tu micrófono y proyectá el QR</p>
                  </div>
                </div>

                <form id="speaker-form" onSubmit={handleCreateRoom} className="home-speaker-form">
                  <div className="home-field home-col-8">
                    <label htmlFor="speaker-title">Título de la charla</label>
                    <input
                      id="speaker-title"
                      className="home-input"
                      placeholder="Ej: Tendencias de IA para equipos reales"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                    />
                  </div>

                  <div ref={timePickerRef} className="home-field home-col-4 home-time-field">
                    <label htmlFor="speaker-time-btn">Inicio (opcional)</label>
                    <button
                      id="speaker-time-btn"
                      type="button"
                      className={`home-input home-time-trigger ${scheduledStart ? 'has-value' : ''}`}
                      onClick={() => setTimePickerOpen((o) => !o)}
                    >
                      <span>{scheduledStart ? `${scheduledStart} hs` : '--:--'}</span>
                      <span className="home-time-icons">
                        {scheduledStart && (
                          <span
                            role="button"
                            aria-label="Limpiar hora"
                            className="home-time-clear"
                            onClick={(e) => {
                              e.stopPropagation();
                              setScheduledStart('');
                            }}
                          >
                            <X size={14} />
                          </span>
                        )}
                        <Clock size={16} />
                      </span>
                    </button>

                    {timePickerOpen && (
                      <div className="home-time-popover">
                        <div className="home-time-selects">
                          <div>
                            <span className="home-popover-label">Hora</span>
                            <select
                              className="home-select"
                              value={selectedHour}
                              onChange={(e) =>
                                setScheduledStart(`${e.target.value}:${selectedMinute}`)
                              }
                            >
                              {hourOptions.map((h) => (
                                <option key={h} value={h}>
                                  {h} hs
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <span className="home-popover-label">Minutos</span>
                            <select
                              className="home-select"
                              value={selectedMinute}
                              onChange={(e) =>
                                setScheduledStart(`${selectedHour}:${e.target.value}`)
                              }
                            >
                              {minuteOptions.map((m) => (
                                <option key={m} value={m}>
                                  :{m}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>

                        <div className="home-time-presets">
                          <button
                            type="button"
                            className="btn btn-secondary home-btn-xs"
                            onClick={() => applyQuickOffset(0)}
                          >
                            Ahora
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary home-btn-xs"
                            onClick={() => applyQuickOffset(15)}
                          >
                            +15 min
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary home-btn-xs"
                            onClick={() => applyQuickOffset(30)}
                          >
                            +30 min
                          </button>
                        </div>

                        <div className="home-time-actions">
                          <button
                            type="button"
                            className="btn btn-ghost home-btn-sm"
                            onClick={() => {
                              setScheduledStart('');
                              setTimePickerOpen(false);
                            }}
                          >
                            Limpiar
                          </button>
                          <button
                            type="button"
                            className="btn btn-primary home-btn-sm"
                            onClick={() => {
                              if (!scheduledStart) {
                                setScheduledStart(`${selectedHour}:${selectedMinute}`);
                              }
                              setTimePickerOpen(false);
                            }}
                          >
                            Listo
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="home-field home-col-6">
                    <label htmlFor="speaker-name">Tu nombre</label>
                    <input
                      id="speaker-name"
                      className="home-input"
                      placeholder="Ej: Laura Gómez"
                      value={speakerName}
                      onChange={(e) => setSpeakerName(e.target.value)}
                    />
                  </div>

                  <div className="home-field home-col-6">
                    <label htmlFor="speaker-lang">Idioma en el que hablás</label>
                    <select
                      id="speaker-lang"
                      className="home-select"
                      value={sourceLanguage}
                      onChange={(e) => setSourceLanguage(e.target.value)}
                    >
                      {SUPPORTED_LANGUAGES.map((lang) => (
                        <option key={lang.code} value={lang.code}>
                          {lang.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="home-field home-col-6">
                    <label htmlFor="speaker-event">Evento (opcional)</label>
                    <input
                      id="speaker-event"
                      className="home-input"
                      list="home-events-datalist"
                      placeholder="Ej: Nerdearla 2026"
                      value={eventName}
                      onChange={(e) => setEventName(e.target.value)}
                    />
                    {historyEvents.length > 0 && (
                      <datalist id="home-events-datalist">
                        {historyEvents.map((ev) => (
                          <option key={ev} value={ev} />
                        ))}
                      </datalist>
                    )}
                  </div>

                  <div className="home-field home-col-6">
                    <label htmlFor="speaker-glossary">Glosario / nombres clave (opcional)</label>
                    <input
                      id="speaker-glossary"
                      className="home-input"
                      placeholder="Ej: Kubernetes, Fintech, Laura Gómez"
                      value={glossary}
                      onChange={(e) => setGlossary(e.target.value)}
                    />
                  </div>

                  {requiresOrganizerCode && (
                    <div className="home-field home-col-12">
                      <label htmlFor="speaker-org-code">Código de organizador</label>
                      <input
                        id="speaker-org-code"
                        type="password"
                        className="home-input"
                        placeholder="Ingresá tu código"
                        value={organizerCode}
                        onChange={(e) => setOrganizerCode(e.target.value)}
                        autoComplete="off"
                      />
                    </div>
                  )}

                  {createError && (
                    <div className="home-col-12 home-form-error" role="alert">
                      {createError}
                    </div>
                  )}
                </form>
              </div>

              <button
                className="home-btn-primary"
                type="submit"
                form="speaker-form"
                disabled={creating}
              >
                <span>{creating ? 'Creando sala...' : 'Crear sala y generar QR'}</span>
                <ArrowRight size={17} />
              </button>
            </article>

            {/* Tarjeta 2: Soy Asistente */}
            <article className="home-card home-card-listener">
              <div className="home-card-top">
                <div className="home-card-header">
                  <div className="home-icon-box home-icon-emerald">
                    <QrCode size={20} />
                  </div>
                  <div className="home-card-heading">
                    <h2>Soy Asistente</h2>
                    <p>Escaneá el QR del salón o ingresá el código</p>
                  </div>
                </div>

                <form onSubmit={handleJoinRoom} className="home-listener-form">
                  <div className="home-field">
                    <label htmlFor="room-code-input">Código de sala (6 caracteres)</label>
                    <input
                      id="room-code-input"
                      className="home-input home-code-input"
                      placeholder="EJ: K7M4P2"
                      value={joinCode}
                      onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                      maxLength={8}
                      autoComplete="off"
                    />
                  </div>

                  <button
                    className={`home-btn-join ${joinCode.trim() ? 'ready' : ''}`}
                    type="submit"
                    disabled={!joinCode.trim()}
                  >
                    <span>Entrar a la charla</span>
                    <ArrowRight size={17} />
                  </button>
                </form>
              </div>

              <div className="home-info-box">
                <p>
                  Sin registros ni descargas. Elegís tu idioma y seguís la charla en vivo desde tu navegador.
                </p>
              </div>
            </article>
          </div>
        </section>

        {/* Sección inferior: Historial por evento + 3 capacidades + vista previa conceptual */}
        <section className="home-showcase-section">
          <div className="home-container home-showcase-inner">
            {(historyRooms.length > 0 || historyLocked || loadingHistory) && (
              <div className="home-history-block">
                <div className="home-history-header">
                  <div className="home-history-title-wrap">
                    <div className="home-icon-box home-icon-sm home-icon-primary">
                      <History size={18} />
                    </div>
                    <div>
                      <h2>Registro histórico de charlas</h2>
                      <p>Consultá charlas anteriores y filtralas por evento</p>
                    </div>
                  </div>

                  {!historyLocked && (
                    <button
                      type="button"
                      className="btn btn-secondary home-btn-sm"
                      onClick={() => fetchHistory()}
                      disabled={loadingHistory}
                    >
                      <RefreshCw size={14} className={loadingHistory ? 'spin' : ''} />
                      <span>{loadingHistory ? 'Actualizando...' : 'Actualizar'}</span>
                    </button>
                  )}
                </div>

                {historyLocked ? (
                  <form
                    className="home-history-unlock"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (organizerCode.trim()) {
                        localStorage.setItem('interprete_organizer_code', organizerCode.trim());
                      }
                      fetchHistory(organizerCode);
                    }}
                  >
                    <input
                      type="password"
                      className="home-input"
                      placeholder="Código de organizador para ver el historial"
                      value={organizerCode}
                      onChange={(e) => setOrganizerCode(e.target.value)}
                      autoComplete="off"
                    />
                    <button type="submit" className="btn btn-secondary home-btn-sm">
                      Ver historial
                    </button>
                  </form>
                ) : (
                  <>
                    {historyError && (
                      <div className="home-form-error" role="alert">
                        {historyError}
                      </div>
                    )}

                    <div className="home-event-pills" role="tablist" aria-label="Filtrar por evento">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={selectedEventFilter === 'all'}
                        className={`home-event-pill ${selectedEventFilter === 'all' ? 'active' : ''}`}
                        onClick={() => setSelectedEventFilter('all')}
                      >
                        Todos ({historyRooms.length})
                      </button>
                      {historyEvents.map((ev) => {
                        const count = historyRooms.filter(
                          (r) => (r.eventName || '').toLowerCase() === ev.toLowerCase()
                        ).length;
                        return (
                          <button
                            key={ev}
                            type="button"
                            role="tab"
                            aria-selected={selectedEventFilter === ev}
                            className={`home-event-pill ${selectedEventFilter === ev ? 'active' : ''}`}
                            onClick={() => setSelectedEventFilter(ev)}
                          >
                            <Calendar size={13} />
                            <span>{ev} ({count})</span>
                          </button>
                        );
                      })}
                      {historyRooms.some((r) => !r.eventName) && (
                        <button
                          type="button"
                          role="tab"
                          aria-selected={selectedEventFilter === '__none__'}
                          className={`home-event-pill ${selectedEventFilter === '__none__' ? 'active' : ''}`}
                          onClick={() => setSelectedEventFilter('__none__')}
                        >
                          Sin evento ({historyRooms.filter((r) => !r.eventName).length})
                        </button>
                      )}
                    </div>

                    <div className="home-history-grid">
                      {historyRooms
                        .filter((r) => {
                          if (selectedEventFilter === 'all') return true;
                          if (selectedEventFilter === '__none__') return !r.eventName;
                          return (r.eventName || '').toLowerCase() === selectedEventFilter.toLowerCase();
                        })
                        .map((item) => {
                          const hasSpeakerToken = Boolean(
                            localStorage.getItem(`interprete_speaker_token_${item.id}`)
                          );
                          const dateText = new Date(
                            item.startedAt || item.createdAt
                          ).toLocaleDateString('es-AR', {
                            day: '2-digit',
                            month: 'short',
                            year: 'numeric',
                          });
                          const statusLabel =
                            item.status === 'live'
                              ? 'En vivo'
                              : item.status === 'ended'
                                ? 'Finalizada'
                                : 'En espera';

                          return (
                            <article key={item.id} className="home-history-card">
                              <div className="home-history-card-top">
                                <span className={`home-history-status status-${item.status}`}>
                                  {statusLabel}
                                </span>
                                <span className="home-code-badge">{item.id}</span>
                              </div>

                              <div className="home-history-card-body">
                                <h3>{item.title}</h3>
                                <p className="home-history-meta">
                                  {item.speakerName} · {getLanguageOption(item.sourceLanguage).name} · {dateText}
                                </p>
                                <div className="home-history-tags">
                                  {item.eventName && (
                                    <span className="home-history-event-badge">
                                      <Calendar size={12} /> {item.eventName}
                                    </span>
                                  )}
                                  <span className="home-history-stat">
                                    {item.segmentCount} seg.
                                  </span>
                                  {item.hasAudio && (
                                    <span className="home-history-stat">
                                      <Volume2 size={12} /> Audio
                                    </span>
                                  )}
                                </div>
                              </div>

                              <div className="home-history-actions">
                                <Link
                                  to={`/room/${item.id}`}
                                  className="btn btn-secondary home-btn-sm"
                                >
                                  Abrir charla
                                </Link>
                                {hasSpeakerToken && (
                                  <Link
                                    to={`/speaker/${item.id}`}
                                    className="btn btn-ghost home-btn-sm"
                                  >
                                    Panel orador
                                  </Link>
                                )}
                              </div>
                            </article>
                          );
                        })}
                    </div>
                  </>
                )}
              </div>
            )}

            <div className="home-features-grid">
              <article className="home-feature-card">
                <div className="home-icon-box home-icon-sm home-icon-primary">
                  <Subtitles size={18} />
                </div>
                <h3>1. Subtítulos y audio en tu idioma</h3>
                <p>
                  Modo lectura de auditorio con tamaño de texto ajustable, audio en tiempo real y pantalla siempre activa en el celular.
                </p>
              </article>

              <article className="home-feature-card">
                <div className="home-icon-box home-icon-sm home-icon-emerald">
                  <FileText size={18} />
                </div>
                <h3>2. Resumen y exportación al instante</h3>
                <p>
                  Cada asistente recibe los puntos clave traducidos a su idioma al finalizar, listos para copiar o descargar sin esperas.
                </p>
              </article>

              <article className="home-feature-card">
                <div className="home-icon-box home-icon-sm home-icon-primary">
                  <MessageSquareText size={18} />
                </div>
                <h3>3. Q&amp;A fiel a lo hablado</h3>
                <p>
                  Chat con IA que responde únicamente con lo dicho en el escenario, o envía al orador las preguntas que quedaron abiertas.
                </p>
              </article>
            </div>

            <div className="home-preview-block">
              <div className="home-preview-header">
                <h2>Sincronizado entre el escenario y cada teléfono</h2>
                <p>
                  Proyectá la vista escenario en la pantalla principal del salón mientras cada asistente elige su idioma en su dispositivo.
                </p>
              </div>

              <div className="home-preview-grid">
                {/* Mockup 1: Pantalla del salón (Vista Escenario) */}
                <div className="home-mockup-card home-mockup-stage">
                  <div className="home-mockup-topbar">
                    <div className="home-mockup-title-group">
                      <span className="home-status-dot" aria-hidden="true" />
                      <span>Vista Escenario — Tendencias de IA para equipos reales</span>
                    </div>
                    <span className="home-code-badge">K7M4P2</span>
                  </div>

                  <div className="home-stage-body">
                    <div className="home-stage-quote-col">
                      <p className="home-stage-quote">
                        &ldquo;La clave no es sumar modelos más grandes, sino integrarlos en flujos cotidianos donde el equipo ahorre tiempo real.&rdquo;
                      </p>
                      <p className="home-stage-meta">
                        Laura Gómez · Español (Original) · 142 asistentes conectados
                      </p>
                    </div>

                    <div className="home-stage-qr-box">
                      <svg
                        width="84"
                        height="84"
                        viewBox="0 0 24 24"
                        fill="none"
                        aria-label="Código QR de ejemplo de la sala K7M4P2"
                      >
                        <rect x="2" y="2" width="7" height="7" rx="1" stroke="currentColor" strokeWidth="1.8" />
                        <rect x="4.5" y="4.5" width="2" height="2" fill="currentColor" />
                        <rect x="15" y="2" width="7" height="7" rx="1" stroke="currentColor" strokeWidth="1.8" />
                        <rect x="17.5" y="4.5" width="2" height="2" fill="currentColor" />
                        <rect x="2" y="15" width="7" height="7" rx="1" stroke="currentColor" strokeWidth="1.8" />
                        <rect x="4.5" y="17.5" width="2" height="2" fill="currentColor" />
                        <path
                          d="M12 3V7M12 11V13M11 17H14M16 12H21M15 16V21M19 15V19M21 21H18"
                          stroke="currentColor"
                          strokeWidth="1.8"
                          strokeLinecap="round"
                        />
                      </svg>
                      <span>Escaneá para seguir</span>
                    </div>
                  </div>
                </div>

                {/* Mockup 2: Celular del asistente */}
                <div className="home-mockup-card home-mockup-phone">
                  <div className="home-mockup-topbar">
                    <span>Celular del asistente</span>
                    <span className="home-lang-pill">English</span>
                  </div>

                  <div className="home-phone-body">
                    <p className="home-phone-quote">
                      &ldquo;The key isn&apos;t adding larger models, it&apos;s integrating them into everyday workflows where the team saves real time.&rdquo;
                    </p>
                    <div className="home-phone-audio">
                      <Volume2 size={16} />
                      <span>Audio en tiempo real activo</span>
                    </div>
                  </div>

                  <div className="home-phone-tabs">
                    <span className="active">Subtítulos</span>
                    <span>Resumen</span>
                    <span>Q&amp;A IA</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Footer minimalista */}
      <footer className="home-footer">
        <div className="home-container home-footer-inner">
          <span>Interprete — Subtítulos en vivo, audio y Q&amp;A por QR</span>
          <span>Sin registros ni descargas en el navegador</span>
        </div>
      </footer>
    </div>
  );
}
