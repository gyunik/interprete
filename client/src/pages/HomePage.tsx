import { FormEvent, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Mic,
  QrCode,
  Sparkles,
  MessageSquareText,
  ArrowRight,
  Subtitles,
  FileText,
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
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');

  const [joinCode, setJoinCode] = useState('');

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
        <BrandLogo size="md" showTagline />
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span className="badge badge-ended" style={{ fontSize: '0.75rem' }}>
            <Sparkles size={12} color="#6366f1" /> En vivo por QR
          </span>
          <ThemeToggle />
        </div>
      </nav>

      <header style={{ textAlign: 'center' }}>
        <h1
          style={{
            fontSize: 'clamp(1.45rem, min(3vw, 4.2vh), 2.5rem)',
            margin: '0 0 clamp(4px, 0.9vh, 10px)',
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
        <p style={{ color: 'var(--text-muted)', maxWidth: 740, margin: '0 auto', lineHeight: 1.45, fontSize: 'clamp(0.84rem, min(1.25vw, 1.85vh), 1.04rem)' }}>
          Proyectá un código QR al empezar tu evento. El público escanea desde el navegador —sin instalar apps—, lee subtítulos en vivo en su idioma y al finalizar obtiene resumen y Q&A con IA.
        </p>
      </header>

      <div className="grid-2" style={{ gap: 'clamp(12px, 2vw, 20px)' }}>
        {/* Speaker Card */}
        <section className="card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 11, marginBottom: 'clamp(10px, 1.8vh, 16px)' }}>
            <div
              style={{
                width: 'clamp(36px, 4.5vh, 44px)',
                height: 'clamp(36px, 4.5vh, 44px)',
                borderRadius: 11,
                background: 'rgba(99, 102, 241, 0.18)',
                border: '1px solid rgba(99, 102, 241, 0.35)',
                display: 'grid',
                placeItems: 'center',
                color: '#a5b4fc',
                flexShrink: 0,
              }}
            >
              <Mic size={19} />
            </div>
            <div>
              <h2 style={{ margin: 0, fontSize: 'clamp(1rem, min(1.4vw, 2.2vh), 1.22rem)' }}>Soy Orador / Organizador</h2>
              <p style={{ margin: 0, fontSize: 'clamp(0.76rem, min(1.05vw, 1.65vh), 0.88rem)', color: 'var(--text-muted)' }}>
                Creá la sala, probá tu micrófono y proyectá el QR
              </p>
            </div>
          </div>

          <form onSubmit={handleCreateRoom} style={{ display: 'flex', flexDirection: 'column', gap: 'clamp(8px, 1.4vh, 13px)' }}>
            <div className="grid-2" style={{ gridTemplateColumns: '2fr 1fr', gap: 10 }}>
              <div>
                <label style={{ display: 'block', fontSize: 'clamp(0.75rem, min(1vw, 1.55vh), 0.86rem)', color: 'var(--text-muted)', marginBottom: 4 }}>
                  Título de la charla
                </label>
                <input
                  className="input"
                  placeholder="Ej: Tendencias de IA para equipos reales"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: 'clamp(0.75rem, min(1vw, 1.55vh), 0.86rem)', color: 'var(--text-muted)', marginBottom: 4 }}>
                  Inicio (opcional)
                </label>
                <input
                  className="input"
                  type="time"
                  value={scheduledStart}
                  onChange={(e) => setScheduledStart(e.target.value)}
                />
              </div>
            </div>

            <div className="grid-2" style={{ gap: 10 }}>
              <div>
                <label style={{ display: 'block', fontSize: 'clamp(0.75rem, min(1vw, 1.55vh), 0.86rem)', color: 'var(--text-muted)', marginBottom: 4 }}>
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
                <label style={{ display: 'block', fontSize: 'clamp(0.75rem, min(1vw, 1.55vh), 0.86rem)', color: 'var(--text-muted)', marginBottom: 4 }}>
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
              <div style={{ color: '#fca5a5', fontSize: '0.84rem' }}>{createError}</div>
            )}

            <button className="btn btn-primary" type="submit" disabled={creating} style={{ marginTop: 2, padding: 'clamp(9px, 1.5vh, 13px) 16px', fontSize: 'clamp(0.88rem, min(1.15vw, 1.85vh), 1rem)' }}>
              {creating ? 'Creando sala...' : 'Crear sala y generar QR'}
              <ArrowRight size={16} />
            </button>
          </form>
        </section>

        {/* Listener Card */}
        <section className="card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 11, marginBottom: 'clamp(10px, 1.8vh, 16px)' }}>
              <div
                style={{
                  width: 'clamp(36px, 4.5vh, 44px)',
                  height: 'clamp(36px, 4.5vh, 44px)',
                  borderRadius: 11,
                  background: 'rgba(16, 185, 129, 0.15)',
                  border: '1px solid rgba(16, 185, 129, 0.35)',
                  display: 'grid',
                  placeItems: 'center',
                  color: '#6ee7b7',
                  flexShrink: 0,
                }}
              >
                <QrCode size={19} />
              </div>
              <div>
                <h2 style={{ margin: 0, fontSize: 'clamp(1rem, min(1.4vw, 2.2vh), 1.22rem)' }}>Soy Asistente</h2>
                <p style={{ margin: 0, fontSize: 'clamp(0.76rem, min(1.05vw, 1.65vh), 0.88rem)', color: 'var(--text-muted)' }}>
                  Escaneá el QR del salón o ingresá el código
                </p>
              </div>
            </div>

            <form onSubmit={handleJoinRoom} style={{ display: 'flex', flexDirection: 'column', gap: 'clamp(8px, 1.4vh, 13px)' }}>
              <div>
                <label style={{ display: 'block', fontSize: 'clamp(0.75rem, min(1vw, 1.55vh), 0.86rem)', color: 'var(--text-muted)', marginBottom: 4 }}>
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
                    fontSize: 'clamp(0.95rem, min(1.3vw, 2vh), 1.12rem)',
                    textAlign: 'center',
                  }}
                />
              </div>

              <button className="btn btn-secondary" type="submit" disabled={!joinCode.trim()} style={{ padding: 'clamp(9px, 1.5vh, 13px) 16px', fontSize: 'clamp(0.88rem, min(1.15vw, 1.85vh), 1rem)' }}>
                Entrar a la charla
                <ArrowRight size={16} />
              </button>
            </form>
          </div>

          <div
            style={{
              marginTop: 'clamp(10px, 1.8vh, 16px)',
              padding: 'clamp(9px, 1.5vh, 13px) 13px',
              borderRadius: 11,
              background: 'var(--bg)',
              border: '1px solid var(--border)',
              fontSize: 'clamp(0.77rem, min(1.05vw, 1.65vh), 0.88rem)',
              color: 'var(--text-muted)',
              lineHeight: 1.42,
            }}
          >
            Sin registros ni descargas. Solo elegís tu idioma y seguís la charla en directo desde tu navegador.
          </div>
        </section>
      </div>

      {/* How it works strip */}
      <section className="grid-3" style={{ gap: 'clamp(10px, 1.4vw, 16px)' }}>
        <div className="card-subtle">
          <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 700, marginBottom: 4, fontSize: 'clamp(0.84rem, min(1.15vw, 1.8vh), 0.98rem)' }}>
            <Subtitles size={16} color="#818cf8" /> 1. Subtítulos en directo
          </div>
          <div style={{ fontSize: 'clamp(0.76rem, min(1.02vw, 1.6vh), 0.88rem)', color: 'var(--text-muted)', lineHeight: 1.42 }}>
            Modo lectura de auditorio con texto ajustable y pantalla siempre activa en el celular.
          </div>
        </div>

        <div className="card-subtle">
          <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 700, marginBottom: 4, fontSize: 'clamp(0.84rem, min(1.15vw, 1.8vh), 0.98rem)' }}>
            <FileText size={16} color="#34d399" /> 2. Resumen al finalizar
          </div>
          <div style={{ fontSize: 'clamp(0.76rem, min(1.02vw, 1.6vh), 0.88rem)', color: 'var(--text-muted)', lineHeight: 1.42 }}>
            Cada asistente obtiene los puntos clave traducidos a su idioma, listos para copiar o descargar.
          </div>
        </div>

        <div className="card-subtle">
          <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 700, marginBottom: 4, fontSize: 'clamp(0.84rem, min(1.15vw, 1.8vh), 0.98rem)' }}>
            <MessageSquareText size={16} color="#fbbf24" /> 3. Preguntas sin miedo
          </div>
          <div style={{ fontSize: 'clamp(0.76rem, min(1.02vw, 1.6vh), 0.88rem)', color: 'var(--text-muted)', lineHeight: 1.42 }}>
            Chat IA que responde únicamente con lo hablado, o envía al orador las dudas no cubiertas.
          </div>
        </div>
      </section>
    </div>
  );
}
