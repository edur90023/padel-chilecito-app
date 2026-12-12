import React, { useState, useEffect, Suspense, lazy } from 'react';
import { BrowserRouter as Router, Routes, Route, NavLink, Navigate, Link, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import axios, { wakeUpServer } from './api/axiosConfig';
import { useInstallPWA } from './hooks/useInstallPWA';
import NotificationManager from './components/NotificationManager';
import AutoUpdater from './components/AutoUpdater';
import ServerWakeupBanner from './components/ServerWakeupBanner';
import { isPushSupported } from './utils/notifications';
const Analytics = () => null;

import LoginPage from './pages/LoginPage';
import Home from './pages/Home';
import Tournament from './pages/Tournament';
import Contact from './pages/Contact';

const Admin = lazy(() => import('./components/Admin'));
const Gallery = lazy(() => import('./pages/Gallery'));
const Standings = lazy(() => import('./pages/Standings'));
const TournamentPublicView = lazy(() => import('./pages/TournamentPublicView'));
const CommunityPage = lazy(() => import('./pages/CommunityPage'));
const ProfessorsPage = lazy(() => import('./pages/ProfessorsPage'));
const LivePage = lazy(() => import('./pages/LivePage'));
const LivePollOverlayPage = lazy(() => import('./pages/LivePollOverlayPage'));
const ComplexesPage = lazy(() => import('./pages/ComplexesPage'));
const OperatorPage = lazy(() => import('./pages/OperatorPage'));
const OperatorTournamentView = lazy(() => import('./pages/OperatorTournamentView'));
const OperatorPollView = lazy(() => import('./pages/OperatorPollView'));

import './index.css';

const PageLoader = () => (
    <div className="flex flex-col items-center justify-center py-20 gap-3">
        <div className="loading-spinner"></div>
        <span className="text-xs font-semibold text-slate-400">Cargando sección...</span>
    </div>
);

// Componente para proteger rutas de Administrador
const ProtectedRoute = ({ children }) => {
    const { isAdmin } = useAuth();
    return isAdmin() ? children : <Navigate to="/login" />;
};

// Componente para proteger rutas de Operador
const OperatorRoute = ({ children }) => {
    const { isOperator } = useAuth();
    return isOperator() ? children : <Navigate to="/login?error=unauthorized" />;
};

// Permite acceso tanto a Operador de Encuestas como a Administrador
const OperatorOrAdminRoute = ({ children }) => {
    const { isOperator, isAdmin } = useAuth();
    return (isOperator() || isAdmin()) ? children : <Navigate to="/login?error=unauthorized" />;
};

// Ítem de navegación principal
const NavItem = ({ to, icon, children, onClick }) => (
    <NavLink
        to={to}
        onClick={onClick}
        className={({ isActive }) =>
            `flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-semibold transition-all ${
                isActive
                    ? 'bg-gradient-to-r from-emerald-500 to-cyan-500 text-slate-950 shadow-md shadow-emerald-500/20'
                    : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
            }`
        }
    >
        <i className={`${icon} w-4 text-center`}></i>
        <span className="whitespace-nowrap">{children}</span>
    </NavLink>
);

// Ítem de barra rápida inferior en móviles
const MobileBottomTab = ({ to, icon, label }) => (
    <NavLink
        to={to}
        end={to === '/'}
        className={({ isActive }) =>
            `flex flex-col items-center justify-center flex-1 py-1.5 text-[11px] font-medium transition-colors ${
                isActive ? 'text-emerald-400 font-bold' : 'text-slate-400 hover:text-slate-200'
            }`
        }
    >
        <i className={`${icon} text-base mb-0.5`}></i>
        <span>{label}</span>
    </NavLink>
);

const DisabledSection = ({ title }) => (
    <div className="max-w-xl mx-auto my-12 glass-panel p-8 rounded-2xl text-center">
        <div className="w-16 h-16 glass-subcard rounded-full flex items-center justify-center mx-auto mb-4">
            <i className="fas fa-lock text-amber-400 text-2xl"></i>
        </div>
        <h2 className="text-2xl font-bold text-white mb-2">Sección {title} Temporalmente Inactiva</h2>
        <p className="text-slate-300 text-sm mb-6">
            El administrador ha pausado la visibilidad de esta sección. Estará disponible nuevamente pronto.
        </p>
        <Link to="/" className="inline-flex items-center gap-2 px-5 py-2.5 bg-gradient-to-r from-emerald-500 to-cyan-500 text-slate-950 font-bold rounded-xl hover:opacity-90 transition">
            <i className="fas fa-arrow-left"></i> Volver al Inicio
        </Link>
    </div>
);

// Modal instructivo de instalación para iPhone / iPad (iOS Safari)
const IOSInstallModal = ({ isOpen, onClose }) => {
    if (!isOpen) return null;
    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-md p-4 animate-fade-in">
            <div className="w-full max-w-sm glass-modal rounded-2xl p-6">
                <div className="flex items-center justify-between mb-4">
                    <div className="flex items-center gap-3">
                        <img src="/apple-touch-icon.png" alt="Red Padel LR" className="w-11 h-11 rounded-xl border border-white/15" />
                        <div>
                            <h3 className="text-base font-extrabold text-white">Instalar Red Padel LR</h3>
                            <p className="text-[11px] text-cyan-400 font-semibold">Para iPhone / iPad (Safari)</p>
                        </div>
                    </div>
                    <button onClick={onClose} className="text-slate-400 hover:text-white text-xl leading-none">&times;</button>
                </div>

                <div className="space-y-3 text-xs text-slate-200">
                    <div className="flex items-start gap-3 glass-subcard p-3 rounded-xl">
                        <span className="w-6 h-6 rounded-full bg-emerald-500/20 text-emerald-400 font-bold flex items-center justify-center flex-shrink-0">1</span>
                        <p>
                            En la barra inferior de <strong>Safari</strong>, toca el botón{' '}
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-slate-800/80 text-cyan-300 rounded font-semibold border border-white/10">
                                <i className="fas fa-share-square"></i> Compartir
                            </span>.
                        </p>
                    </div>
                    <div className="flex items-start gap-3 glass-subcard p-3 rounded-xl">
                        <span className="w-6 h-6 rounded-full bg-emerald-500/20 text-emerald-400 font-bold flex items-center justify-center flex-shrink-0">2</span>
                        <p>
                            Desliza hacia abajo y selecciona{' '}
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-slate-800/80 text-white rounded font-semibold border border-white/10">
                                <i className="fas fa-plus-square"></i> Agregar a inicio
                            </span>.
                        </p>
                    </div>
                    <div className="flex items-start gap-3 glass-subcard p-3 rounded-xl">
                        <span className="w-6 h-6 rounded-full bg-emerald-500/20 text-emerald-400 font-bold flex items-center justify-center flex-shrink-0">3</span>
                        <p>
                            Toca <strong>Agregar</strong> arriba a la derecha. ¡Listo! Se guardará con el ícono de <strong>Red Padel LR</strong>.
                        </p>
                    </div>
                </div>

                <button
                    onClick={onClose}
                    className="mt-5 w-full py-2.5 rounded-xl bg-gradient-to-r from-emerald-500 to-cyan-500 text-slate-950 font-bold text-sm hover:opacity-90 transition"
                >
                    Entendido
                </button>
            </div>
        </div>
    );
};

const EncuestaRedirect = () => {
    const location = useLocation();
    const params = new URLSearchParams(location.search);
    const cancha = params.get('cancha') || params.get('court');
    const target = cancha
        ? `/live?tab=encuesta&cancha=${encodeURIComponent(cancha)}`
        : '/live?tab=encuesta';
    return <Navigate to={target} replace />;
};

const PublicLayout = () => {
    const { isAdmin, logout } = useAuth();
    const [isMenuOpen, setIsMenuOpen] = useState(false);
    const [isLiveEnabled, setIsLiveEnabled] = useState(false);
    const [siteSettings, setSiteSettings] = useState({ isCommunityEnabled: true, isRankingEnabled: true });
    const [showIOSGuide, setShowIOSGuide] = useState(false);
    const { installPrompt, isIOS, isStandalone, canInstall, handleInstall } = useInstallPWA();
    const pushSupported = isPushSupported();
    const [pushPermission, setPushPermission] = useState(() => (
        isPushSupported() ? Notification.permission : ''
    ));

    useEffect(() => {
        const onPushChanged = (e) => {
            if (e?.detail) {
                setPushPermission(e.detail);
            } else if (isPushSupported()) {
                setPushPermission(Notification.permission);
            }
        };
        window.addEventListener('redpadel:push-status-changed', onPushChanged);
        return () => window.removeEventListener('redpadel:push-status-changed', onPushChanged);
    }, []);

    const handleOpenPushPrompt = () => {
        window.dispatchEvent(new CustomEvent('redpadel:open-push-prompt'));
        closeMenu();
    };

    useEffect(() => {
        const fetchStatus = async () => {
            try {
                const [liveRes, settingsRes, pollRes] = await Promise.all([
                    axios.get('/livestream').catch(() => ({ data: { isEnabled: false } })),
                    axios.get('/settings').catch(() => ({ data: { isCommunityEnabled: true, isRankingEnabled: true } })),
                    axios.get('/live-poll').catch(() => ({ data: { activePoll: null } }))
                ]);
                const pollsMap = pollRes.data?.pollsByCourt || {};
                const pollIsOpen = pollRes.data?.activePoll?.status === 'open' ||
                    Object.values(pollsMap).some((p) => p && p.status === 'open');
                if ((liveRes.data && liveRes.data.isEnabled) || pollIsOpen) {
                    setIsLiveEnabled(true);
                }
                if (settingsRes.data) {
                    setSiteSettings({
                        isCommunityEnabled: settingsRes.data.isCommunityEnabled !== false,
                        isRankingEnabled: settingsRes.data.isRankingEnabled !== false
                    });
                }
            } catch (error) {
                console.error("Error al verificar status:", error);
            }
        };
        fetchStatus();
    }, []);

    const closeMenu = () => setIsMenuOpen(false);

    const onInstallClick = async () => {
        if (installPrompt) {
            await handleInstall();
        } else if (isIOS) {
            setShowIOSGuide(true);
        }
        closeMenu();
    };

    const handleForceUpdate = async () => {
        try {
            if ('caches' in window) {
                const keys = await caches.keys();
                await Promise.all(keys.map(k => caches.delete(k)));
            }
            if ('serviceWorker' in navigator) {
                const registrations = await navigator.serviceWorker.getRegistrations();
                await Promise.all(registrations.map(r => {
                    const scriptUrl = r.active?.scriptURL || r.waiting?.scriptURL || r.installing?.scriptURL || '';
                    if (scriptUrl.endsWith('/sw-custom.js')) {
                        return r.update().catch(() => {});
                    }
                    return r.unregister();
                }));
            }
        } catch (e) {
            console.error("Error al limpiar caché:", e);
        }
        window.location.href = window.location.origin + window.location.pathname + '?v=' + Date.now();
    };

    return (
        <div className="min-h-screen flex flex-col w-full overflow-x-hidden">
            <IOSInstallModal isOpen={showIOSGuide} onClose={() => setShowIOSGuide(false)} />

            {/* Encabezado Principal */}
            <header className="bg-slate-950/65 backdrop-blur-xl border-b border-white/10 shadow-lg sticky top-0 z-50">
                <nav className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8">
                    <div className="flex items-center justify-between h-16 gap-3">
                        {/* Marca y Logo */}
                        <Link to="/" className="flex items-center gap-2.5 flex-shrink-0 group" onClick={closeMenu}>
                            <img
                                src="/logo.png"
                                alt="Red Padel LR"
                                className="w-10 h-10 rounded-full object-cover border border-emerald-500/50 shadow-md shadow-emerald-500/20 group-hover:scale-105 transition"
                            />
                            <div className="leading-tight">
                                <span className="block font-title font-extrabold text-base sm:text-xl tracking-wide bg-gradient-to-r from-emerald-400 via-teal-300 to-cyan-400 bg-clip-text text-transparent whitespace-nowrap">
                                    RED PADEL LR
                                </span>
                                <span className="block text-[10px] font-semibold text-slate-400 tracking-wider uppercase whitespace-nowrap">
                                    Grupo Padel Chilecito
                                </span>
                            </div>
                        </Link>

                        {/* Menú de escritorio */}
                        <div className="hidden lg:flex items-center justify-center flex-1 space-x-1 xl:space-x-2">
                            {isLiveEnabled && <NavItem to="/live" icon="fas fa-video text-red-500">En Vivo</NavItem>}
                            <NavItem to="/" icon="fas fa-home">Inicio</NavItem>
                            <NavItem to="/tournaments" icon="fas fa-trophy">Torneos</NavItem>
                            {siteSettings.isCommunityEnabled && <NavItem to="/community" icon="fas fa-users">Comunidad</NavItem>}
                            <NavItem to="/gallery" icon="fas fa-images">Galería</NavItem>
                            {siteSettings.isRankingEnabled && <NavItem to="/standings" icon="fas fa-star">Rankings</NavItem>}
                            <NavItem to="/profesores" icon="fas fa-chalkboard-teacher">Profesores</NavItem>
                            <NavItem to="/complejos" icon="fas fa-map-marked-alt">Complejos</NavItem>
                            <NavItem to="/contact" icon="fas fa-address-book">Contacto</NavItem>
                        </div>

                        {/* Botones de acción en escritorio */}
                        <div className="hidden lg:flex items-center gap-2.5 flex-shrink-0">
                            {canInstall && (
                                <button
                                    onClick={onInstallClick}
                                    className="bg-gradient-to-r from-cyan-500 to-emerald-500 text-slate-950 px-3 py-2 rounded-lg text-xs font-extrabold hover:opacity-90 transition shadow-md whitespace-nowrap flex items-center gap-1.5"
                                    title="Instalar aplicación en tu dispositivo"
                                >
                                    <i className="fas fa-download"></i>
                                    <span>Instalar App</span>
                                </button>
                            )}
                            {isAdmin() ? (
                                <>
                                    <NavLink to="/admin" className="bg-secondary text-slate-950 px-3.5 py-2 rounded-lg text-xs font-bold hover:bg-yellow-400 transition whitespace-nowrap">
                                        <i className="fas fa-user-shield mr-1.5"></i>Admin
                                    </NavLink>
                                    <button onClick={logout} className="bg-danger text-white px-3.5 py-2 rounded-lg text-xs font-bold hover:bg-red-600 transition">
                                        Salir
                                    </button>
                                </>
                            ) : (
                                <NavLink to="/login" className="bg-slate-800 hover:bg-slate-700 text-emerald-400 border border-emerald-500/40 px-3.5 py-2 rounded-lg text-xs font-bold transition whitespace-nowrap">
                                    <i className="fas fa-sign-in-alt mr-1.5"></i>Admin
                                </NavLink>
                            )}
                        </div>

                        {/* Controles rápidos en móviles */}
                        <div className="lg:hidden flex items-center gap-1.5">
                            {canInstall && (
                                <button
                                    onClick={onInstallClick}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-gradient-to-r from-emerald-500 to-cyan-500 text-slate-950 font-extrabold text-[11px] shadow"
                                    title="Instalar aplicación"
                                >
                                    <i className="fas fa-download text-[10px]"></i>
                                    <span>App</span>
                                </button>
                            )}
                            {isStandalone && (
                                <button
                                    onClick={handleForceUpdate}
                                    className="inline-flex items-center justify-center p-2 rounded-lg text-emerald-400 hover:text-emerald-300 bg-slate-800/80 border border-slate-700 text-xs"
                                    title="Actualizar aplicación"
                                >
                                    <i className="fas fa-sync-alt"></i>
                                </button>
                            )}
                            <button
                                onClick={() => setIsMenuOpen(!isMenuOpen)}
                                className="inline-flex items-center justify-center p-2 rounded-lg text-slate-300 hover:text-white bg-slate-800/80 border border-slate-700 focus:outline-none"
                                aria-label="Menú"
                            >
                                <i className={`fas ${isMenuOpen ? 'fa-times' : 'fa-bars'} text-lg`}></i>
                            </button>
                        </div>
                    </div>
                </nav>

                {/* Menú desplegable móvil organizado */}
                {isMenuOpen && (
                    <div className="lg:hidden p-4 space-y-3 bg-slate-950/85 backdrop-blur-xl border-t border-white/10 max-h-[82vh] overflow-y-auto">
                        <div className="grid grid-cols-2 gap-2">
                            {isLiveEnabled && <NavItem to="/live" icon="fas fa-video text-red-500" onClick={closeMenu}>En Vivo</NavItem>}
                            <NavItem to="/" icon="fas fa-home" onClick={closeMenu}>Inicio</NavItem>
                            <NavItem to="/tournaments" icon="fas fa-trophy" onClick={closeMenu}>Torneos</NavItem>
                            <NavItem to="/complejos" icon="fas fa-map-marked-alt" onClick={closeMenu}>Complejos</NavItem>
                            {siteSettings.isRankingEnabled && <NavItem to="/standings" icon="fas fa-star" onClick={closeMenu}>Rankings</NavItem>}
                            {siteSettings.isCommunityEnabled && <NavItem to="/community" icon="fas fa-users" onClick={closeMenu}>Comunidad</NavItem>}
                            <NavItem to="/gallery" icon="fas fa-images" onClick={closeMenu}>Galería</NavItem>
                            <NavItem to="/profesores" icon="fas fa-chalkboard-teacher" onClick={closeMenu}>Profesores</NavItem>
                            <NavItem to="/contact" icon="fas fa-address-book" onClick={closeMenu}>Contacto</NavItem>
                        </div>

                        <div className="border-t border-slate-800 pt-3 space-y-2">
                            <button
                                onClick={handleForceUpdate}
                                className="flex items-center justify-center gap-2 w-full py-2.5 px-3 rounded-xl text-xs font-semibold text-cyan-300 bg-slate-950 hover:bg-slate-800 border border-cyan-500/30 transition"
                            >
                                <i className="fas fa-sync-alt text-xs"></i>
                                <span>Buscar Actualizaciones</span>
                            </button>
                            {pushSupported && (
                                <button
                                    onClick={handleOpenPushPrompt}
                                    className="flex items-center justify-center gap-2 w-full py-2.5 px-3 rounded-xl text-xs font-semibold text-emerald-300 bg-slate-950 hover:bg-slate-800 border border-emerald-500/30 transition"
                                >
                                    <i className={`fas ${pushPermission === 'granted' ? 'fa-check-circle' : 'fa-bell'} text-xs`}></i>
                                    <span>{pushPermission === 'granted' ? 'Avisos Push Activos' : 'Activar Avisos Push'}</span>
                                </button>
                            )}
                            {canInstall && (
                                <button
                                    onClick={onInstallClick}
                                    className="flex items-center justify-center gap-2 w-full bg-gradient-to-r from-emerald-500 to-cyan-500 text-slate-950 px-4 py-2.5 rounded-xl font-extrabold text-xs shadow-lg"
                                >
                                    <i className="fas fa-mobile-alt"></i>
                                    <span>{isIOS ? 'Cómo Instalar en iPhone / iPad' : 'Instalar App en Celular'}</span>
                                </button>
                            )}
                            {isAdmin() ? (
                                <div className="grid grid-cols-2 gap-2">
                                    <NavLink to="/admin" onClick={closeMenu} className="text-center bg-secondary text-slate-950 px-3 py-2.5 rounded-xl text-xs font-bold hover:bg-yellow-400 transition">
                                        <i className="fas fa-user-shield mr-1"></i> Panel Admin
                                    </NavLink>
                                    <button onClick={() => { logout(); closeMenu(); }} className="text-center bg-danger text-white px-3 py-2.5 rounded-xl text-xs font-bold hover:bg-red-600 transition">
                                        Salir
                                    </button>
                                </div>
                            ) : (
                                <NavLink to="/login" onClick={closeMenu} className="block text-center w-full bg-slate-800 text-emerald-400 border border-emerald-500/40 px-4 py-2.5 rounded-xl text-xs font-bold hover:bg-slate-700 transition">
                                    <i className="fas fa-sign-in-alt mr-1.5"></i> Acceso Administrador
                                </NavLink>
                            )}
                        </div>
                    </div>
                )}
            </header>

            {/* Contenido principal */}
            <main className="flex-1 content px-3 py-5 sm:p-8 max-w-7xl w-full min-w-0 overflow-x-hidden mx-auto">
                <Suspense fallback={<PageLoader />}>
                    <Routes>
                        <Route path="/live" element={<LivePage />} />
                        <Route path="/encuesta" element={<EncuestaRedirect />} />
                        <Route path="/" element={<Home />} />
                        <Route path="/tournaments" element={<Tournament />} />
                        <Route path="/tournaments/:id" element={<TournamentPublicView />} />
                        <Route path="/gallery" element={<Gallery />} />
                        <Route path="/standings" element={siteSettings.isRankingEnabled ? <Standings /> : <DisabledSection title="Rankings" />} />
                        <Route path="/contact" element={<Contact />} />
                        <Route path="/community" element={siteSettings.isCommunityEnabled ? <CommunityPage /> : <DisabledSection title="Comunidad" />} />
                        <Route path="/profesores" element={<ProfessorsPage />} />
                        <Route path="/complejos" element={<ComplexesPage />} />
                    </Routes>
                </Suspense>
            </main>

            {/* Pie de Página Institucional */}
            <footer className="bg-slate-950/60 backdrop-blur-xl border-t border-white/10 mt-8 pb-20 lg:pb-8">
                <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-7">
                    <div className="flex flex-col sm:flex-row items-center justify-between gap-4 text-center sm:text-left">
                        <div className="flex flex-col sm:flex-row items-center gap-3.5">
                            <img
                                src="/logo.png"
                                alt="Red Padel LR"
                                className="w-11 h-11 rounded-full object-cover border border-emerald-500/40 shadow-md"
                            />
                            <div>
                                <p className="font-title font-extrabold text-base bg-gradient-to-r from-emerald-400 to-cyan-400 bg-clip-text text-transparent">
                                    RED PADEL LR
                                </p>
                                <p className="text-xs text-slate-300 font-medium">
                                    Una plataforma del <strong className="text-emerald-400">Grupo Padel Chilecito</strong>
                                </p>
                            </div>
                        </div>

                        <div className="text-[11px] text-slate-400 sm:text-right space-y-1.5">
                            <p>© {new Date().getFullYear()} Red Padel LR — Todos los derechos reservados.</p>
                            <div className="flex items-center justify-center sm:justify-end gap-3">
                                <span className="text-slate-500">La Rioja, Argentina</span>
                                {pushSupported && (
                                    <button
                                        type="button"
                                        onClick={handleOpenPushPrompt}
                                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-[11px] font-semibold text-emerald-300 transition"
                                    >
                                        <i className={`fas ${pushPermission === 'granted' ? 'fa-check-circle' : 'fa-bell'} text-[10px]`}></i>
                                        <span>{pushPermission === 'granted' ? 'Avisos Activos' : 'Activar Avisos'}</span>
                                    </button>
                                )}
                            </div>
                        </div>
                    </div>
                </div>
            </footer>

            {/* Barra de acceso rápido en celulares */}
            <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-slate-950/75 backdrop-blur-xl border-t border-white/10 flex items-center justify-around h-14 px-2 pb-[env(safe-area-inset-bottom)]">
                <MobileBottomTab to="/" icon="fas fa-home" label="Inicio" />
                <MobileBottomTab to="/tournaments" icon="fas fa-trophy" label="Torneos" />
                <MobileBottomTab to="/complejos" icon="fas fa-map-marked-alt" label="Complejos" />
                {isLiveEnabled ? (
                    <MobileBottomTab to="/live" icon="fas fa-video text-red-500" label="En Vivo" />
                ) : (
                    <MobileBottomTab to="/standings" icon="fas fa-star" label="Rankings" />
                )}
            </nav>

            <NotificationManager />
        </div>
    );
};

class ErrorBoundary extends React.Component {
    constructor(props) {
        super(props);
        this.state = { hasError: false };
    }

    static getDerivedStateFromError() {
        return { hasError: true };
    }

    componentDidCatch(error, errorInfo) {
        console.error('ErrorBoundary capturó un error:', error, errorInfo);
    }

    render() {
        if (this.state.hasError) {
            return (
                <div className="min-h-screen flex items-center justify-center p-6 bg-slate-950 text-white">
                    <div className="glass-modal max-w-md w-full p-7 rounded-2xl text-center space-y-4">
                        <div className="w-14 h-14 mx-auto rounded-full bg-red-500/20 border border-red-500/40 flex items-center justify-center text-red-400 text-2xl">
                            <i className="fas fa-exclamation-triangle"></i>
                        </div>
                        <h2 className="text-xl font-extrabold">Ocurrió un problema inesperado</h2>
                        <p className="text-sm text-slate-300">
                            No te preocupes, los datos están seguros. Podés recargar la pantalla para continuar normalmente.
                        </p>
                        <div className="flex gap-3 pt-2">
                            <button
                                type="button"
                                onClick={() => {
                                    this.setState({ hasError: false });
                                    window.location.href = '/';
                                }}
                                className="flex-1 py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-sm transition"
                            >
                                Ir al Inicio
                            </button>
                            <button
                                type="button"
                                onClick={() => window.location.reload()}
                                className="flex-1 py-2.5 px-4 rounded-xl bg-gradient-to-r from-emerald-500 to-cyan-500 text-slate-950 font-extrabold text-sm transition"
                            >
                                Recargar
                            </button>
                        </div>
                    </div>
                </div>
            );
        }
        return this.props.children;
    }
}

function AppRoutesAndShell() {
    const location = useLocation();
    const isOverlayRoute = location.pathname === '/overlay-encuesta';

    useEffect(() => {
        if (!isOverlayRoute) {
            wakeUpServer();
        }
    }, [isOverlayRoute]);

    return (
        <>
            <Suspense fallback={isOverlayRoute ? null : <PageLoader />}>
                <Routes>
                    <Route path="/overlay-encuesta" element={<LivePollOverlayPage />} />
                    <Route path="/login" element={<LoginPage />} />
                    <Route path="/operate" element={<OperatorPage />} />
                    <Route path="/admin/*" element={<ProtectedRoute><Admin /></ProtectedRoute>} />
                    <Route path="/operator/encuesta" element={<OperatorOrAdminRoute><OperatorPollView /></OperatorOrAdminRoute>} />
                    <Route path="/operator/tournament/:tournamentId" element={<OperatorRoute><OperatorTournamentView /></OperatorRoute>} />
                    <Route path="/*" element={<PublicLayout />} />
                </Routes>
            </Suspense>
            {!isOverlayRoute && <ServerWakeupBanner />}
            {!isOverlayRoute && <AutoUpdater />}
            {!isOverlayRoute && <Analytics />}
        </>
    );
}

function App() {
    return (
        <ErrorBoundary>
            <AuthProvider>
                <Router>
                    <AppRoutesAndShell />
                </Router>
            </AuthProvider>
        </ErrorBoundary>
    );
}

export default App;
