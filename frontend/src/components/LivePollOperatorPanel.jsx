import React, { useState, useEffect, useCallback, useMemo } from 'react';
import axios from 'axios';
import QRCode from 'qrcode';
import { useLivePoll, DEFAULT_COURTS } from '../hooks/useLivePoll';
import LivePollOverlayCard from './LivePollOverlayCard';

const DEFAULT_QUESTION = '¿Quién crees que es el jugador del partido?';

const EMPTY_DRAFT = () => ({
    question: DEFAULT_QUESTION,
    matchLabel: '',
    players: ['', '', '', '']
});

const formatTime = (isoString) => {
    if (!isoString) return '—';
    try {
        return new Date(isoString).toLocaleTimeString('es-AR', {
            hour: '2-digit',
            minute: '2-digit'
        });
    } catch {
        return '—';
    }
};

const buildOverlayUrl = (origin, courtId, obsPos) => {
    const params = new URLSearchParams();
    if (courtId && courtId !== 'cancha-1') {
        params.set('cancha', courtId);
    }
    if (obsPos && obsPos !== 'bl') {
        params.set('pos', obsPos);
    }
    const qs = params.toString();
    return qs ? `${origin}/overlay-encuesta?${qs}` : `${origin}/overlay-encuesta`;
};

const buildPublicVoteUrl = (origin, courtId) => {
    if (courtId && courtId !== 'cancha-1') {
        return `${origin}/live?tab=encuesta&cancha=${encodeURIComponent(courtId)}`;
    }
    return `${origin}/live?tab=encuesta`;
};

const buildShortQrUrl = (origin, courtId) => {
    if (courtId && courtId !== 'cancha-1') {
        return `${origin}/encuesta?cancha=${encodeURIComponent(courtId)}`;
    }
    return `${origin}/encuesta`;
};

const getCourtStatusLabel = (poll) => {
    if (!poll) return { text: 'Libre', tone: 'text-gray-400', dot: 'bg-gray-500' };
    if (poll.showOverlay && poll.status === 'open') {
        return { text: 'En vivo OBS', tone: 'text-lime-400', dot: 'bg-lime-400 animate-pulse' };
    }
    if (poll.showOverlay) {
        return { text: 'En OBS', tone: 'text-cyan-300', dot: 'bg-cyan-400' };
    }
    if (poll.status === 'open') {
        return { text: 'Abierta', tone: 'text-emerald-400', dot: 'bg-emerald-400' };
    }
    if (poll.status === 'closed') {
        return { text: 'Pausada', tone: 'text-amber-300', dot: 'bg-amber-400' };
    }
    return { text: 'Borrador', tone: 'text-slate-300', dot: 'bg-slate-400' };
};

function LivePollOperatorPanel() {
    const [selectedCourtId, setSelectedCourtId] = useState('cancha-1');
    const [viewMode, setViewMode] = useState('single'); // 'single' | 'dual'
    const [historyFilterCourt, setHistoryFilterCourt] = useState('all');

    const {
        courts: rawCourts,
        pollsByCourt,
        dailyHistory,
        loading,
        isConnected,
        refresh,
        setPollState
    } = useLivePoll({ courtId: selectedCourtId });

    const courts = rawCourts && rawCourts.length > 0 ? rawCourts : DEFAULT_COURTS;
    const selectedCourtMeta = useMemo(
        () => courts.find((c) => c.id === selectedCourtId) || courts[0] || DEFAULT_COURTS[0],
        [courts, selectedCourtId]
    );
    const activePoll = pollsByCourt?.[selectedCourtId] || null;

    // Borradores independientes por cancha (al cambiar de cancha no se pierden nombres escritos)
    const [draftsByCourt, setDraftsByCourt] = useState({
        'cancha-1': EMPTY_DRAFT(),
        'cancha-2': EMPTY_DRAFT()
    });
    const currentDraft = draftsByCourt[selectedCourtId] || EMPTY_DRAFT();

    // En vista doble, controlar qué canchas muestran formulario "Nueva encuesta" sobre una existente
    const [showNewFormInDual, setShowNewFormInDual] = useState({});

    // Edición rápida de encuesta activa
    const [editingCourtId, setEditingCourtId] = useState(null);
    const [editQuestion, setEditQuestion] = useState('');
    const [editMatchLabel, setEditMatchLabel] = useState('');
    const [editPlayers, setEditPlayers] = useState(['', '', '', '']);

    // Renombrar cancha activa
    const [renamingCourtId, setRenamingCourtId] = useState(null);
    const [renameValue, setRenameValue] = useState('');

    // Posición de OBS & QR por cancha seleccionada
    const [obsPos, setObsPos] = useState('bl');
    const [qrDataUrl, setQrDataUrl] = useState('');
    const [qrModalCourtId, setQrModalCourtId] = useState(null);

    // Desempate manual por cancha
    const [tieBreakByCourt, setTieBreakByCourt] = useState({});

    // Feedback / estado de acciones (slot fijo h-12)
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState('');
    const [feedback, setFeedback] = useState('');
    const [copiedTarget, setCopiedTarget] = useState('');

    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const publicVoteUrl = buildPublicVoteUrl(origin, selectedCourtId);
    const overlayUrl = buildOverlayUrl(origin, selectedCourtId, obsPos);

    const modalCourtId = qrModalCourtId || selectedCourtId;
    const modalCourtMeta = courts.find((c) => c.id === modalCourtId) || selectedCourtMeta;
    const modalShortUrl = buildShortQrUrl(origin, modalCourtId);

    useEffect(() => {
        if (!courts.some((c) => c.id === selectedCourtId)) {
            setSelectedCourtId(courts[0]?.id || 'cancha-1');
        }
    }, [courts, selectedCourtId]);

    useEffect(() => {
        let active = true;
        if (!modalShortUrl) return;
        QRCode.toDataURL(modalShortUrl, {
            width: 440,
            margin: 2,
            errorCorrectionLevel: 'L',
            color: { dark: '#000000', light: '#ffffff' }
        })
            .then((url) => {
                if (active) setQrDataUrl(url);
            })
            .catch(() => {});
        return () => { active = false; };
    }, [modalShortUrl]);

    const showSuccess = useCallback((msg) => {
        setError('');
        setFeedback(msg);
        setTimeout(() => setFeedback(''), 3500);
    }, []);

    const updateDraft = (courtId, patch) => {
        setDraftsByCourt((prev) => {
            const base = prev[courtId] || EMPTY_DRAFT();
            return {
                ...prev,
                [courtId]: { ...base, ...patch }
            };
        });
    };

    const updateDraftPlayer = (courtId, index, value) => {
        setDraftsByCourt((prev) => {
            const base = prev[courtId] || EMPTY_DRAFT();
            const nextPlayers = base.players.map((p, i) => (i === index ? value : p));
            return {
                ...prev,
                [courtId]: { ...base, players: nextPlayers }
            };
        });
    };

    const handleCopy = async (text, key) => {
        try {
            await navigator.clipboard.writeText(text);
            setCopiedTarget(key);
            setTimeout(() => setCopiedTarget(''), 2000);
        } catch {
            setError('No se pudo copiar automáticamente al portapapeles.');
        }
    };

    const handleCreatePoll = async (courtId, autoOpen = false) => {
        setError('');
        const draft = draftsByCourt[courtId] || EMPTY_DRAFT();
        const existingPoll = pollsByCourt?.[courtId];
        const courtMeta = courts.find((c) => c.id === courtId) || { name: courtId };

        const cleanPlayers = draft.players.map((p) => p.trim());
        if (cleanPlayers.some((p) => !p)) {
            setError(`Completa los 4 nombres de jugadores para ${courtMeta.name}.`);
            return;
        }
        if (existingPoll && !window.confirm(`Ya hay una encuesta activa en ${courtMeta.name}. ¿Reemplazarla con estos 4 jugadores?`)) {
            return;
        }

        setSubmitting(true);
        try {
            const res = await axios.post('/live-poll/create', {
                courtId,
                question: draft.question.trim() || DEFAULT_QUESTION,
                matchLabel: draft.matchLabel.trim(),
                players: cleanPlayers,
                autoOpen,
                showOverlay: false
            });
            if (res.data?.state) setPollState(res.data.state);
            updateDraft(courtId, EMPTY_DRAFT());
            setShowNewFormInDual((prev) => ({ ...prev, [courtId]: false }));
            setEditingCourtId(null);
            showSuccess(
                autoOpen
                    ? `Encuesta creada y abierta en ${courtMeta.name}. El overlay OBS permanece apagado hasta que lo enciendas.`
                    : `Encuesta cargada en ${courtMeta.name} (votación y OBS apagados).`
            );
        } catch (err) {
            setError(err.response?.data?.error || 'Error al crear la encuesta.');
        } finally {
            setSubmitting(false);
        }
    };

    const handleControlUpdate = async (courtId, patch, successMsg) => {
        const targetPoll = pollsByCourt?.[courtId];
        if (!targetPoll) return;
        setError('');
        setSubmitting(true);
        try {
            const res = await axios.put('/live-poll/control', {
                courtId,
                ...patch
            });
            if (res.data?.state) setPollState(res.data.state);
            if (successMsg) showSuccess(successMsg);
        } catch (err) {
            setError(err.response?.data?.error || 'No se pudo actualizar el control en vivo.');
        } finally {
            setSubmitting(false);
        }
    };

    const handleOpenEditActive = (courtId) => {
        const targetPoll = pollsByCourt?.[courtId];
        if (!targetPoll) return;
        setEditQuestion(targetPoll.question || DEFAULT_QUESTION);
        setEditMatchLabel(targetPoll.matchLabel || '');
        const labels = (targetPoll.options || []).map((o) => o.label || '');
        while (labels.length < 4) labels.push('');
        setEditPlayers(labels.slice(0, 4));
        setEditingCourtId(courtId);
    };

    const handleSaveEditActive = async (e, courtId) => {
        e.preventDefault();
        if (editPlayers.some((p) => !p.trim())) {
            setError('Los 4 nombres de jugadores son obligatorios.');
            return;
        }
        await handleControlUpdate(
            courtId,
            {
                question: editQuestion.trim() || DEFAULT_QUESTION,
                matchLabel: editMatchLabel.trim(),
                playerLabels: editPlayers.map((p) => p.trim())
            },
            'Datos de la encuesta actualizados en tiempo real.'
        );
        setEditingCourtId(null);
    };

    const handleFinalize = async (courtId, forcedWinnerId = null) => {
        const targetPoll = pollsByCourt?.[courtId];
        if (!targetPoll) return;
        setError('');
        setSubmitting(true);
        try {
            const res = await axios.post('/live-poll/finalize', {
                courtId,
                ...(forcedWinnerId ? { winnerOptionId: forcedWinnerId } : {})
            });
            if (res.data?.state) setPollState(res.data.state);
            setTieBreakByCourt((prev) => {
                const copy = { ...prev };
                delete copy[courtId];
                return copy;
            });
            if (editingCourtId === courtId) setEditingCourtId(null);
            showSuccess(res.data?.message || 'Encuesta finalizada y ganador guardado en el historial del día.');
        } catch (err) {
            if (err.response?.status === 409 && err.response?.data?.requiresTieBreak) {
                if (err.response.data.state) setPollState(err.response.data.state);
                const tied = err.response.data.tiedOptions || [];
                setTieBreakByCourt((prev) => ({
                    ...prev,
                    [courtId]: {
                        options: tied,
                        selectedId: tied[0]?.id || ''
                    }
                }));
            } else {
                setError(err.response?.data?.error || 'No se pudo finalizar la encuesta.');
            }
        } finally {
            setSubmitting(false);
        }
    };

    const handleAddCourt = async () => {
        setError('');
        setSubmitting(true);
        try {
            const res = await axios.post('/live-poll/courts', {});
            if (res.data?.state) setPollState(res.data.state);
            if (res.data?.courtId) {
                setSelectedCourtId(res.data.courtId);
            }
            showSuccess(res.data?.message || 'Nueva cancha agregada.');
        } catch (err) {
            setError(err.response?.data?.error || 'No se pudo agregar otra cancha.');
        } finally {
            setSubmitting(false);
        }
    };

    const handleSaveRenameCourt = async (e) => {
        e.preventDefault();
        if (!renamingCourtId || !renameValue.trim()) return;
        setError('');
        setSubmitting(true);
        try {
            const res = await axios.post('/live-poll/courts', {
                courtId: renamingCourtId,
                name: renameValue.trim()
            });
            if (res.data?.state) setPollState(res.data.state);
            setRenamingCourtId(null);
            setRenameValue('');
            showSuccess('Nombre de cancha actualizado.');
        } catch (err) {
            setError(err.response?.data?.error || 'No se pudo renombrar la cancha.');
        } finally {
            setSubmitting(false);
        }
    };

    const handleDeleteExtraCourt = async (court) => {
        if (court.id === 'cancha-1' || court.id === 'cancha-2') return;
        if (!window.confirm(`¿Eliminar ${court.name}? Si tiene una encuesta abierta se perderá.`)) return;
        setError('');
        setSubmitting(true);
        try {
            const res = await axios.delete(`/live-poll/courts/${encodeURIComponent(court.id)}`);
            if (res.data?.state) setPollState(res.data.state);
            setSelectedCourtId('cancha-1');
            showSuccess(`${court.name} eliminada.`);
        } catch (err) {
            setError(err.response?.data?.error || 'No se pudo eliminar la cancha.');
        } finally {
            setSubmitting(false);
        }
    };

    const handleClearHistory = async () => {
        if (!window.confirm('¿Limpiar todo el historial de "Ganadores del Día"? Esta acción no se puede deshacer.')) {
            return;
        }
        setError('');
        setSubmitting(true);
        try {
            const res = await axios.delete('/live-poll/history');
            if (res.data?.state) setPollState(res.data.state);
            showSuccess('Historial del día limpiado correctamente.');
        } catch (err) {
            setError(err.response?.data?.error || 'No se pudo limpiar el historial.');
        } finally {
            setSubmitting(false);
        }
    };

    const handleDownloadQr = () => {
        if (!qrDataUrl) return;
        const link = document.createElement('a');
        link.href = qrDataUrl;
        link.download = `qr-encuesta-${modalCourtId}.png`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    };

    const filteredHistory = useMemo(() => {
        if (historyFilterCourt === 'all') return dailyHistory;
        return dailyHistory.filter((item) => (item.courtId || 'cancha-1') === historyFilterCourt);
    }, [dailyHistory, historyFilterCourt]);

    if (loading) {
        return (
            <div className="flex justify-center items-center py-14">
                <div className="loading-spinner"></div>
            </div>
        );
    }

    const renderTieBreakBox = (courtId) => {
        const tb = tieBreakByCourt[courtId];
        if (!tb || !Array.isArray(tb.options) || tb.options.length < 2) return null;
        return (
            <div className="bg-amber-950/60 border border-amber-500/60 rounded-xl p-4 space-y-3">
                <div>
                    <h4 className="text-sm font-extrabold text-amber-300 flex items-center gap-2">
                        <i className="fas fa-balance-scale"></i>
                        <span>Empate detectado — Selecciona el Ganador Oficial</span>
                    </h4>
                    <p className="text-xs text-amber-100/80 mt-0.5">
                        La votación ya quedó cerrada. Elegí quién se guarda como ganador del partido en el historial del día:
                    </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {tb.options.map((opt) => (
                        <button
                            key={opt.id}
                            type="button"
                            onClick={() =>
                                setTieBreakByCourt((prev) => ({
                                    ...prev,
                                    [courtId]: { ...prev[courtId], selectedId: opt.id }
                                }))
                            }
                            className={`p-3 rounded-xl border text-left text-sm font-bold transition flex items-center justify-between ${
                                tb.selectedId === opt.id
                                    ? 'bg-amber-400 text-slate-950 border-amber-200'
                                    : 'bg-gray-900 text-white border-gray-700 hover:border-amber-400/50'
                            }`}
                        >
                            <span className="truncate">{opt.label}</span>
                            <span className="text-xs tabular-nums ml-2">{opt.votes} votos</span>
                        </button>
                    ))}
                </div>
                <div className="flex justify-end gap-2">
                    <button
                        type="button"
                        onClick={() =>
                            setTieBreakByCourt((prev) => {
                                const copy = { ...prev };
                                delete copy[courtId];
                                return copy;
                            })
                        }
                        className="px-3 py-2 rounded-lg bg-gray-800 text-gray-300 text-xs font-semibold"
                    >
                        Cancelar
                    </button>
                    <button
                        type="button"
                        disabled={!tb.selectedId || submitting}
                        onClick={() => handleFinalize(courtId, tb.selectedId)}
                        className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold"
                    >
                        Confirmar y Guardar Ganador
                    </button>
                </div>
            </div>
        );
    };

    const renderControlButtons = (courtId, poll, courtName, compact = false) => {
        const hasPoll = Boolean(poll);
        const isOpen = poll?.status === 'open';
        const showOverlay = Boolean(poll?.showOverlay);
        const showResults = Boolean(poll?.showResults);
        const disabled = submitting || !hasPoll;

        return (
            <div className={`grid grid-cols-1 ${compact ? 'sm:grid-cols-2 gap-2.5' : 'sm:grid-cols-2 gap-3'} ${!hasPoll ? 'opacity-55' : ''}`}>
                {/* 1. INICIAR / ABIERTA */}
                <button
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                        handleControlUpdate(
                            courtId,
                            { status: isOpen ? 'closed' : 'open' },
                            isOpen
                                ? `Votación pausada en ${courtName}.`
                                : `¡Votación ABIERTA en ${courtName}!`
                        )
                    }
                    className={`${compact ? 'min-h-[46px] px-3 py-2 text-xs' : 'min-h-[54px] px-4 py-3 text-sm'} rounded-xl font-bold transition flex items-center justify-between border disabled:cursor-not-allowed ${
                        isOpen
                            ? 'bg-emerald-600 hover:bg-emerald-500 text-white border-emerald-400 shadow-lg shadow-emerald-600/20'
                            : 'bg-gray-900 hover:bg-gray-700 text-emerald-300 border-emerald-500/40'
                    }`}
                >
                    <span className="flex items-center gap-2 min-w-0">
                        <i className={`fas ${isOpen ? 'fa-lock-open' : 'fa-play'} flex-shrink-0`}></i>
                        <span className="truncate">{isOpen ? 'ABIERTA (Pausar)' : 'INICIAR / ABIERTA'}</span>
                    </span>
                    <span className="text-[11px] font-extrabold opacity-90 ml-2 flex-shrink-0">
                        {!hasPoll ? 'SIN DATOS' : isOpen ? 'ON' : poll.status === 'closed' ? 'PAUSADA' : 'BORRADOR'}
                    </span>
                </button>

                {/* 2. MOSTRAR EN VIVO (Overlay ON/OFF) */}
                <button
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                        handleControlUpdate(
                            courtId,
                            { showOverlay: !showOverlay },
                            !showOverlay
                                ? `Gráfica activada en OBS (${courtName}).`
                                : `Gráfica ocultada del overlay OBS (${courtName}).`
                        )
                    }
                    className={`${compact ? 'min-h-[46px] px-3 py-2 text-xs' : 'min-h-[54px] px-4 py-3 text-sm'} rounded-xl font-bold transition flex items-center justify-between border disabled:cursor-not-allowed ${
                        showOverlay
                            ? 'bg-cyan-600 hover:bg-cyan-500 text-white border-cyan-300 shadow-lg shadow-cyan-600/25'
                            : 'bg-gray-900 hover:bg-gray-700 text-cyan-300 border-cyan-500/40'
                    }`}
                >
                    <span className="flex items-center gap-2 min-w-0">
                        <i className={`fas ${showOverlay ? 'fa-eye' : 'fa-eye-slash'} flex-shrink-0`}></i>
                        <span className="truncate">MOSTRAR EN VIVO (OBS)</span>
                    </span>
                    <span className="text-[11px] font-extrabold ml-2 flex-shrink-0">
                        {showOverlay ? 'ON' : 'OFF'}
                    </span>
                </button>

                {/* 3. MOSTRAR RESULTADOS */}
                <button
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                        handleControlUpdate(
                            courtId,
                            { showResults: !showResults, showOverlay: !showResults ? true : showOverlay },
                            !showResults
                                ? `Modo Resultados activado en ${courtName}.`
                                : `Vista de votación restaurada en ${courtName}.`
                        )
                    }
                    className={`${compact ? 'min-h-[46px] px-3 py-2 text-xs' : 'min-h-[54px] px-4 py-3 text-sm'} rounded-xl font-bold transition flex items-center justify-between border disabled:cursor-not-allowed ${
                        showResults
                            ? 'bg-amber-500 hover:bg-amber-400 text-slate-950 border-amber-300 shadow-lg shadow-amber-500/20'
                            : 'bg-gray-900 hover:bg-gray-700 text-amber-300 border-amber-500/40'
                    }`}
                >
                    <span className="flex items-center gap-2 min-w-0">
                        <i className="fas fa-trophy flex-shrink-0"></i>
                        <span className="truncate">MOSTRAR RESULTADOS</span>
                    </span>
                    <span className="text-[11px] font-extrabold ml-2 flex-shrink-0">
                        {showResults ? 'ON' : 'OFF'}
                    </span>
                </button>

                {/* 4. FINALIZAR Y GUARDAR GANADOR */}
                <button
                    type="button"
                    disabled={disabled}
                    onClick={() => handleFinalize(courtId)}
                    className={`${compact ? 'min-h-[46px] px-3 py-2 text-xs' : 'min-h-[54px] px-4 py-3 text-sm'} rounded-xl font-bold transition flex items-center justify-between bg-rose-600 hover:bg-rose-500 text-white border border-rose-400 shadow-lg shadow-rose-600/20 disabled:cursor-not-allowed`}
                >
                    <span className="flex items-center gap-2 min-w-0">
                        <i className="fas fa-flag-checkered flex-shrink-0"></i>
                        <span className="truncate">FINALIZAR Y GUARDAR</span>
                    </span>
                    <i className="fas fa-arrow-right text-xs ml-2 flex-shrink-0"></i>
                </button>
            </div>
        );
    };

    const renderCreateFormForCourt = (courtId, courtName, hasActive, compact = false) => {
        const draft = draftsByCourt[courtId] || EMPTY_DRAFT();
        return (
            <div className={compact ? 'space-y-3 pt-2 border-t border-gray-700' : 'bg-gray-800 border border-gray-700 rounded-2xl p-4 sm:p-6 shadow-xl space-y-4'}>
                <div className="flex items-center justify-between gap-2">
                    <h3 className={`${compact ? 'text-sm' : 'text-lg'} font-bold text-white flex items-center gap-2`}>
                        <i className="fas fa-plus-circle text-lime-400"></i>
                        <span>{hasActive ? `Nueva Encuesta (${courtName})` : `Crear Encuesta en ${courtName}`}</span>
                    </h3>
                    {compact && hasActive && (
                        <button
                            type="button"
                            onClick={() => setShowNewFormInDual((prev) => ({ ...prev, [courtId]: false }))}
                            className="text-xs text-gray-400 hover:text-white px-2 py-1"
                        >
                            Cancelar
                        </button>
                    )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                        <label className="block text-xs font-semibold text-gray-400 mb-1">
                            Pregunta de la encuesta
                        </label>
                        <input
                            type="text"
                            value={draft.question}
                            onChange={(e) => updateDraft(courtId, { question: e.target.value })}
                            placeholder={DEFAULT_QUESTION}
                            className="w-full px-3 py-2 bg-gray-900 border border-gray-700 rounded-xl text-sm text-white focus:outline-none focus:ring-2 focus:ring-lime-500"
                        />
                    </div>
                    <div>
                        <label className="block text-xs font-semibold text-gray-400 mb-1">
                            Etiqueta de partido (opcional)
                        </label>
                        <input
                            type="text"
                            value={draft.matchLabel}
                            onChange={(e) => updateDraft(courtId, { matchLabel: e.target.value })}
                            placeholder={`Ej: Semifinal 5ta · ${courtName}`}
                            className="w-full px-3 py-2 bg-gray-900 border border-gray-700 rounded-xl text-sm text-white focus:outline-none focus:ring-2 focus:ring-lime-500"
                        />
                    </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {draft.players.map((val, idx) => (
                        <div key={idx}>
                            <label className="block text-xs font-semibold text-gray-400 mb-1">
                                Jugador {idx + 1} *
                            </label>
                            <input
                                type="text"
                                value={val}
                                onChange={(e) => updateDraftPlayer(courtId, idx, e.target.value)}
                                placeholder={`Ej: ${idx + 1}- ${['Juan Perez', 'Axel Paez', 'Lucas Gómez', 'Matías Díaz'][idx]}`}
                                className="w-full px-3 py-2 bg-gray-900 border border-gray-700 rounded-xl text-sm text-white focus:outline-none focus:ring-2 focus:ring-lime-500"
                            />
                        </div>
                    ))}
                </div>

                <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
                    <button
                        type="button"
                        disabled={submitting}
                        onClick={() => handleCreatePoll(courtId, false)}
                        className="flex-1 py-2.5 px-3 rounded-xl bg-gray-700 hover:bg-gray-600 text-white font-bold text-xs sm:text-sm transition"
                    >
                        Cargar como Borrador
                    </button>
                    <button
                        type="button"
                        disabled={submitting}
                        onClick={() => handleCreatePoll(courtId, true)}
                        className="flex-1 py-2.5 px-3 rounded-xl bg-gradient-to-r from-lime-500 to-emerald-500 hover:opacity-95 text-slate-950 font-extrabold text-xs sm:text-sm transition shadow-lg"
                    >
                        Crear y Abrir Votación (OBS Apagado)
                    </button>
                </div>
            </div>
        );
    };

    const renderDailyHistory = () => (
        <div className="bg-gray-800 border border-gray-700 rounded-2xl p-4 sm:p-5 shadow-xl space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-700 pb-3">
                <div>
                    <h3 className="text-base font-bold text-white flex items-center gap-2">
                        <i className="fas fa-medal text-amber-400"></i>
                        <span>Ganadores del Día</span>
                    </h3>
                    <p className="text-xs text-gray-400">
                        {dailyHistory.length} {dailyHistory.length === 1 ? 'partido guardado hoy' : 'partidos guardados hoy'}
                    </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    {dailyHistory.length > 0 && courts.length > 1 && (
                        <select
                            value={historyFilterCourt}
                            onChange={(e) => setHistoryFilterCourt(e.target.value)}
                            className="bg-gray-900 border border-gray-600 text-gray-200 text-xs rounded-lg px-2.5 py-1.5 focus:outline-none"
                        >
                            <option value="all">Todas las canchas</option>
                            {courts.map((c) => (
                                <option key={c.id} value={c.id}>{c.name}</option>
                            ))}
                        </select>
                    )}

                    {dailyHistory.length > 0 && (
                        <button
                            type="button"
                            disabled={submitting}
                            onClick={handleClearHistory}
                            className="px-3 py-1.5 rounded-lg bg-red-900/60 hover:bg-red-800 text-red-200 border border-red-600/50 text-xs font-bold transition"
                        >
                            Limpiar historial del día
                        </button>
                    )}
                </div>
            </div>

            {filteredHistory.length === 0 ? (
                <p className="text-xs text-gray-400 text-center py-6">
                    Todavía no hay ganadores guardados{historyFilterCourt !== 'all' ? ' en esta cancha' : ' en la jornada de hoy'}.
                </p>
            ) : (
                <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
                    {filteredHistory.map((item) => (
                        <div key={item.id} className="bg-gray-900/80 border border-gray-700 rounded-xl p-3 space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                                <span className="font-bold text-amber-300 text-sm flex items-center gap-1.5 truncate">
                                    <i className="fas fa-trophy text-xs"></i>
                                    {item.winnerLabel}
                                </span>
                                <span className="text-xs text-gray-400 tabular-nums flex-shrink-0">
                                    {formatTime(item.finishedAt)} · {item.winnerVotes}/{item.totalVotes} votos
                                </span>
                            </div>
                            <p className="text-xs text-gray-300 truncate">
                                <span className="text-cyan-300 font-semibold">{item.courtName || 'Cancha 1'}</span>
                                {' · '}
                                {item.matchLabel ? `${item.matchLabel} · ` : ''}{item.question}
                            </p>
                            {Array.isArray(item.optionsSnapshot) && item.optionsSnapshot.length > 0 && (
                                <div className="text-[11px] text-gray-400 flex flex-wrap gap-x-3 gap-y-1 pt-1 tabular-nums">
                                    {item.optionsSnapshot.map((opt) => (
                                        <span key={opt.id} className={opt.id === item.winnerOptionId ? 'text-lime-300 font-semibold' : ''}>
                                            {opt.label}: {opt.votes} ({opt.percentage}%)
                                        </span>
                                    ))}
                                </div>
                            )}
                        </div>
                    ))}
                </div>
            )}
        </div>
    );

    return (
        <div className="space-y-6 animate-fade-in">
            {/* Cabecera, selector de canchas y enlaces rápidos */}
            <div className="bg-gray-800 border border-gray-700 rounded-2xl p-4 sm:p-6 shadow-xl">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-gray-700">
                    <div className="flex items-center gap-3.5">
                        <img
                            src="/live-channel-logo.png"
                            alt="Padel Chilecito EN VIVO"
                            className="w-12 h-12 rounded-full object-contain bg-black border border-lime-400/50 p-0.5 flex-shrink-0"
                        />
                        <div>
                            <h2 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight">
                                Control de Encuestas en Vivo & OBS
                            </h2>
                            <p className="text-xs text-gray-400 mt-0.5 flex items-center gap-2">
                                <span className={`inline-block w-2 h-2 rounded-full ${isConnected ? 'bg-emerald-400' : 'bg-amber-400'}`} />
                                <span>{isConnected ? 'Sincronización instantánea activa' : 'Modo reconexión automática'}</span>
                            </p>
                        </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                        {/* Cambio entre Vista por Cancha vs Vista Simultánea */}
                        <div className="inline-flex bg-gray-900 border border-gray-700 rounded-xl p-1 gap-1">
                            <button
                                type="button"
                                onClick={() => setViewMode('single')}
                                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition whitespace-nowrap ${
                                    viewMode === 'single'
                                        ? 'bg-lime-500 text-slate-950 shadow'
                                        : 'text-gray-300 hover:text-white'
                                }`}
                            >
                                Por Cancha
                            </button>
                            <button
                                type="button"
                                onClick={() => setViewMode('dual')}
                                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition whitespace-nowrap flex items-center gap-1.5 ${
                                    viewMode === 'dual'
                                        ? 'bg-cyan-500 text-slate-950 shadow'
                                        : 'text-gray-300 hover:text-white'
                                }`}
                            >
                                <i className="fas fa-columns text-[11px]"></i>
                                <span>Simultáneo ({courts.length})</span>
                            </button>
                        </div>

                        <button
                            type="button"
                            onClick={() => setQrModalCourtId(selectedCourtId)}
                            className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-700 text-lime-300 border border-lime-500/40 text-xs font-bold transition flex items-center gap-2 whitespace-nowrap"
                        >
                            <i className="fas fa-qrcode"></i>
                            <span>QR {selectedCourtMeta.name}</span>
                        </button>
                        <button
                            type="button"
                            onClick={refresh}
                            className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-700 text-slate-200 border border-gray-600 text-xs font-semibold transition flex items-center gap-1.5 whitespace-nowrap"
                        >
                            <i className="fas fa-sync-alt"></i>
                            <span>Actualizar</span>
                        </button>
                    </div>
                </div>

                {/* Barra Selector de Canchas */}
                <div className="pt-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                        {courts.map((court) => {
                            const cPoll = pollsByCourt?.[court.id];
                            const statusMeta = getCourtStatusLabel(cPoll);
                            const isSelected = viewMode === 'single' && selectedCourtId === court.id;
                            return (
                                <button
                                    key={court.id}
                                    type="button"
                                    onClick={() => {
                                        setSelectedCourtId(court.id);
                                        if (viewMode === 'dual') setViewMode('single');
                                    }}
                                    className={`min-h-[44px] px-3.5 py-2 rounded-xl border text-left transition flex items-center gap-2.5 whitespace-nowrap ${
                                        isSelected
                                            ? 'bg-slate-950 border-lime-400 text-white shadow-md shadow-lime-500/10'
                                            : 'bg-gray-900/75 hover:bg-gray-700/80 border-gray-700 text-gray-300'
                                    }`}
                                >
                                    <span className={`w-2.5 h-2.5 rounded-full flex-shrink-0 ${statusMeta.dot}`} />
                                    <span className="font-bold text-sm">{court.name}</span>
                                    <span className={`text-[11px] font-semibold ${statusMeta.tone}`}>
                                        · {statusMeta.text}
                                    </span>
                                </button>
                            );
                        })}

                        {courts.length < 8 && (
                            <button
                                type="button"
                                disabled={submitting}
                                onClick={handleAddCourt}
                                className="min-h-[44px] px-3 py-2 rounded-xl border border-dashed border-gray-600 hover:border-lime-400/60 bg-gray-900/40 hover:bg-gray-800 text-gray-300 hover:text-lime-300 text-xs font-bold transition flex items-center gap-1.5 whitespace-nowrap"
                                title="Agregar otra cancha adicional"
                            >
                                <i className="fas fa-plus"></i>
                                <span>Cancha</span>
                            </button>
                        )}
                    </div>

                    {/* Acciones rápidas de la cancha seleccionada (renombrar / eliminar si es 3+) */}
                    {viewMode === 'single' && (
                        <div className="flex items-center gap-2">
                            {renamingCourtId === selectedCourtId ? (
                                <form onSubmit={handleSaveRenameCourt} className="flex items-center gap-1.5">
                                    <input
                                        type="text"
                                        value={renameValue}
                                        onChange={(e) => setRenameValue(e.target.value)}
                                        placeholder="Nombre visible"
                                        className="px-2.5 py-1.5 bg-gray-950 border border-gray-600 rounded-lg text-xs text-white w-36"
                                        autoFocus
                                    />
                                    <button
                                        type="submit"
                                        disabled={submitting}
                                        className="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold"
                                    >
                                        OK
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setRenamingCourtId(null)}
                                        className="px-2 py-1.5 rounded-lg bg-gray-700 text-gray-300 text-xs"
                                    >
                                        &times;
                                    </button>
                                </form>
                            ) : (
                                <>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setRenamingCourtId(selectedCourtId);
                                            setRenameValue(selectedCourtMeta.name);
                                        }}
                                        className="px-2.5 py-1.5 rounded-lg bg-gray-900 hover:bg-gray-700 text-gray-300 border border-gray-700 text-xs font-semibold transition flex items-center gap-1.5"
                                        title="Cambiar el nombre visible de esta cancha (no cambia su enlace OBS)"
                                    >
                                        <i className="fas fa-pen text-[10px]"></i>
                                        <span>Renombrar</span>
                                    </button>
                                    {selectedCourtId !== 'cancha-1' && selectedCourtId !== 'cancha-2' && (
                                        <button
                                            type="button"
                                            disabled={submitting}
                                            onClick={() => handleDeleteExtraCourt(selectedCourtMeta)}
                                            className="px-2.5 py-1.5 rounded-lg bg-red-950/60 hover:bg-red-900 text-red-300 border border-red-700/50 text-xs font-semibold transition"
                                        >
                                            Eliminar
                                        </button>
                                    )}
                                </>
                            )}
                        </div>
                    )}
                </div>

                {/* Enlaces listos para copiar en Vista por Cancha */}
                {viewMode === 'single' && (
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mt-4">
                        <div className="bg-gray-900/75 border border-gray-700 rounded-xl p-3.5 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-bold text-cyan-300">
                                    URL Overlay OBS — {selectedCourtMeta.name}
                                </span>
                                <select
                                    value={obsPos}
                                    onChange={(e) => setObsPos(e.target.value)}
                                    className="bg-gray-800 border border-gray-600 text-gray-200 text-[11px] rounded-lg px-2 py-1 focus:outline-none"
                                    title="Posición en pantalla OBS"
                                >
                                    <option value="bl">Posición: Inferior Izquierda</option>
                                    <option value="br">Posición: Inferior Derecha</option>
                                    <option value="bc">Posición: Inferior Centro</option>
                                    <option value="tl">Posición: Superior Izquierda</option>
                                    <option value="tr">Posición: Superior Derecha</option>
                                </select>
                            </div>
                            <div className="flex items-center gap-2">
                                <input
                                    type="text"
                                    readOnly
                                    value={overlayUrl}
                                    className="flex-1 bg-gray-950 border border-gray-700 rounded-lg px-3 py-2 text-xs font-mono text-cyan-300 min-w-0"
                                />
                                <button
                                    type="button"
                                    onClick={() => handleCopy(overlayUrl, `obs_${selectedCourtId}`)}
                                    className="px-3 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold transition whitespace-nowrap"
                                >
                                    {copiedTarget === `obs_${selectedCourtId}` ? '¡Copiado!' : 'Copiar OBS'}
                                </button>
                                <a
                                    href={overlayUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="px-3 py-2 rounded-lg bg-gray-800 hover:bg-gray-700 text-gray-200 border border-gray-600 text-xs font-bold transition whitespace-nowrap"
                                    title="Abrir overlay en pestaña limpia"
                                >
                                    Probar
                                </a>
                            </div>
                            <p className="text-[11px] text-gray-400">
                                El QR de esta placa ya apunta directo a <strong>{selectedCourtMeta.name}</strong>.
                            </p>
                        </div>

                        <div className="bg-gray-900/75 border border-gray-700 rounded-xl p-3.5 space-y-2">
                            <span className="block text-xs font-bold text-lime-300">
                                Link Directo de Votación — {selectedCourtMeta.name}
                            </span>
                            <div className="flex items-center gap-2">
                                <input
                                    type="text"
                                    readOnly
                                    value={publicVoteUrl}
                                    className="flex-1 bg-gray-950 border border-gray-700 rounded-lg px-3 py-2 text-xs font-mono text-lime-300 min-w-0"
                                />
                                <button
                                    type="button"
                                    onClick={() => handleCopy(publicVoteUrl, `vote_${selectedCourtId}`)}
                                    className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition whitespace-nowrap"
                                >
                                    {copiedTarget === `vote_${selectedCourtId}` ? '¡Copiado!' : 'Copiar Link'}
                                </button>
                                <a
                                    href={publicVoteUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="px-3 py-2 rounded-lg bg-gray-800 hover:bg-gray-700 text-gray-200 border border-gray-600 text-xs font-bold transition whitespace-nowrap"
                                >
                                    Ver
                                </a>
                            </div>
                            <p className="text-[11px] text-gray-400">
                                Comparte este enlace o el QR en la transmisión de {selectedCourtMeta.name}.
                            </p>
                        </div>
                    </div>
                )}

                {/* Espacio fijo reservado para avisos (evita saltos verticales sobre los botones) */}
                <div
                    aria-live="polite"
                    className={`mt-4 h-12 px-3.5 rounded-xl border text-sm flex items-center gap-2.5 transition-colors duration-200 overflow-hidden ${
                        error
                            ? 'bg-red-950/70 border-red-600/60 text-red-200'
                            : feedback
                                ? 'bg-emerald-950/70 border-emerald-500/60 text-emerald-200'
                                : 'bg-gray-900/45 border-gray-700/60 text-gray-400'
                    }`}
                >
                    {error ? (
                        <>
                            <i className="fas fa-exclamation-circle text-red-400 flex-shrink-0"></i>
                            <span className="truncate font-medium">{error}</span>
                        </>
                    ) : feedback ? (
                        <>
                            <i className="fas fa-check-circle text-emerald-400 flex-shrink-0"></i>
                            <span className="truncate font-medium">{feedback}</span>
                        </>
                    ) : (
                        <>
                            <i className="fas fa-broadcast-tower text-gray-500 flex-shrink-0 text-xs"></i>
                            <span className="truncate text-xs">Los avisos de estado aparecerán aquí sin desplazar los botones.</span>
                        </>
                    )}
                </div>
            </div>

            {/* MODO 1: VISTA SIMULTÁNEA (Todas las canchas lado a lado) */}
            {viewMode === 'dual' ? (
                <div className="space-y-6">
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
                        {courts.map((court) => {
                            const cPoll = pollsByCourt?.[court.id] || null;
                            const statusMeta = getCourtStatusLabel(cPoll);
                            const courtObsUrl = buildOverlayUrl(origin, court.id, obsPos);
                            const isShowingNewForm = Boolean(showNewFormInDual[court.id]);

                            return (
                                <div key={court.id} className="bg-gray-800 border border-gray-700 rounded-2xl p-4 sm:p-5 shadow-xl space-y-4">
                                    {/* Cabecera de la cancha */}
                                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-700 pb-3">
                                        <div className="flex items-center gap-2.5 min-w-0">
                                            <span className={`w-2.5 h-2.5 rounded-full flex-shrink-0 ${statusMeta.dot}`} />
                                            <div className="min-w-0">
                                                <h3 className="text-base font-extrabold text-white truncate">
                                                    {court.name}
                                                </h3>
                                                <span className={`text-xs font-semibold ${statusMeta.tone}`}>
                                                    {statusMeta.text}
                                                    {cPoll ? ` · ${cPoll.totalVotes} votos` : ''}
                                                </span>
                                            </div>
                                        </div>

                                        <div className="flex items-center gap-1.5">
                                            <button
                                                type="button"
                                                onClick={() => handleCopy(courtObsUrl, `dual_obs_${court.id}`)}
                                                className="px-2.5 py-1.5 rounded-lg bg-cyan-900/60 hover:bg-cyan-800 text-cyan-200 border border-cyan-500/40 text-[11px] font-bold transition whitespace-nowrap"
                                            >
                                                {copiedTarget === `dual_obs_${court.id}` ? '¡Copiado!' : 'Copiar OBS'}
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => setQrModalCourtId(court.id)}
                                                className="px-2.5 py-1.5 rounded-lg bg-gray-900 hover:bg-gray-700 text-lime-300 border border-gray-600 text-[11px] font-bold transition"
                                                title={`Ver QR de ${court.name}`}
                                            >
                                                <i className="fas fa-qrcode"></i>
                                            </button>
                                            {cPoll && (
                                                <button
                                                    type="button"
                                                    onClick={() => setShowNewFormInDual((prev) => ({ ...prev, [court.id]: !prev[court.id] }))}
                                                    className="px-2.5 py-1.5 rounded-lg bg-gray-900 hover:bg-gray-700 text-gray-200 border border-gray-600 text-[11px] font-bold transition whitespace-nowrap"
                                                >
                                                    {isShowingNewForm ? 'Ocultar' : '+ Nueva'}
                                                </button>
                                            )}
                                        </div>
                                    </div>

                                    {cPoll ? (
                                        <>
                                            <div>
                                                <p className="text-sm font-bold text-white leading-snug">{cPoll.question}</p>
                                                {cPoll.matchLabel && (
                                                    <p className="text-xs text-cyan-300 font-medium mt-0.5">{cPoll.matchLabel}</p>
                                                )}
                                            </div>

                                            {renderControlButtons(court.id, cPoll, court.name, true)}
                                            {renderTieBreakBox(court.id)}

                                            {/* Lista compacta de votos */}
                                            <div className="space-y-1.5 pt-1">
                                                {(cPoll.options || []).map((opt, idx) => (
                                                    <div key={opt.id || idx} className="bg-gray-900/75 border border-gray-700/80 rounded-lg px-2.5 py-1.5 flex items-center justify-between gap-2 text-xs">
                                                        <span className="text-white font-semibold truncate">
                                                            {opt.index || idx + 1}. {opt.label}
                                                        </span>
                                                        <span className="tabular-nums text-lime-300 font-bold flex-shrink-0">
                                                            {opt.votes} ({opt.percentage}%)
                                                        </span>
                                                    </div>
                                                ))}
                                            </div>

                                            {isShowingNewForm && renderCreateFormForCourt(court.id, court.name, true, true)}
                                        </>
                                    ) : (
                                        renderCreateFormForCourt(court.id, court.name, false, true)
                                    )}
                                </div>
                            );
                        })}
                    </div>

                    {renderDailyHistory()}
                </div>
            ) : (
                /* MODO 2: VISTA INDIVIDUAL POR CANCHA */
                <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
                    {/* Columna Izquierda: Consola en Tiempo Real / Creación */}
                    <div className="xl:col-span-7 space-y-6">
                        {activePoll ? (
                            <div className="bg-gray-800 border border-gray-700 rounded-2xl p-4 sm:p-6 shadow-xl space-y-5">
                                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-gray-700 pb-4">
                                    <div>
                                        <span className="text-xs font-semibold text-gray-400">
                                            {selectedCourtMeta.name} · <strong className="text-white tabular-nums">{activePoll.totalVotes} votos totales</strong>
                                        </span>
                                        <h3 className="text-lg sm:text-xl font-bold text-white mt-0.5">
                                            {activePoll.question}
                                        </h3>
                                        {activePoll.matchLabel && (
                                            <p className="text-xs text-cyan-300 font-medium mt-0.5">{activePoll.matchLabel}</p>
                                        )}
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => handleOpenEditActive(selectedCourtId)}
                                        className="self-start px-3 py-1.5 rounded-lg bg-gray-900 hover:bg-gray-700 text-gray-200 border border-gray-600 text-xs font-semibold transition flex items-center gap-1.5"
                                    >
                                        <i className="fas fa-pen text-[11px]"></i>
                                        <span>Editar textos</span>
                                    </button>
                                </div>

                                {/* Formulario inline de edición de textos */}
                                {editingCourtId === selectedCourtId && (
                                    <form onSubmit={(e) => handleSaveEditActive(e, selectedCourtId)} className="bg-gray-900/90 border border-gray-600 rounded-xl p-4 space-y-3">
                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                            <div>
                                                <label className="block text-xs font-semibold text-gray-400 mb-1">Pregunta</label>
                                                <input
                                                    type="text"
                                                    value={editQuestion}
                                                    onChange={(e) => setEditQuestion(e.target.value)}
                                                    className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-sm text-white"
                                                />
                                            </div>
                                            <div>
                                                <label className="block text-xs font-semibold text-gray-400 mb-1">Etiqueta partido (opcional)</label>
                                                <input
                                                    type="text"
                                                    value={editMatchLabel}
                                                    onChange={(e) => setEditMatchLabel(e.target.value)}
                                                    placeholder="Ej: Final 4ta · Cancha Central"
                                                    className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-sm text-white"
                                                />
                                            </div>
                                        </div>
                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                            {editPlayers.map((val, idx) => (
                                                <input
                                                    key={idx}
                                                    type="text"
                                                    value={val}
                                                    onChange={(e) => setEditPlayers((prev) => prev.map((x, i) => (i === idx ? e.target.value : x)))}
                                                    placeholder={`Jugador ${idx + 1}`}
                                                    className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-sm text-white"
                                                />
                                            ))}
                                        </div>
                                        <div className="flex justify-end gap-2">
                                            <button
                                                type="button"
                                                onClick={() => setEditingCourtId(null)}
                                                className="px-3 py-1.5 rounded-lg bg-gray-700 text-gray-200 text-xs font-semibold"
                                            >
                                                Cancelar
                                            </button>
                                            <button
                                                type="submit"
                                                disabled={submitting}
                                                className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold"
                                            >
                                                Guardar cambios
                                            </button>
                                        </div>
                                    </form>
                                )}

                                {renderControlButtons(selectedCourtId, activePoll, selectedCourtMeta.name, false)}
                                {renderTieBreakBox(selectedCourtId)}

                                {/* Conteo en vivo dentro del panel */}
                                <div className="space-y-2 pt-1">
                                    <p className="text-xs font-semibold text-gray-400">Votos en vivo ({selectedCourtMeta.name})</p>
                                    {(activePoll.options || []).map((opt, idx) => (
                                        <div key={opt.id || idx} className="bg-gray-900/75 border border-gray-700 rounded-xl p-2.5 flex items-center justify-between gap-3">
                                            <div className="flex items-center gap-2.5 min-w-0">
                                                <span className="w-6 h-6 rounded-lg bg-gray-800 text-lime-300 font-bold text-xs flex items-center justify-center flex-shrink-0 tabular-nums">
                                                    {opt.index || idx + 1}
                                                </span>
                                                <span className="text-sm font-semibold text-white truncate">{opt.label}</span>
                                            </div>
                                            <div className="flex items-center gap-3 flex-shrink-0 tabular-nums">
                                                <span className="text-xs text-gray-400">{opt.votes} votos</span>
                                                <span className="text-sm font-extrabold text-lime-400 w-12 text-right">{opt.percentage}%</span>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        ) : (
                            <div className="bg-gray-800 border border-gray-700 rounded-2xl p-4 sm:p-6 shadow-xl space-y-4">
                                <div className="border-b border-gray-700 pb-3">
                                    <h3 className="text-base font-bold text-white">
                                        Controles en Tiempo Real — {selectedCourtMeta.name}
                                    </h3>
                                    <p className="text-xs text-amber-300 mt-1">
                                        No hay ninguna encuesta cargada en {selectedCourtMeta.name}. Completa los 4 jugadores abajo para habilitar estos botones.
                                    </p>
                                </div>
                                {renderControlButtons(selectedCourtId, null, selectedCourtMeta.name, false)}
                            </div>
                        )}

                        {renderCreateFormForCourt(selectedCourtId, selectedCourtMeta.name, Boolean(activePoll), false)}
                    </div>

                    {/* Columna Derecha: Vista Previa del Overlay OBS + Historial del Día */}
                    <div className="xl:col-span-5 space-y-6">
                        <div className="bg-gray-800 border border-gray-700 rounded-2xl p-4 sm:p-5 shadow-xl space-y-3">
                            <div className="flex items-center justify-between">
                                <h3 className="text-sm font-bold text-white">
                                    Vista previa OBS — {selectedCourtMeta.name}
                                </h3>
                                <span className={`text-xs font-bold ${activePoll?.showOverlay ? 'text-emerald-400' : 'text-gray-400'}`}>
                                    {activePoll?.showOverlay ? 'Visible al aire' : 'Oculto en OBS'}
                                </span>
                            </div>

                            <div
                                className="rounded-xl border border-gray-700 p-4 min-h-[290px] flex items-center justify-center overflow-hidden relative"
                                style={{
                                    backgroundImage: 'linear-gradient(45deg, #111827 25%, #162032 25%, #162032 50%, #111827 50%, #111827 75%, #162032 75%, #162032 100%)',
                                    backgroundSize: '20px 20px'
                                }}
                            >
                                {activePoll ? (
                                    <div
                                        className={`w-full transition-all duration-500 will-change-transform ${
                                            activePoll.showOverlay
                                                ? 'opacity-100 translate-x-0 scale-100'
                                                : 'opacity-20 -translate-x-6 scale-95'
                                        }`}
                                        style={{ transitionTimingFunction: 'cubic-bezier(0.16, 1, 0.3, 1)' }}
                                    >
                                        <LivePollOverlayCard
                                            poll={activePoll}
                                            courtId={selectedCourtId}
                                            compact
                                            sweepTrigger={activePoll.showOverlay ? (activePoll.updatedAt || 1) : 0}
                                        />
                                    </div>
                                ) : (
                                    <p className="text-xs text-gray-400 text-center max-w-xs">
                                        El overlay de {selectedCourtMeta.name} permanecerá transparente en OBS hasta que crees una encuesta y actives "MOSTRAR EN VIVO".
                                    </p>
                                )}
                            </div>
                        </div>

                        {renderDailyHistory()}
                    </div>
                </div>
            )}

            {/* Modal Código QR por cancha para pantalla de transmisión */}
            {qrModalCourtId && (
                <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-fade-in">
                    <div className="bg-gray-800 border border-gray-700 rounded-2xl max-w-sm w-full p-6 text-center space-y-4 shadow-2xl">
                        <div className="flex items-center justify-between">
                            <h3 className="text-lg font-bold text-white">
                                QR Votación — {modalCourtMeta.name}
                            </h3>
                            <button
                                type="button"
                                onClick={() => setQrModalCourtId(null)}
                                className="text-gray-400 hover:text-white text-xl leading-none"
                            >
                                &times;
                            </button>
                        </div>
                        <p className="text-xs text-gray-300">
                            Escaneando este código los espectadores van directo a la encuesta de <strong>{modalCourtMeta.name}</strong>.
                        </p>
                        {qrDataUrl && (
                            <div className="bg-white p-3 rounded-2xl inline-block shadow-lg">
                                <img
                                    src={qrDataUrl}
                                    alt={`QR Encuesta ${modalCourtMeta.name}`}
                                    className="w-56 h-56 mx-auto"
                                    style={{ imageRendering: 'pixelated' }}
                                />
                            </div>
                        )}
                        <p className="text-[11px] font-mono text-lime-300 break-all bg-gray-900 px-2.5 py-1.5 rounded-lg border border-gray-700">
                            {modalShortUrl}
                        </p>
                        <div className="flex gap-2.5 pt-1">
                            <button
                                type="button"
                                onClick={handleDownloadQr}
                                className="flex-1 py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs transition"
                            >
                                Descargar PNG
                            </button>
                            <button
                                type="button"
                                onClick={() => setQrModalCourtId(null)}
                                className="flex-1 py-2.5 px-4 rounded-xl bg-gray-700 hover:bg-gray-600 text-white font-bold text-xs transition"
                            >
                                Cerrar
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}

export default LivePollOperatorPanel;
