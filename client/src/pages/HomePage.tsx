import { FormEvent, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Mic,
  QrCode,
  Sparkles,
  MessageSquareText,
  ArrowRight,
  Subtitles,
  FileText,
  Clock,
  X,
} from 'lucide-react';
import { BrandLogo } from '../components/BrandLogo';
import { ThemeToggle } from '../components/ThemeToggle';
import { SUPPORTED_LANGUAGES } from '../types';

export function HomePage() {
  const navigate = useNavigate();
  const [title, setTitle] = useState('');
  const [speakerName, setSpeakerName] = useState('');
  const [sourceLanguage, setSourceLanguage] = useState('es');
  const [scheduledStart, setScheduledStart] = useState('');
  const [timePickerOpen, setTimePickerOpen] = useState(false);
  const timePickerRef = useRef<HTMLDivElement | null>(null);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');

  const [joinCode, setJoinCode] = useState('');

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
          sourceLanguage,
          scheduledStart: scheduledStart.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'No se pudo crear la sala');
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
    <div className="home-viewport">
      <nav style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <BrandLogo size="lg" showTagline />
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span className="badge badge-ended" style={{ fontSize: 'clamp(0.75rem, min(1vw, 1.8vh), 0.9rem)' }}>
            <Sparkles size={13} color="#6366f1" /> En vivo por QR
          </span>
          <ThemeToggle />
        </div>
      </nav>

      <header style={{ textAlign: 'center' }}>
        <h1
          style={{
            fontSize: 'clamp(1.5rem, min(3.2vw, 4.8vh), 2.6rem)',
            margin: '0 0 clamp(5px, 1vh, 12px)',
            letterSpacing: '-0.035em',
            lineHeight: 1.12,
          }}
        >
          Cada charla, entendida en{' '}
          <span
            style={{
              background: 'linear-gradient(90deg, #818cf8, #34d399)',
              WebkitBackgroundClip: 'text',
              WebkitTextFillColor: 'transparent',
            }}
          >
            cualquier idioma
          </span>
        </h1>
        <p style={{ color: 'var(--text-muted)', maxWidth: 820, margin: '0 auto', lineHeight: 1.48, fontSize: 'clamp(0.86rem, min(1.35vw, 2.35vh), 1.15rem)' }}>
          Proyectá un código QR al empezar tu evento. El público escanea desde el navegador —sin instalar apps—, lee subtítulos en vivo en su idioma y al finalizar obtiene resumen y Q&A con IA.
        </p>
      </header>

      <div className="grid-2" style={{ gap: 'clamp(12px, 2vw, 22px)' }}>
        {/* Speaker Card */}
        <section className="card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 'clamp(10px, 2vh, 18px)' }}>
            <div
              style={{
                width: 'clamp(36px, 5.2vh, 48px)',
                height: 'clamp(36px, 5.2vh, 48px)',
                borderRadius: 12,
                background: 'rgba(99, 102, 241, 0.18)',
                border: '1px solid rgba(99, 102, 241, 0.35)',
                display: 'grid',
                placeItems: 'center',
                color: '#a5b4fc',
                flexShrink: 0,
              }}
            >
              <Mic size={20} />
            </div>
            <div>
              <h2 style={{ margin: 0, fontSize: 'clamp(1.05rem, min(1.5vw, 2.7vh), 1.35rem)' }}>Soy Orador / Organizador</h2>
              <p style={{ margin: 0, fontSize: 'clamp(0.78rem, min(1.15vw, 2.05vh), 0.98rem)', color: 'var(--text-muted)' }}>
                Creá la sala, probá tu micrófono y proyectá el QR
              </p>
            </div>
          </div>

          <form onSubmit={handleCreateRoom} style={{ display: 'flex', flexDirection: 'column', gap: 'clamp(8px, 1.6vh, 15px)' }}>
            <div className="grid-2" style={{ gridTemplateColumns: '2fr 1fr', gap: 12 }}>
              <div>
                <label style={{ display: 'block', fontSize: 'clamp(0.76rem, min(1.1vw, 1.95vh), 0.94rem)', color: 'var(--text-muted)', marginBottom: 4 }}>
                  Título de la charla
                </label>
                <input
                  className="input"
                  placeholder="Ej: Tendencias de IA para equipos reales"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </div>

              <div ref={timePickerRef} style={{ position: 'relative' }}>
                <label style={{ display: 'block', fontSize: 'clamp(0.76rem, min(1.1vw, 1.95vh), 0.94rem)', color: 'var(--text-muted)', marginBottom: 4 }}>
                  Inicio (opcional)
                </label>
                <button
                  type="button"
                  className="input"
                  onClick={() => setTimePickerOpen((o) => !o)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    cursor: 'pointer',
                    textAlign: 'left',
                    color: scheduledStart ? 'var(--text)' : 'var(--text-muted)',
                  }}
                >
                  <span>{scheduledStart ? `${scheduledStart} hs` : '--:--'}</span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    {scheduledStart && (
                      <span
                        role="button"
                        aria-label="Limpiar hora"
                        onClick={(e) => {
                          e.stopPropagation();
                          setScheduledStart('');
                        }}
                        style={{
                          display: 'inline-flex',
                          padding: 2,
                          borderRadius: 6,
                          color: 'var(--text-muted)',
                        }}
                      >
                        <X size={14} />
                      </span>
                    )}
                    <Clock size={16} color="var(--text-muted)" />
                  </span>
                </button>

                {timePickerOpen && (
                  <div
                    style={{
                      position: 'absolute',
                      top: 'calc(100% + 6px)',
                      right: 0,
                      zIndex: 50,
                      width: 240,
                      background: 'var(--surface)',
                      border: '1px solid var(--border-strong)',
                      borderRadius: 12,
                      padding: 12,
                      boxShadow: '0 14px 34px rgba(0, 0, 0, 0.45)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 10,
                    }}
                  >
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                      <div>
                        <span style={{ display: 'block', fontSize: '0.72rem', color: 'var(--text-muted)', marginBottom: 4 }}>
                          Hora
                        </span>
                        <select
                          className="select"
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
                        <span style={{ display: 'block', fontSize: '0.72rem', color: 'var(--text-muted)', marginBottom: 4 }}>
                          Minutos
                        </span>
                        <select
                          className="select"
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

                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ padding: '4px 8px', fontSize: '0.74rem' }}
                        onClick={() => applyQuickOffset(0)}
                      >
                        Ahora
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ padding: '4px 8px', fontSize: '0.74rem' }}
                        onClick={() => applyQuickOffset(15)}
                      >
                        +15 min
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ padding: '4px 8px', fontSize: '0.74rem' }}
                        onClick={() => applyQuickOffset(30)}
                      >
                        +30 min
                      </button>
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        style={{ padding: '5px 8px', fontSize: '0.76rem' }}
                        onClick={() => {
                          setScheduledStart('');
                          setTimePickerOpen(false);
                        }}
                      >
                        Limpiar
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary"
                        style={{ padding: '5px 12px', fontSize: '0.78rem' }}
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
            </div>

            <div className="grid-2" style={{ gap: 12 }}>
              <div>
                <label style={{ display: 'block', fontSize: 'clamp(0.76rem, min(1.1vw, 1.95vh), 0.94rem)', color: 'var(--text-muted)', marginBottom: 4 }}>
                  Tu nombre
                </label>
                <input
                  className="input"
                  placeholder="Ej: Laura Gómez"
                  value={speakerName}
                  onChange={(e) => setSpeakerName(e.target.value)}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: 'clamp(0.76rem, min(1.1vw, 1.95vh), 0.94rem)', color: 'var(--text-muted)', marginBottom: 4 }}>
                  Idioma en el que hablás
                </label>
                <select
                  className="select"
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
            </div>

            {createError && (
              <div style={{ color: '#fca5a5', fontSize: '0.86rem' }}>{createError}</div>
            )}

            <button className="btn btn-primary" type="submit" disabled={creating} style={{ marginTop: 2, padding: 'clamp(9px, 1.7vh, 15px) 18px', fontSize: 'clamp(0.9rem, min(1.25vw, 2.25vh), 1.12rem)' }}>
              {creating ? 'Creando sala...' : 'Crear sala y generar QR'}
              <ArrowRight size={17} />
            </button>
          </form>
        </section>

        {/* Listener Card */}
        <section className="card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 'clamp(10px, 2vh, 18px)' }}>
              <div
                style={{
                  width: 'clamp(36px, 5.2vh, 48px)',
                  height: 'clamp(36px, 5.2vh, 48px)',
                  borderRadius: 12,
                  background: 'rgba(16, 185, 129, 0.15)',
                  border: '1px solid rgba(16, 185, 129, 0.35)',
                  display: 'grid',
                  placeItems: 'center',
                  color: '#6ee7b7',
                  flexShrink: 0,
                }}
              >
                <QrCode size={20} />
              </div>
              <div>
                <h2 style={{ margin: 0, fontSize: 'clamp(1.05rem, min(1.5vw, 2.7vh), 1.35rem)' }}>Soy Asistente</h2>
                <p style={{ margin: 0, fontSize: 'clamp(0.78rem, min(1.15vw, 2.05vh), 0.98rem)', color: 'var(--text-muted)' }}>
                  Escaneá el QR del salón o ingresá el código
                </p>
              </div>
            </div>

            <form onSubmit={handleJoinRoom} style={{ display: 'flex', flexDirection: 'column', gap: 'clamp(8px, 1.6vh, 15px)' }}>
              <div>
                <label style={{ display: 'block', fontSize: 'clamp(0.76rem, min(1.1vw, 1.95vh), 0.94rem)', color: 'var(--text-muted)', marginBottom: 4 }}>
                  Código de sala (6 caracteres)
                </label>
                <input
                  className="input"
                  placeholder="EJ: K7M4P2"
                  value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                  maxLength={8}
                  style={{
                    textTransform: 'uppercase',
                    letterSpacing: '0.16em',
                    fontWeight: 700,
                    fontSize: 'clamp(0.96rem, min(1.4vw, 2.4vh), 1.22rem)',
                    textAlign: 'center',
                  }}
                />
              </div>

              <button className="btn btn-secondary" type="submit" disabled={!joinCode.trim()} style={{ padding: 'clamp(9px, 1.7vh, 15px) 18px', fontSize: 'clamp(0.9rem, min(1.25vw, 2.25vh), 1.12rem)' }}>
                Entrar a la charla
                <ArrowRight size={17} />
              </button>
            </form>
          </div>

          <div
            style={{
              marginTop: 'clamp(10px, 2vh, 18px)',
              padding: 'clamp(10px, 1.7vh, 15px) 14px',
              borderRadius: 11,
              background: 'var(--bg)',
              border: '1px solid var(--border)',
              fontSize: 'clamp(0.78rem, min(1.15vw, 2.05vh), 0.98rem)',
              color: 'var(--text-muted)',
              lineHeight: 1.44,
            }}
          >
            Sin registros ni descargas. Solo elegís tu idioma y seguís la charla en directo desde tu navegador.
          </div>
        </section>
      </div>

      {/* How it works strip */}
      <section className="grid-3" style={{ gap: 'clamp(10px, 1.5vw, 18px)' }}>
        <div className="card-subtle">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, marginBottom: 5, fontSize: 'clamp(0.86rem, min(1.25vw, 2.2vh), 1.1rem)' }}>
            <Subtitles size={17} color="#818cf8" /> 1. Subtítulos en directo
          </div>
          <div style={{ fontSize: 'clamp(0.78rem, min(1.12vw, 1.98vh), 0.96rem)', color: 'var(--text-muted)', lineHeight: 1.44 }}>
            Modo lectura de auditorio con texto ajustable y pantalla siempre activa en el celular.
          </div>
        </div>

        <div className="card-subtle">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, marginBottom: 5, fontSize: 'clamp(0.86rem, min(1.25vw, 2.2vh), 1.1rem)' }}>
            <FileText size={17} color="#34d399" /> 2. Resumen al finalizar
          </div>
          <div style={{ fontSize: 'clamp(0.78rem, min(1.12vw, 1.98vh), 0.96rem)', color: 'var(--text-muted)', lineHeight: 1.44 }}>
            Cada asistente obtiene los puntos clave traducidos a su idioma, listos para copiar o descargar.
          </div>
        </div>

        <div className="card-subtle">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, marginBottom: 5, fontSize: 'clamp(0.86rem, min(1.25vw, 2.2vh), 1.1rem)' }}>
            <MessageSquareText size={17} color="#fbbf24" /> 3. Preguntas sin miedo
          </div>
          <div style={{ fontSize: 'clamp(0.78rem, min(1.12vw, 1.98vh), 0.96rem)', color: 'var(--text-muted)', lineHeight: 1.44 }}>
            Chat IA que responde únicamente con lo hablado, o envía al orador las dudas no cubiertas.
          </div>
        </div>
      </section>
    </div>
  );
}
