import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Gift,
  Sparkles,
  Users,
  ShieldCheck,
  Volume2,
  VolumeX,
  Share2,
  Plus,
  Trash2,
  Edit3,
  Check,
  Copy,
  RefreshCw,
  LogOut,
  Lock,
  Calendar,
  FileText,
  ArrowLeft,
  ChevronRight,
  AlertCircle,
  Trophy,
  X,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
} from 'lucide-react';
import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  signInWithEmailAndPassword,
  signInAnonymously,
  onAuthStateChanged,
  signOut,
  type Auth,
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  runTransaction,
  collection,
  query,
  where,
  getDocs,
  type Firestore,
} from 'firebase/firestore';

// ---------------------------------------------------------------------------
// 1. CONFIGURACIÓN DE FIREBASE (Modo Real + Fallback Local para pruebas)
// ---------------------------------------------------------------------------
const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

const isFirebaseConfigured = Boolean(
  firebaseConfig.apiKey && firebaseConfig.projectId
);

let firebaseApp: FirebaseApp | null = null;
let auth: Auth | null = null;
let db: Firestore | null = null;

if (isFirebaseConfigured) {
  firebaseApp = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];
  auth = getAuth(firebaseApp);
  db = getFirestore(firebaseApp);
}

// ---------------------------------------------------------------------------
// 2. TIPOS DE DATOS
// ---------------------------------------------------------------------------
interface Participant {
  id: string;
  name: string;
  normalizedName: string;
  hasPlayed: boolean;
  playedAt?: string;
}

interface DrawData {
  id: string;
  name: string;
  rules: string;
  deadline?: string;
  status: 'draft' | 'active' | 'closed';
  createdAt: string;
  ownerId: string;
  participants: Participant[];
  // Las asignaciones se guardan aparte en Firestore (colección privada) o en localStorage en modo demo
}

type Screen =
  | 'home'
  | 'host-login'
  | 'host-dashboard'
  | 'host-create'
  | 'host-share'
  | 'host-tracking'
  | 'player-register'
  | 'player-rules'
  | 'player-tombola'
  | 'player-result'
  | 'draw-closed';

// ---------------------------------------------------------------------------
// 3. UTILIDADES Y ALGORITMO DE DESARREGLO (NADIE SE TOCA A SÍ MISMO)
// ---------------------------------------------------------------------------
const normalizeName = (str: string): string =>
  str
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');

const generateId = (len = 8): string => {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  let result = '';
  for (let i = 0; i < len; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
};

/**
 * Genera una asignación aleatoria global válida (derangement):
 * - Nadie se toca a sí mismo
 * - Nadie se repite
 * - Todos tienen exactamente un amigo secreto
 */
function generateDerangement(participants: Participant[]): Record<string, string> {
  if (participants.length < 2) {
    throw new Error('Se necesitan al menos 2 participantes para realizar el sorteo.');
  }
  const ids = participants.map((p) => p.id);
  const shuffled = [...ids];

  // Algoritmo de Sattolo / ciclo único aleatorio garantizado
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * i); // estrictamente menor que i
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }

  const assignments: Record<string, string> = {};
  for (let i = 0; i < ids.length; i++) {
    assignments[ids[i]] = shuffled[i];
  }
  return assignments;
}

// ---------------------------------------------------------------------------
// 4. ALMACENAMIENTO LOCAL (Respaldo automático si aún no conectas Firebase)
// ---------------------------------------------------------------------------
const LOCAL_DRAWS_KEY = 'amigo_secreto_draws_v1';
const LOCAL_ASSIGNMENTS_KEY = 'amigo_secreto_assignments_v1';

const getLocalDraws = (): Record<string, DrawData> => {
  try {
    return JSON.parse(localStorage.getItem(LOCAL_DRAWS_KEY) || '{}');
  } catch {
    return {};
  }
};

const saveLocalDraws = (draws: Record<string, DrawData>) => {
  localStorage.setItem(LOCAL_DRAWS_KEY, JSON.stringify(draws));
};

const getLocalAssignments = (): Record<string, Record<string, string>> => {
  try {
    return JSON.parse(localStorage.getItem(LOCAL_ASSIGNMENTS_KEY) || '{}');
  } catch {
    return {};
  }
};

const saveLocalAssignments = (all: Record<string, Record<string, string>>) => {
  localStorage.setItem(LOCAL_ASSIGNMENTS_KEY, JSON.stringify(all));
};

// ---------------------------------------------------------------------------
// 5. MOTOR DE AUDIO NAVIDEÑO (Web Audio API - sin archivos externos)
// ---------------------------------------------------------------------------
class ChristmasAudio {
  private ctx: AudioContext | null = null;
  private musicTimer: number | null = null;
  public isPlaying = false;

  private init() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
  }

  private playTone(freq: number, duration: number, type: OscillatorType = 'sine', volume = 0.08) {
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, this.ctx.currentTime);
    gain.gain.setValueAtTime(volume, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + duration);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start();
    osc.stop(this.ctx.currentTime + duration);
  }

  public toggleMusic(): boolean {
    this.init();
    if (this.isPlaying) {
      this.stopMusic();
      return false;
    }
    this.isPlaying = true;
    // Melodía suave estilo Jingle Bells
    const notes: [number, number][] = [
      [329.63, 260], [329.63, 260], [329.63, 520],
      [329.63, 260], [329.63, 260], [329.63, 520],
      [329.63, 260], [392.0, 260], [261.63, 380], [293.66, 180], [329.63, 700],
      [349.23, 260], [349.23, 260], [349.23, 380], [349.23, 180],
      [349.23, 260], [329.63, 260], [329.63, 260], [329.63, 160],
      [329.63, 260], [293.66, 260], [293.66, 260], [329.63, 260], [293.66, 480], [392.0, 520],
    ];
    let idx = 0;
    const step = () => {
      if (!this.isPlaying) return;
      const [freq, dur] = notes[idx];
      this.playTone(freq, dur / 1000, 'triangle', 0.045);
      idx = (idx + 1) % notes.length;
      this.musicTimer = window.setTimeout(step, dur + 40);
    };
    step();
    return true;
  }

  public stopMusic() {
    this.isPlaying = false;
    if (this.musicTimer) {
      clearTimeout(this.musicTimer);
      this.musicTimer = null;
    }
  }

  public playBell() {
    this.init();
    this.playTone(880, 0.35, 'sine', 0.08);
    setTimeout(() => this.playTone(1318.5, 0.45, 'sine', 0.06), 70);
  }

  public playFanfare() {
    this.init();
    const chord = [523.25, 659.25, 783.99, 1046.5];
    chord.forEach((f, i) => {
      setTimeout(() => this.playTone(f, 0.7, 'triangle', 0.08), i * 110);
    });
  }
}

const audioEngine = new ChristmasAudio();

// ---------------------------------------------------------------------------
// 6. COMPONENTES VISUALES (Nieve, Confeti y Luces Navideñas)
// ---------------------------------------------------------------------------
const SnowCanvas: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animId = 0;
    const resize = () => {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
    };
    resize();
    window.addEventListener('resize', resize);

    const flakes = Array.from({ length: 70 }, () => ({
      x: Math.random() * canvas.width,
      y: Math.random() * canvas.height,
      r: Math.random() * 3 + 1.2,
      d: Math.random() * 1.1 + 0.4,
      drift: Math.random() * 0.6 - 0.3,
    }));

    const draw = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.beginPath();
      for (const f of flakes) {
        ctx.moveTo(f.x, f.y);
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      }
      ctx.fill();

      for (const f of flakes) {
        f.y += f.d;
        f.x += f.drift + Math.sin(f.y / 60) * 0.3;
        if (f.y > canvas.height + 5) {
          f.y = -5;
          f.x = Math.random() * canvas.width;
        }
        if (f.x > canvas.width + 5) f.x = -5;
        if (f.x < -5) f.x = canvas.width + 5;
      }
      animId = requestAnimationFrame(draw);
    };
    draw();

    return () => {
      cancelAnimationFrame(animId);
      window.removeEventListener('resize', resize);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className="pointer-events-none fixed inset-0 z-0 opacity-80"
    />
  );
};

const ConfettiCanvas: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    const colors = ['#EF4444', '#F59E0B', '#10B981', '#FFFFFF', '#FBBF24', '#DC2626'];
    const particles = Array.from({ length: 130 }, () => ({
      x: canvas.width / 2,
      y: canvas.height / 2,
      vx: (Math.random() - 0.5) * 16,
      vy: (Math.random() - 0.7) * 16,
      size: Math.random() * 7 + 4,
      color: colors[Math.floor(Math.random() * colors.length)],
      rotation: Math.random() * 360,
      vr: (Math.random() - 0.5) * 10,
      life: 1,
    }));

    let animId = 0;
    const draw = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      let alive = false;
      for (const p of particles) {
        if (p.life <= 0) continue;
        alive = true;
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.28;
        p.rotation += p.vr;
        p.life -= 0.008;

        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate((p.rotation * Math.PI) / 180);
        ctx.globalAlpha = Math.max(0, p.life);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.6);
        ctx.restore();
      }
      if (alive) animId = requestAnimationFrame(draw);
    };
    draw();

    return () => cancelAnimationFrame(animId);
  }, []);

  return <canvas ref={canvasRef} className="pointer-events-none fixed inset-0 z-50" />;
};

const ChristmasLights: React.FC = () => (
  <div className="pointer-events-none fixed top-0 left-0 right-0 z-20 flex justify-around overflow-hidden py-1">
    {Array.from({ length: 18 }).map((_, i) => {
      const colors = ['bg-red-500 shadow-red-400', 'bg-amber-400 shadow-amber-300', 'bg-emerald-400 shadow-emerald-300', 'bg-white shadow-white'];
      const color = colors[i % colors.length];
      return (
        <div key={i} className="flex flex-col items-center">
          <div className="h-2 w-0.5 bg-emerald-950" />
          <div
            className={`h-3 w-2.5 rounded-full ${color} shadow-[0_0_12px_3px] animate-pulse`}
            style={{ animationDelay: `${(i * 0.18) % 1.4}s`, animationDuration: '1.6s' }}
          />
        </div>
      );
    })}
  </div>
);

// ---------------------------------------------------------------------------
// 7. APLICACIÓN PRINCIPAL
// ---------------------------------------------------------------------------
export default function App() {
  const [screen, setScreen] = useState<Screen>('home');
  const [musicOn, setMusicOn] = useState(false);
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState<{ type: 'error' | 'success' | 'info'; msg: string } | null>(null);

  // Estado Anfitrión
  const [hostUser, setHostUser] = useState<{ uid: string; email: string } | null>(null);
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [hostDraws, setHostDraws] = useState<DrawData[]>([]);
  const [activeDraw, setActiveDraw] = useState<DrawData | null>(null);

  // Formulario de creación / edición de sorteo
  const [drawName, setDrawName] = useState('');
  const [drawRules, setDrawRules] = useState(
    '1. El presupuesto máximo del regalo es de 20 €.\n2. Mantén en secreto a quién te ha tocado hasta el día del intercambio.\n3. Entrega tu regalo envuelto y con una dedicatoria divertida.'
  );
  const [drawDeadline, setDrawDeadline] = useState('');
  const [singleParticipant, setSingleParticipant] = useState('');
  const [bulkParticipants, setBulkParticipants] = useState('');
  const [draftParticipants, setDraftParticipants] = useState<Participant[]>([]);
  const [editingParticipantId, setEditingParticipantId] = useState<string | null>(null);
  const [editingParticipantName, setEditingParticipantName] = useState('');

  // Estado Jugador
 const [_playerDrawId, setPlayerDrawId] = useState<string | null>(null);
  const [playerDraw, setPlayerDraw] = useState<DrawData | null>(null);
  const [playerNameInput, setPlayerNameInput] = useState('');
  const [currentPlayer, setCurrentPlayer] = useState<Participant | null>(null);
  const [acceptedRules, setAcceptedRules] = useState(false);
  const [isSpinning, setIsSpinning] = useState(false);
  const [tombolaDisplayName, setTombolaDisplayName] = useState('🎁 ¿Quién será?');
  const [revealedSecretFriend, setRevealedSecretFriend] = useState<string | null>(null);

  const notify = (msg: string, type: 'error' | 'success' | 'info' = 'info') => {
    setToast({ msg, type });
    window.setTimeout(() => setToast(null), 4200);
  };

  // Leer enlace ?sorteo=ID al cargar la página
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const idFromUrl = params.get('sorteo');
    if (idFromUrl) {
      setPlayerDrawId(idFromUrl);
      loadDrawForPlayer(idFromUrl);
    }
  }, []);

  // Escuchar sesión del anfitrión en Firebase
  useEffect(() => {
    if (!isFirebaseConfigured || !auth) return;
    const unsub = onAuthStateChanged(auth, (user) => {
      if (user && !user.isAnonymous) {
        setHostUser({ uid: user.uid, email: user.email || 'Anfitrión' });
        loadHostDraws(user.uid);
      } else {
        setHostUser(null);
      }
    });
    return () => unsub();
  }, []);

  // Cargar sorteos del anfitrión
  const loadHostDraws = async (uid: string) => {
    if (isFirebaseConfigured && db) {
      try {
        const q = query(collection(db, 'draws'), where('ownerId', '==', uid));
        const snap = await getDocs(q);
        const list: DrawData[] = [];
        snap.forEach((d) => list.push(d.data() as DrawData));
        list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        setHostDraws(list);
      } catch (e) {
        console.error(e);
      }
    } else {
      const local = Object.values(getLocalDraws()).filter((d) => d.ownerId === uid);
      local.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      setHostDraws(local);
    }
  };

  // Escuchar en tiempo real el sorteo en seguimiento
  useEffect(() => {
    if (!activeDraw) return;
    if (isFirebaseConfigured && db) {
      const unsub = onSnapshot(doc(db, 'draws', activeDraw.id), (snap) => {
        if (snap.exists()) {
          setActiveDraw(snap.data() as DrawData);
        }
      });
      return () => unsub();
    }
  }, [activeDraw?.id]);

  // Cargar sorteo para el participante
  const loadDrawForPlayer = async (id: string) => {
    setLoading(true);
    try {
      let data: DrawData | null = null;
      if (isFirebaseConfigured && db) {
        if (auth && !auth.currentUser) {
          await signInAnonymously(auth);
        }
        const snap = await getDoc(doc(db, 'draws', id));
        if (snap.exists()) data = snap.data() as DrawData;
      } else {
        data = getLocalDraws()[id] || null;
      }

      if (!data) {
        notify('No se encontró este sorteo. Verifica el enlace con el anfitrión.', 'error');
        setScreen('home');
        return;
      }

      setPlayerDraw(data);
      if (data.status === 'closed') {
        setScreen('draw-closed');
      } else {
        setScreen('player-register');
      }
    } catch {
      notify('Error al cargar el sorteo. Inténtalo de nuevo.', 'error');
    } finally {
      setLoading(false);
    }
  };

  // -------------------------------------------------------------------------
  // ACCIONES DEL ANFITRIÓN
  // -------------------------------------------------------------------------
  const handleHostLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      if (isFirebaseConfigured && auth) {
        const cred = await signInWithEmailAndPassword(auth, loginEmail.trim(), loginPassword);
        setHostUser({ uid: cred.user.uid, email: cred.user.email || loginEmail });
        await loadHostDraws(cred.user.uid);
        setScreen('host-dashboard');
      } else {
        // Modo local de prueba si aún no hay .env de Firebase
        const demoUid = 'local-host';
        setHostUser({ uid: demoUid, email: loginEmail.trim() || 'anfitrion@demo.local' });
        await loadHostDraws(demoUid);
        setScreen('host-dashboard');
        notify('Modo prueba local activo. Conecta Firebase para compartir entre móviles.', 'info');
      }
    } catch {
      notify('Credenciales incorrectas. Verifica tu correo y contraseña.', 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleHostLogout = async () => {
    if (isFirebaseConfigured && auth) await signOut(auth);
    setHostUser(null);
    setActiveDraw(null);
    setScreen('home');
  };

  const handleAddSingleParticipant = () => {
    const clean = singleParticipant.trim();
    if (!clean) return;
    const norm = normalizeName(clean);
    if (draftParticipants.some((p) => p.normalizedName === norm)) {
      notify('Ese nombre ya está en la lista.', 'error');
      return;
    }
    setDraftParticipants((prev) => [
      ...prev,
      { id: generateId(6), name: clean, normalizedName: norm, hasPlayed: false },
    ]);
    setSingleParticipant('');
  };

  const handleAddBulkParticipants = () => {
    const lines = bulkParticipants
      .split(/[\n,;]+/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (!lines.length) return;
    const existing = new Set(draftParticipants.map((p) => p.normalizedName));
    const added: Participant[] = [];
    for (const line of lines) {
      const norm = normalizeName(line);
      if (!existing.has(norm)) {
        existing.add(norm);
        added.push({ id: generateId(6), name: line, normalizedName: norm, hasPlayed: false });
      }
    }
    setDraftParticipants((prev) => [...prev, ...added]);
    setBulkParticipants('');
    notify(`Se añadieron ${added.length} participantes.`, 'success');
  };

  const handleSaveEditParticipant = (id: string) => {
    const clean = editingParticipantName.trim();
    if (!clean) return;
    const norm = normalizeName(clean);
    setDraftParticipants((prev) =>
      prev.map((p) => (p.id === id ? { ...p, name: clean, normalizedName: norm } : p))
    );
    setEditingParticipantId(null);
    setEditingParticipantName('');
  };

  const handleCreateDraw = async () => {
    if (!hostUser) return;
    if (!drawName.trim()) {
      notify('Pon un nombre al sorteo (ej. Navidad 2026).', 'error');
      return;
    }
    if (draftParticipants.length < 2) {
      notify('Añade al menos 2 participantes para poder hacer el sorteo.', 'error');
      return;
    }
    setLoading(true);
    try {
      const id = generateId(8);
      const newDraw: DrawData = {
        id,
        name: drawName.trim(),
        rules: drawRules.trim(),
        deadline: drawDeadline || undefined,
        status: 'active',
        createdAt: new Date().toISOString(),
        ownerId: hostUser.uid,
        participants: draftParticipants,
      };

      // Asignación global segura (desarreglo)
      const assignments = generateDerangement(draftParticipants);

      if (isFirebaseConfigured && db) {
        await setDoc(doc(db, 'draws', id), newDraw);
        await setDoc(doc(db, 'draw_secrets', id), { assignments });
      } else {
        const all = getLocalDraws();
        all[id] = newDraw;
        saveLocalDraws(all);
        const allAssign = getLocalAssignments();
        allAssign[id] = assignments;
        saveLocalAssignments(allAssign);
      }

      setActiveDraw(newDraw);
      await loadHostDraws(hostUser.uid);
      setScreen('host-share');
      notify('¡Sorteo creado y asignaciones secretas generadas!', 'success');
    } catch (e) {
      console.error(e);
      notify('Error al crear el sorteo. Inténtalo de nuevo.', 'error');
    } finally {
      setLoading(false);
    }
  };

  const getShareUrl = (id: string) => {
    const base = window.location.origin + window.location.pathname;
    return `${base}?sorteo=${id}`;
  };

  const handleShareWhatsApp = (draw: DrawData) => {
    const url = getShareUrl(draw.id);
    const text = `🎄 ¡Estás invitado a nuestro Amigo Secreto Navideño! 🎁\n\nSorteo: *${draw.name}*\nEntra en este enlace, lee las reglas, introduce tu nombre y descubre a quién te ha tocado.\n\n¡No te quedes sin participar!\n${url}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank');
  };

  const handleCloseDraw = async () => {
    if (!activeDraw) return;
    if (!window.confirm('¿Seguro que deseas cerrar este sorteo? Nadie más podrá girar la tómbola.')) return;
    const updated = { ...activeDraw, status: 'closed' as const };
    if (isFirebaseConfigured && db) {
      await updateDoc(doc(db, 'draws', activeDraw.id), { status: 'closed' });
    } else {
      const all = getLocalDraws();
      all[activeDraw.id] = updated;
      saveLocalDraws(all);
    }
    setActiveDraw(updated);
    if (hostUser) loadHostDraws(hostUser.uid);
    notify('Sorteo cerrado correctamente.', 'info');
  };

  const handleDeleteDraw = async () => {
    if (!activeDraw || !hostUser) return;
    if (!window.confirm('¿Seguro que deseas cancelar y eliminar este sorteo definitivamente?')) return;
    if (isFirebaseConfigured && db) {
      await deleteDoc(doc(db, 'draws', activeDraw.id));
      await deleteDoc(doc(db, 'draw_secrets', activeDraw.id));
    } else {
      const all = getLocalDraws();
      delete all[activeDraw.id];
      saveLocalDraws(all);
    }
    setActiveDraw(null);
    await loadHostDraws(hostUser.uid);
    setScreen('host-dashboard');
    notify('Sorteo eliminado.', 'info');
  };

  const handleResetDraw = async () => {
    if (!activeDraw) return;
    if (!window.confirm('¿Reiniciar el sorteo? Todos los participantes volverán a estado Pendiente y se generará un nuevo emparejamiento secreto.')) return;
    const resetParticipants = activeDraw.participants.map((p) => ({
      ...p,
      hasPlayed: false,
      playedAt: undefined,
    }));
    const newAssignments = generateDerangement(resetParticipants);
    const updated: DrawData = { ...activeDraw, participants: resetParticipants, status: 'active' };

    if (isFirebaseConfigured && db) {
      await updateDoc(doc(db, 'draws', activeDraw.id), {
        participants: resetParticipants,
        status: 'active',
      });
      await setDoc(doc(db, 'draw_secrets', activeDraw.id), { assignments: newAssignments });
    } else {
      const all = getLocalDraws();
      all[activeDraw.id] = updated;
      saveLocalDraws(all);
      const allA = getLocalAssignments();
      allA[activeDraw.id] = newAssignments;
      saveLocalAssignments(allA);
    }
    setActiveDraw(updated);
    notify('Sorteo reiniciado con nuevas asignaciones secretas.', 'success');
  };

  // -------------------------------------------------------------------------
  // ACCIONES DEL JUGADOR
  // -------------------------------------------------------------------------
  const handleValidatePlayerName = (e: React.FormEvent) => {
    e.preventDefault();
    if (!playerDraw) return;
    const norm = normalizeName(playerNameInput);
    if (!norm) {
      notify('Por favor, escribe tu nombre.', 'error');
      return;
    }
    const found = playerDraw.participants.find((p) => p.normalizedName === norm);
    if (!found) {
      notify('Este nombre no está en la lista de participantes. Consulta con el anfitrión.', 'error');
      return;
    }
    if (found.hasPlayed) {
      notify('🎅 ¡Ho, ho, ho! Este nombre ya ha participado en el sorteo. No puedes volver a jugar.', 'error');
      return;
    }
    setCurrentPlayer(found);
    setAcceptedRules(false);
    setScreen('player-rules');
  };

  const handleSpinTombola = async () => {
    if (!playerDraw || !currentPlayer || isSpinning) return;
    setIsSpinning(true);
    audioEngine.playBell();

    // Animación de nombres girando con velocidad variable
    const names = playerDraw.participants
      .filter((p) => p.id !== currentPlayer.id)
      .map((p) => p.name);

    let tick = 0;
    const totalTicks = 32;
    const spinInterval = () => {
      const randomName = names[Math.floor(Math.random() * names.length)] || '🎄';
      setTombolaDisplayName(randomName);
      tick++;
      if (tick < totalTicks) {
        const delay = tick < 18 ? 70 : tick < 25 ? 120 : 210;
        window.setTimeout(spinInterval, delay);
      } else {
        revealResult();
      }
    };
    spinInterval();
  };

  const revealResult = async () => {
    if (!playerDraw || !currentPlayer) return;
    try {
      let secretFriendName = '';

      if (isFirebaseConfigured && db) {
        await runTransaction(db, async (tx) => {
          const drawRef = doc(db, 'draws', playerDraw.id);
          const secretRef = doc(db, 'draw_secrets', playerDraw.id);
          const drawSnap = await tx.get(drawRef);
          const secretSnap = await tx.get(secretRef);

          if (!drawSnap.exists() || !secretSnap.exists()) {
            throw new Error('Sorteo no disponible.');
          }
          const latestDraw = drawSnap.data() as DrawData;
          const targetP = latestDraw.participants.find((p) => p.id === currentPlayer.id);
          if (!targetP || targetP.hasPlayed) {
            throw new Error('ALREADY_PLAYED');
          }

          const assignments = secretSnap.data().assignments as Record<string, string>;
          const assignedId = assignments[currentPlayer.id];
          const assignedPerson = latestDraw.participants.find((p) => p.id === assignedId);
          secretFriendName = assignedPerson?.name || 'Desconocido';

          const updatedParticipants = latestDraw.participants.map((p) =>
            p.id === currentPlayer.id
              ? { ...p, hasPlayed: true, playedAt: new Date().toISOString() }
              : p
          );
          tx.update(drawRef, { participants: updatedParticipants });
        });
      } else {
        const all = getLocalDraws();
        const latestDraw = all[playerDraw.id];
        const targetP = latestDraw.participants.find((p) => p.id === currentPlayer.id);
        if (!targetP || targetP.hasPlayed) {
          throw new Error('ALREADY_PLAYED');
        }
        const assignments = getLocalAssignments()[playerDraw.id] || {};
        const assignedId = assignments[currentPlayer.id];
        const assignedPerson = latestDraw.participants.find((p) => p.id === assignedId);
        secretFriendName = assignedPerson?.name || 'Desconocido';

        latestDraw.participants = latestDraw.participants.map((p) =>
          p.id === currentPlayer.id
            ? { ...p, hasPlayed: true, playedAt: new Date().toISOString() }
            : p
        );
        saveLocalDraws(all);
      }

      // Pausa de suspense antes de revelar
      window.setTimeout(() => {
        setRevealedSecretFriend(secretFriendName);
        setIsSpinning(false);
        audioEngine.playFanfare();
        setScreen('player-result');
      }, 600);
    } catch (err: unknown) {
      setIsSpinning(false);
      if (err instanceof Error && err.message === 'ALREADY_PLAYED') {
        notify('🎅 ¡Ho, ho, ho! Este nombre ya ha participado en el sorteo.', 'error');
        setScreen('player-register');
      } else {
        notify('No se pudo completar el sorteo. Inténtalo de nuevo.', 'error');
      }
    }
  };

  // Estadísticas del panel de seguimiento
  const stats = useMemo(() => {
    if (!activeDraw) return { total: 0, played: 0, pending: 0, percent: 0 };
    const total = activeDraw.participants.length;
    const played = activeDraw.participants.filter((p) => p.hasPlayed).length;
    const pending = total - played;
    const percent = total > 0 ? Math.round((played / total) * 100) : 0;
    return { total, played, pending, percent };
  }, [activeDraw]);

  // -------------------------------------------------------------------------
  // RENDERIZADO
  // -------------------------------------------------------------------------
  return (
    <div className="relative min-h-screen overflow-x-hidden bg-gradient-to-b from-[#0b2e1f] via-[#133b27] to-[#2d0c0c] text-white font-sans">
      <SnowCanvas />
      <ChristmasLights />
      {screen === 'player-result' && <ConfettiCanvas />}

      {/* Botón flotante de música */}
      <button
        onClick={() => setMusicOn(audioEngine.toggleMusic())}
        className="fixed top-7 right-4 z-40 flex items-center gap-2 rounded-full border border-amber-300/40 bg-black/40 px-3.5 py-2 text-xs font-semibold text-amber-200 backdrop-blur-md transition hover:bg-black/60 active:scale-95"
        title="Música navideña"
      >
        {musicOn ? <Volume2 className="h-4 w-4 text-amber-300" /> : <VolumeX className="h-4 w-4" />}
        <span className="hidden sm:inline">{musicOn ? 'Música ON' : 'Música OFF'}</span>
      </button>

      {/* Notificación flotante (Toast) */}
      {toast && (
        <div
          className={`fixed bottom-6 left-1/2 z-50 flex w-[92%] max-w-md -translate-x-1/2 items-center gap-3 rounded-2xl border px-4 py-3.5 text-sm font-medium shadow-2xl backdrop-blur-md transition-all ${
            toast.type === 'error'
              ? 'border-red-400/60 bg-red-950/90 text-red-100'
              : toast.type === 'success'
              ? 'border-emerald-400/60 bg-emerald-950/90 text-emerald-100'
              : 'border-amber-400/60 bg-amber-950/90 text-amber-100'
          }`}
        >
          {toast.type === 'error' ? (
            <AlertCircle className="h-5 w-5 shrink-0 text-red-400" />
          ) : (
            <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-400" />
          )}
          <span className="flex-1">{toast.msg}</span>
          <button onClick={() => setToast(null)}>
            <X className="h-4 w-4 opacity-70 hover:opacity-100" />
          </button>
        </div>
      )}

      {/* Contenedor Principal */}
      <main className="relative z-10 mx-auto flex min-h-screen max-w-4xl flex-col items-center justify-center px-4 py-16">
        {/* ---------------- 1. PANTALLA PRINCIPAL ---------------- */}
        {screen === 'home' && (
          <div className="w-full max-w-xl text-center">
            <div className="mx-auto mb-5 flex h-24 w-24 items-center justify-center rounded-3xl border-2 border-amber-300/60 bg-gradient-to-br from-red-600 to-red-800 shadow-[0_0_40px_rgba(245,158,11,0.45)] animate-bounce">
              <Gift className="h-12 w-12 text-amber-200" />
            </div>

            <h1 className="mb-3 bg-gradient-to-r from-amber-200 via-yellow-100 to-amber-300 bg-clip-text text-4xl font-extrabold tracking-tight text-transparent drop-shadow sm:text-5xl">
              🎄 AMIGO SECRETO NAVIDEÑO 🎁
            </h1>
            <p className="mb-8 text-lg font-medium text-emerald-100/90 italic">
              «La magia de la Navidad está en compartir»
            </p>

            {!isFirebaseConfigured && (
              <div className="mb-6 rounded-2xl border border-amber-400/40 bg-amber-950/50 p-3.5 text-xs text-amber-100 backdrop-blur-sm">
                ⚙️ <strong>Modo Prueba Local activo:</strong> Puedes probar todas las pantallas ahora mismo en tu ordenador. Cuando configures tu archivo <code>.env</code> de Firebase, el enlace de WhatsApp funcionará desde cualquier móvil.
              </div>
            )}

            <div className="flex flex-col gap-4 sm:flex-row sm:justify-center">
              <button
                onClick={() => setScreen(hostUser ? 'host-dashboard' : 'host-login')}
                className="flex items-center justify-center gap-3 rounded-2xl border border-amber-300/50 bg-gradient-to-r from-red-600 to-red-700 px-8 py-4 text-lg font-bold text-white shadow-[0_10px_30px_rgba(220,38,38,0.45)] transition hover:scale-[1.03] hover:from-red-500 hover:to-red-600 active:scale-95"
              >
                <ShieldCheck className="h-6 w-6 text-amber-200" />
                Panel del Anfitrión
              </button>
            </div>
            <p className="mt-6 text-sm text-white/60">
              ¿Te enviaron una invitación por WhatsApp? Abre el enlace que te compartió el anfitrión para girar tu tómbola.
            </p>
          </div>
        )}

        {/* ---------------- 2. ACCESO DEL ANFITRIÓN ---------------- */}
        {screen === 'host-login' && (
          <div className="w-full max-w-md rounded-3xl border border-amber-300/30 bg-black/45 p-7 shadow-2xl backdrop-blur-xl">
            <button
              onClick={() => setScreen('home')}
              className="mb-5 flex items-center gap-1.5 text-sm text-amber-200/80 hover:text-amber-200"
            >
              <ArrowLeft className="h-4 w-4" /> Volver
            </button>
            <div className="mb-6 text-center">
              <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-red-600/90 shadow-lg">
                <Lock className="h-7 w-7 text-amber-200" />
              </div>
              <h2 className="text-2xl font-bold text-amber-200">Acceso del Anfitrión</h2>
              <p className="mt-1 text-sm text-white/70">
                Crea y gestiona tus sorteos de forma privada.
              </p>
            </div>

            <form onSubmit={handleHostLogin} className="space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-amber-200/80">
                  Correo electrónico
                </label>
                <input
                  type="email"
                  required={isFirebaseConfigured}
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                  placeholder="tu@correo.com"
                  className="w-full rounded-xl border border-white/20 bg-white/10 px-4 py-3 text-white placeholder-white/40 outline-none focus:border-amber-300"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-amber-200/80">
                  Contraseña
                </label>
                <div className="relative">
                  <input
                    type={showPass ? 'text' : 'password'}
                    required={isFirebaseConfigured}
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full rounded-xl border border-white/20 bg-white/10 px-4 py-3 pr-11 text-white placeholder-white/40 outline-none focus:border-amber-300"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPass(!showPass)}
                    className="absolute right-3 top-3.5 text-white/50 hover:text-white"
                  >
                    {showPass ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
                  </button>
                </div>
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 py-3.5 font-bold text-slate-950 shadow-lg transition hover:from-amber-400 hover:to-amber-500 disabled:opacity-60"
              >
                {loading ? 'Entrando...' : 'Entrar al Panel'}
              </button>
            </form>
          </div>
        )}

        {/* ---------------- 3. PANEL PRIVADO DEL ANFITRIÓN ---------------- */}
        {screen === 'host-dashboard' && (
          <div className="w-full max-w-3xl rounded-3xl border border-amber-300/30 bg-black/45 p-6 shadow-2xl backdrop-blur-xl sm:p-8">
            <div className="mb-6 flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-4">
              <div>
                <h2 className="text-2xl font-bold text-amber-200">🎅 Panel del Anfitrión</h2>
                <p className="text-xs text-white/60">{hostUser?.email}</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    setDrawName('');
                    setDraftParticipants([]);
                    setDrawDeadline('');
                    setScreen('host-create');
                  }}
                  className="flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white shadow transition hover:bg-emerald-500"
                >
                  <Plus className="h-4 w-4" /> Nuevo Sorteo
                </button>
                <button
                  onClick={handleHostLogout}
                  className="flex items-center gap-1.5 rounded-xl border border-white/20 bg-white/5 px-3 py-2.5 text-sm text-white/80 hover:bg-white/15"
                >
                  <LogOut className="h-4 w-4" /> Salir
                </button>
              </div>
            </div>

            {hostDraws.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-white/20 bg-white/5 p-10 text-center">
                <Gift className="mx-auto mb-3 h-12 w-12 text-amber-300/70" />
                <p className="text-lg font-semibold text-white/90">Aún no has creado ningún sorteo</p>
                <p className="mt-1 text-sm text-white/60">
                  Pulsa en «Nuevo Sorteo» para añadir a tus amigos o familia y compartirlo por WhatsApp.
                </p>
              </div>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2">
                {hostDraws.map((d) => {
                  const played = d.participants.filter((p) => p.hasPlayed).length;
                  const total = d.participants.length;
                  const pct = total ? Math.round((played / total) * 100) : 0;
                  return (
                    <div
                      key={d.id}
                      className="flex flex-col justify-between rounded-2xl border border-white/15 bg-white/5 p-5 transition hover:border-amber-300/50"
                    >
                      <div>
                        <div className="mb-2 flex items-center justify-between">
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                              d.status === 'active'
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : 'bg-red-500/20 text-red-300'
                            }`}
                          >
                            {d.status === 'active' ? 'Activo' : 'Cerrado'}
                          </span>
                          <span className="text-xs text-white/50">{played}/{total} jugaron</span>
                        </div>
                        <h3 className="text-lg font-bold text-amber-100">{d.name}</h3>
                        <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-white/10">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-amber-300 transition-all"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                      <div className="mt-4 flex gap-2">
                        <button
                          onClick={() => {
                            setActiveDraw(d);
                            setScreen('host-tracking');
                          }}
                          className="flex-1 rounded-lg bg-white/10 py-2 text-xs font-semibold hover:bg-white/20"
                        >
                          Seguimiento
                        </button>
                        <button
                          onClick={() => {
                            setActiveDraw(d);
                            setScreen('host-share');
                          }}
                          className="flex-1 rounded-lg bg-emerald-600/80 py-2 text-xs font-semibold hover:bg-emerald-600"
                        >
                          Compartir
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ---------------- 4. CREACIÓN DEL SORTEO ---------------- */}
        {screen === 'host-create' && (
          <div className="w-full max-w-3xl rounded-3xl border border-amber-300/30 bg-black/45 p-6 shadow-2xl backdrop-blur-xl sm:p-8">
            <button
              onClick={() => setScreen('host-dashboard')}
              className="mb-4 flex items-center gap-1.5 text-sm text-amber-200/80 hover:text-amber-200"
            >
              <ArrowLeft className="h-4 w-4" /> Volver al panel
            </button>
            <h2 className="mb-6 text-2xl font-bold text-amber-200">✨ Crear Nuevo Sorteo</h2>

            <div className="space-y-6">
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold uppercase text-amber-200/80">
                    Nombre del sorteo *
                  </label>
                  <input
                    type="text"
                    value={drawName}
                    onChange={(e) => setDrawName(e.target.value)}
                    placeholder="Ej: Navidad 2026 Familia"
                    className="w-full rounded-xl border border-white/20 bg-white/10 px-4 py-3 text-white outline-none focus:border-amber-300"
                  />
                </div>
                <div>
                  <label className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase text-amber-200/80">
                    <Calendar className="h-3.5 w-3.5" /> Fecha límite (opcional)
                  </label>
                  <input
                    type="date"
                    value={drawDeadline}
                    onChange={(e) => setDrawDeadline(e.target.value)}
                    className="w-full rounded-xl border border-white/20 bg-white/10 px-4 py-3 text-white outline-none focus:border-amber-300"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase text-amber-200/80">
                  <FileText className="h-3.5 w-3.5" /> Reglas del juego
                </label>
                <textarea
                  rows={4}
                  value={drawRules}
                  onChange={(e) => setDrawRules(e.target.value)}
                  className="w-full rounded-xl border border-white/20 bg-white/10 px-4 py-3 text-sm text-white outline-none focus:border-amber-300"
                />
              </div>

              {/* Participantes */}
              <div className="rounded-2xl border border-white/15 bg-white/5 p-5">
                <h3 className="mb-3 flex items-center gap-2 font-bold text-amber-200">
                  <Users className="h-5 w-5" /> Participantes ({draftParticipants.length})
                </h3>

                <div className="mb-3 flex gap-2">
                  <input
                    type="text"
                    value={singleParticipant}
                    onChange={(e) => setSingleParticipant(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), handleAddSingleParticipant())}
                    placeholder="Añadir un nombre (ej: María López)"
                    className="flex-1 rounded-xl border border-white/20 bg-white/10 px-4 py-2.5 text-sm text-white outline-none focus:border-amber-300"
                  />
                  <button
                    type="button"
                    onClick={handleAddSingleParticipant}
                    className="rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-bold text-slate-950 hover:bg-amber-400"
                  >
                    <Plus className="h-5 w-5" />
                  </button>
                </div>

                <div className="mb-4">
                  <textarea
                    rows={2}
                    value={bulkParticipants}
                    onChange={(e) => setBulkParticipants(e.target.value)}
                    placeholder="O pega varios nombres separados por comas o saltos de línea..."
                    className="w-full rounded-xl border border-white/20 bg-white/10 px-4 py-2.5 text-sm text-white outline-none focus:border-amber-300"
                  />
                  <button
                    type="button"
                    onClick={handleAddBulkParticipants}
                    className="mt-2 rounded-lg bg-white/15 px-3 py-1.5 text-xs font-semibold hover:bg-white/25"
                  >
                    + Añadir lista masiva
                  </button>
                </div>

                {draftParticipants.length > 0 && (
                  <ul className="max-h-56 space-y-2 overflow-y-auto pr-1">
                    {draftParticipants.map((p) => (
                      <li
                        key={p.id}
                        className="flex items-center justify-between rounded-xl border border-white/10 bg-black/30 px-3.5 py-2 text-sm"
                      >
                        {editingParticipantId === p.id ? (
                          <div className="flex flex-1 items-center gap-2">
                            <input
                              type="text"
                              value={editingParticipantName}
                              onChange={(e) => setEditingParticipantName(e.target.value)}
                              className="flex-1 rounded-lg bg-white/10 px-2 py-1 text-white outline-none"
                            />
                            <button
                              onClick={() => handleSaveEditParticipant(p.id)}
                              className="text-emerald-400 hover:text-emerald-300"
                            >
                              <Check className="h-4 w-4" />
                            </button>
                          </div>
                        ) : (
                          <span>{p.name}</span>
                        )}
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => {
                              setEditingParticipantId(p.id);
                              setEditingParticipantName(p.name);
                            }}
                            className="text-white/50 hover:text-amber-300"
                          >
                            <Edit3 className="h-4 w-4" />
                          </button>
                          <button
                            onClick={() =>
                              setDraftParticipants((prev) => prev.filter((x) => x.id !== p.id))
                            }
                            className="text-white/50 hover:text-red-400"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <button
                onClick={handleCreateDraw}
                disabled={loading || draftParticipants.length < 2}
                className="flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-red-600 to-amber-600 py-4 text-lg font-extrabold text-white shadow-xl transition hover:scale-[1.01] disabled:opacity-50"
              >
                <Sparkles className="h-5 w-5" />
                {loading ? 'Generando sorteo secreto...' : 'Crear Sorteo y Generar Enlace'}
              </button>
            </div>
          </div>
        )}

        {/* ---------------- 5. COMPARTIR POR WHATSAPP ---------------- */}
        {screen === 'host-share' && activeDraw && (
          <div className="w-full max-w-xl rounded-3xl border border-amber-300/40 bg-black/50 p-7 text-center shadow-2xl backdrop-blur-xl">
            <button
              onClick={() => setScreen('host-dashboard')}
              className="mb-4 flex items-center gap-1.5 text-sm text-amber-200/80 hover:text-amber-200"
            >
              <ArrowLeft className="h-4 w-4" /> Volver al panel
            </button>
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-emerald-600 shadow-lg">
              <Share2 className="h-8 w-8 text-white" />
            </div>
            <h2 className="text-2xl font-bold text-amber-200">¡Sorteo «{activeDraw.name}» Listo!</h2>
            <p className="mt-2 text-sm text-white/75">
              Comparte este enlace único con los participantes. Cada uno entrará sin crear cuenta y descubrirá en privado a quién le toca regalar.
            </p>

            <div className="mt-5 flex items-center gap-2 rounded-xl border border-white/20 bg-black/40 p-2.5">
              <input
                type="text"
                readOnly
                value={getShareUrl(activeDraw.id)}
                className="flex-1 bg-transparent px-2 text-xs text-amber-200 outline-none"
              />
              <button
                onClick={() => {
                  navigator.clipboard.writeText(getShareUrl(activeDraw.id));
                  notify('¡Enlace copiado!', 'success');
                }}
                className="rounded-lg bg-white/15 px-3 py-2 text-xs font-semibold hover:bg-white/25"
              >
                <Copy className="h-4 w-4" />
              </button>
            </div>

            <button
              onClick={() => handleShareWhatsApp(activeDraw)}
              className="mt-5 flex w-full items-center justify-center gap-2 rounded-2xl bg-[#25D366] py-4 text-base font-extrabold text-slate-950 shadow-lg transition hover:brightness-110"
            >
              📲 COMPARTIR POR WHATSAPP
            </button>

            <button
              onClick={() => setScreen('host-tracking')}
              className="mt-3 w-full rounded-xl border border-amber-300/40 bg-white/5 py-3 text-sm font-semibold text-amber-200 hover:bg-white/10"
            >
              Ir al Panel de Seguimiento
            </button>
          </div>
        )}

        {/* ---------------- 6. PANEL DE SEGUIMIENTO ---------------- */}
        {screen === 'host-tracking' && activeDraw && (
          <div className="w-full max-w-3xl rounded-3xl border border-amber-300/30 bg-black/50 p-6 shadow-2xl backdrop-blur-xl sm:p-8">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <button
                onClick={() => setScreen('host-dashboard')}
                className="flex items-center gap-1.5 text-sm text-amber-200/80 hover:text-amber-200"
              >
                <ArrowLeft className="h-4 w-4" /> Volver al panel
              </button>
              <span
                className={`rounded-full px-3 py-1 text-xs font-bold ${
                  activeDraw.status === 'active'
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'bg-red-500/20 text-red-300'
                }`}
              >
                Estado: {activeDraw.status === 'active' ? 'Activo' : 'Cerrado'}
              </span>
            </div>

            <h2 className="text-2xl font-bold text-amber-200">{activeDraw.name}</h2>
            <p className="mt-1 text-xs text-white/60">
              🔒 Por privacidad, los resultados individuales nunca se muestran al anfitrión.
            </p>

            {/* Tarjetas de métricas */}
            <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-2xl border border-white/10 bg-white/5 p-4 text-center">
                <p className="text-xs text-white/60">Participantes</p>
                <p className="mt-1 text-2xl font-extrabold">{stats.total}</p>
              </div>
              <div className="rounded-2xl border border-emerald-400/20 bg-emerald-500/10 p-4 text-center">
                <p className="text-xs text-emerald-200">Han jugado</p>
                <p className="mt-1 text-2xl font-extrabold text-emerald-300">{stats.played}</p>
              </div>
              <div className="rounded-2xl border border-amber-400/20 bg-amber-500/10 p-4 text-center">
                <p className="text-xs text-amber-200">Pendientes</p>
                <p className="mt-1 text-2xl font-extrabold text-amber-300">{stats.pending}</p>
              </div>
              <div className="rounded-2xl border border-white/10 bg-white/5 p-4 text-center">
                <p className="text-xs text-white/60">Progreso</p>
                <p className="mt-1 text-2xl font-extrabold text-amber-200">{stats.percent}%</p>
              </div>
            </div>

            {/* Barra de progreso */}
            <div className="mt-4 h-3.5 w-full overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full rounded-full bg-gradient-to-r from-red-500 via-amber-400 to-emerald-400 transition-all duration-700"
                style={{ width: `${stats.percent}%` }}
              />
            </div>

            {/* Lista de estado */}
            <div className="mt-6 max-h-64 space-y-2 overflow-y-auto pr-1">
              {activeDraw.participants.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between rounded-xl border border-white/10 bg-white/5 px-4 py-2.5 text-sm"
                >
                  <span className="font-medium">{p.name}</span>
                  {p.hasPlayed ? (
                    <span className="flex items-center gap-1 rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-xs font-semibold text-emerald-300">
                      <CheckCircle2 className="h-3.5 w-3.5" /> Ya participó
                    </span>
                  ) : (
                    <span className="flex items-center gap-1 rounded-full bg-amber-500/20 px-2.5 py-0.5 text-xs font-semibold text-amber-300">
                      <Clock className="h-3.5 w-3.5" /> Pendiente
                    </span>
                  )}
                </div>
              ))}
            </div>

            {/* Botones de control */}
            <div className="mt-6 flex flex-wrap gap-2">
              <button
                onClick={() => handleShareWhatsApp(activeDraw)}
                className="flex-1 rounded-xl bg-[#25D366] px-4 py-3 text-sm font-bold text-slate-950 hover:brightness-110"
              >
                📲 WhatsApp
              </button>
              <button
                onClick={handleResetDraw}
                className="flex items-center gap-1.5 rounded-xl border border-amber-400/40 bg-amber-500/10 px-4 py-3 text-sm font-semibold text-amber-200 hover:bg-amber-500/20"
              >
                <RefreshCw className="h-4 w-4" /> Reiniciar
              </button>
              {activeDraw.status === 'active' && (
                <button
                  onClick={handleCloseDraw}
                  className="rounded-xl border border-white/20 bg-white/10 px-4 py-3 text-sm font-semibold hover:bg-white/20"
                >
                  Cerrar sorteo
                </button>
              )}
              <button
                onClick={handleDeleteDraw}
                className="rounded-xl border border-red-400/40 bg-red-600/20 px-4 py-3 text-sm font-semibold text-red-200 hover:bg-red-600/40"
              >
                Cancelar
              </button>
            </div>
          </div>
        )}

        {/* ---------------- 7. REGISTRO DEL JUGADOR ---------------- */}
        {screen === 'player-register' && playerDraw && (
          <div className="w-full max-w-md rounded-3xl border border-amber-300/40 bg-black/50 p-7 text-center shadow-2xl backdrop-blur-xl">
            <div className="mx-auto mb-3 flex h-16 w-16 items-center justify-center rounded-2xl bg-red-600 shadow-lg">
              <Gift className="h-8 w-8 text-amber-200" />
            </div>
            <p className="text-xs font-bold uppercase tracking-widest text-amber-300">
              {playerDraw.name}
            </p>
            <h2 className="mt-1 text-2xl font-bold text-white">¡Hora de participar!</h2>
            <p className="mt-2 text-sm text-white/75">
              Introduce tu nombre para participar tal y como te apuntó el anfitrión.
            </p>

            <form onSubmit={handleValidatePlayerName} className="mt-6 space-y-4">
              <input
                type="text"
                required
                value={playerNameInput}
                onChange={(e) => setPlayerNameInput(e.target.value)}
                placeholder="Escribe tu nombre aquí..."
                className="w-full rounded-xl border border-amber-300/40 bg-white/10 px-4 py-3.5 text-center text-lg text-white placeholder-white/40 outline-none focus:border-amber-300"
              />
              <button
                type="submit"
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 py-3.5 text-base font-extrabold text-slate-950 shadow-lg transition hover:brightness-110"
              >
                Continuar <ChevronRight className="h-5 w-5" />
              </button>
            </form>
          </div>
        )}

        {/* ---------------- 8. REGLAS DEL JUEGO ---------------- */}
        {screen === 'player-rules' && playerDraw && currentPlayer && (
          <div className="w-full max-w-lg rounded-3xl border border-amber-300/40 bg-black/55 p-7 shadow-2xl backdrop-blur-xl">
            <h2 className="mb-1 text-2xl font-bold text-amber-200">📜 Reglas del Sorteo</h2>
            <p className="mb-4 text-sm text-white/70">
              Hola <strong>{currentPlayer.name}</strong>, lee las reglas antes de girar la tómbola:
            </p>

            <div className="mb-5 whitespace-pre-wrap rounded-2xl border border-white/15 bg-white/5 p-5 text-sm leading-relaxed text-emerald-50">
              {playerDraw.rules || 'El anfitrión no ha añadido reglas adicionales.'}
            </div>

            <label className="mb-6 flex cursor-pointer items-center gap-3 rounded-xl border border-amber-300/30 bg-amber-500/10 p-3.5 text-sm font-medium text-amber-100">
              <input
                type="checkbox"
                checked={acceptedRules}
                onChange={(e) => setAcceptedRules(e.target.checked)}
                className="h-5 w-5 accent-amber-400"
              />
              He leído y acepto las reglas del juego.
            </label>

            <button
              disabled={!acceptedRules}
              onClick={() => setScreen('player-tombola')}
              className="flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-red-600 to-red-700 py-4 text-lg font-extrabold text-white shadow-xl transition hover:from-red-500 hover:to-red-600 disabled:opacity-40"
            >
              Ir a la Tómbola Navideña <Sparkles className="h-5 w-5 text-amber-200" />
            </button>
          </div>
        )}

        {/* ---------------- 9. TÓMBOLA NAVIDEÑA ANIMADA ---------------- */}
        {screen === 'player-tombola' && playerDraw && currentPlayer && (
          <div className="w-full max-w-lg text-center">
            <p className="mb-2 text-sm font-semibold text-amber-200">
              ¡Mucha suerte, {currentPlayer.name}!
            </p>
            <h2 className="mb-8 text-3xl font-extrabold text-white">🎄 Tómbola Navideña 🎄</h2>

            {/* Esfera / Tambor 3D visual */}
            <div className="relative mx-auto mb-8 flex h-72 w-72 items-center justify-center">
              <div
                className={`absolute inset-0 rounded-full border-4 border-dashed border-amber-300/80 shadow-[0_0_50px_rgba(245,158,11,0.5)] ${
                  isSpinning ? 'animate-spin' : ''
                }`}
                style={{ animationDuration: '0.9s' }}
              />
              <div
                className={`flex h-60 w-60 flex-col items-center justify-center rounded-full border-4 border-amber-400 bg-gradient-to-br from-red-700 via-red-800 to-emerald-950 p-6 shadow-inner ${
                  isSpinning ? 'scale-105 transition-transform' : ''
                }`}
              >
                <span className="mb-2 text-3xl">🎁</span>
                <p className="break-words text-xl font-extrabold text-amber-200">
                  {tombolaDisplayName}
                </p>
              </div>
            </div>

            <button
              onClick={handleSpinTombola}
              disabled={isSpinning}
              className="mx-auto flex items-center justify-center gap-3 rounded-2xl border-2 border-amber-300 bg-gradient-to-r from-red-600 via-red-500 to-amber-500 px-10 py-5 text-xl font-black text-white shadow-[0_12px_35px_rgba(245,158,11,0.45)] transition hover:scale-105 active:scale-95 disabled:opacity-60"
            >
              {isSpinning ? '✨ Girando la tómbola...' : '🎁 ¡COMENZAR MI SORTEO!'}
            </button>
          </div>
        )}

        {/* ---------------- 10. RESULTADO PRIVADO ---------------- */}
        {screen === 'player-result' && revealedSecretFriend && (
          <div className="w-full max-w-lg rounded-3xl border-2 border-amber-300 bg-gradient-to-b from-red-900/90 to-emerald-950/90 p-8 text-center shadow-[0_0_60px_rgba(245,158,11,0.5)] backdrop-blur-xl">
            <Trophy className="mx-auto mb-3 h-14 w-14 text-amber-300" />
            <p className="text-sm font-bold uppercase tracking-widest text-amber-200">
              🎉 ¡TU AMIGO SECRETO ES!
            </p>
            <div className="my-6 rounded-2xl border-2 border-amber-300/70 bg-black/40 px-6 py-7 shadow-inner">
              <p className="text-4xl font-black text-amber-300 drop-shadow">
                {revealedSecretFriend}
              </p>
            </div>
            <p className="text-sm leading-relaxed text-emerald-100">
              ¡La magia de la Navidad te ha revelado tu amigo secreto! Recuerda mantenerlo en secreto.
            </p>
            <p className="mt-4 text-xs text-white/60">
              Haz una captura de pantalla para recordarlo. Este resultado es privado y no volverá a mostrarse.
            </p>
          </div>
        )}

        {/* ---------------- 11. SORTEO FINALIZADO ---------------- */}
        {screen === 'draw-closed' && (
          <div className="w-full max-w-md rounded-3xl border border-amber-300/30 bg-black/50 p-8 text-center shadow-2xl backdrop-blur-xl">
            <div className="mx-auto mb-4 text-5xl">🎄</div>
            <h2 className="text-2xl font-bold text-amber-200">Sorteo Finalizado</h2>
            <p className="mt-2 text-sm text-white/75">
              El anfitrión ya ha cerrado este sorteo. ¡Feliz Navidad y felices regalos!
            </p>
          </div>
        )}
      </main>
    </div>
  );
}