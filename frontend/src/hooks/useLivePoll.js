import { useState, useEffect, useCallback, useRef } from 'react';
import axios, { API_BASE_URL } from '../api/axiosConfig';

const VOTER_ID_KEY = 'redpadel_live_poll_voter_id';
const VOTED_MAP_KEY = 'redpadel_live_poll_voted_map';

export const DEFAULT_COURTS = [
    { id: 'cancha-1', name: 'Cancha 1' },
    { id: 'cancha-2', name: 'Cancha 2' }
];

export const normalizeCourtId = (raw) => {
    const val = String(raw || '').trim().toLowerCase();
    if (!val || val === 'main_poll' || val === '1' || val === 'cancha1') return 'cancha-1';
    if (val === '2' || val === 'cancha2') return 'cancha-2';
    return val;
};

export const getOrCreateVoterId = () => {
    try {
        let existing = localStorage.getItem(VOTER_ID_KEY);
        if (!existing) {
            existing = (typeof crypto !== 'undefined' && crypto.randomUUID)
                ? crypto.randomUUID()
                : `v_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
            localStorage.setItem(VOTER_ID_KEY, existing);
        }
        return existing;
    } catch {
        return `v_temp_${Date.now()}`;
    }
};

export const getVotedOptionForPoll = (pollId) => {
    if (!pollId) return null;
    try {
        const raw = localStorage.getItem(VOTED_MAP_KEY);
        const parsed = raw ? JSON.parse(raw) : {};
        return parsed[pollId] || null;
    } catch {
        return null;
    }
};

export const saveVotedOptionForPoll = (pollId, optionId) => {
    if (!pollId || !optionId) return;
    try {
        const raw = localStorage.getItem(VOTED_MAP_KEY);
        const parsed = raw ? JSON.parse(raw) : {};
        const keys = Object.keys(parsed);
        // Mantener el mapa liviano (últimas 30 encuestas entre canchas)
        if (keys.length > 30) {
            delete parsed[keys[0]];
        }
        parsed[pollId] = optionId;
        localStorage.setItem(VOTED_MAP_KEY, JSON.stringify(parsed));
    } catch {
        // Ignorar errores de almacenamiento privado
    }
};

const normalizeStatePayload = (data, requestedCourtId = 'cancha-1') => {
    const normCourt = normalizeCourtId(requestedCourtId);
    const courts = Array.isArray(data?.courts) && data.courts.length > 0
        ? data.courts
        : DEFAULT_COURTS;
    const pollsByCourt = data?.pollsByCourt && typeof data.pollsByCourt === 'object'
        ? data.pollsByCourt
        : { 'cancha-1': data?.activePoll || null };

    const activePoll = pollsByCourt[normCourt] !== undefined
        ? pollsByCourt[normCourt]
        : (normCourt === 'cancha-1' ? (data?.activePoll || null) : null);

    return {
        courtId: normCourt,
        courts,
        pollsByCourt,
        activePoll,
        dailyHistory: Array.isArray(data?.dailyHistory) ? data.dailyHistory : [],
        serverTime: data?.serverTime || null
    };
};

export function useLivePoll({ skipWakeupBanner = false, courtId = 'cancha-1' } = {}) {
    const targetCourt = normalizeCourtId(courtId);
    const [pollState, setPollState] = useState(() => ({
        courtId: targetCourt,
        courts: DEFAULT_COURTS,
        pollsByCourt: {},
        activePoll: null,
        dailyHistory: [],
        serverTime: null
    }));
    const [loading, setLoading] = useState(true);
    const [isConnected, setIsConnected] = useState(false);
    const fallbackTimerRef = useRef(null);

    const applyIncomingState = useCallback((rawData) => {
        if (!rawData) return;
        setPollState(normalizeStatePayload(rawData, targetCourt));
    }, [targetCourt]);

    const fetchState = useCallback(async () => {
        try {
            const response = await axios.get(`/live-poll?cancha=${encodeURIComponent(targetCourt)}`, {
                skipWakeupBanner
            });
            if (response?.data) {
                setPollState(normalizeStatePayload(response.data, targetCourt));
            }
        } catch {
            // Silencioso en reintentos de fondo
        } finally {
            setLoading(false);
        }
    }, [skipWakeupBanner, targetCourt]);

    useEffect(() => {
        let isMounted = true;
        fetchState();

        const stopFallbackPolling = () => {
            if (fallbackTimerRef.current) {
                clearInterval(fallbackTimerRef.current);
                fallbackTimerRef.current = null;
            }
        };

        const startFallbackPolling = () => {
            if (fallbackTimerRef.current) return;
            fallbackTimerRef.current = setInterval(() => {
                if (isMounted) {
                    fetchState();
                }
            }, 2500);
        };

        const streamPath = `/api/live-poll/stream?cancha=${encodeURIComponent(targetCourt)}`;
        const streamUrl = API_BASE_URL
            ? `${API_BASE_URL}${streamPath}`
            : streamPath;

        let eventSource = null;
        if (typeof EventSource !== 'undefined') {
            try {
                eventSource = new EventSource(streamUrl);

                eventSource.onopen = () => {
                    if (!isMounted) return;
                    setIsConnected(true);
                    stopFallbackPolling();
                };

                eventSource.addEventListener('poll_update', (event) => {
                    if (!isMounted) return;
                    try {
                        const data = JSON.parse(event.data);
                        setPollState(normalizeStatePayload(data, targetCourt));
                        setLoading(false);
                        setIsConnected(true);
                        stopFallbackPolling();
                    } catch {
                        // Ignorar payload malformado
                    }
                });

                eventSource.onerror = () => {
                    if (!isMounted) return;
                    setIsConnected(false);
                    startFallbackPolling();
                };
            } catch {
                startFallbackPolling();
            }
        } else {
            startFallbackPolling();
        }

        return () => {
            isMounted = false;
            stopFallbackPolling();
            if (eventSource) {
                eventSource.close();
            }
        };
    }, [fetchState, targetCourt]);

    return {
        courtId: targetCourt,
        courts: pollState.courts,
        pollsByCourt: pollState.pollsByCourt,
        activePoll: pollState.activePoll,
        dailyHistory: pollState.dailyHistory,
        loading,
        isConnected,
        refresh: fetchState,
        setPollState: applyIncomingState
    };
}
