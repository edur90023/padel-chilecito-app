const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const LivePoll = require('../models/LivePoll');
const auth = require('../middleware/auth');

const isPollOperator = auth(['operator', 'admin']);

const DEFAULT_COURTS = [
    { id: 'cancha-1', name: 'Cancha 1' },
    { id: 'cancha-2', name: 'Cancha 2' }
];
const MAX_COURTS = 8;

const normalizeCourtId = (raw) => {
    const val = String(raw || '').trim().toLowerCase();
    if (!val || val === 'main_poll' || val === '1' || val === 'cancha1') return 'cancha-1';
    if (val === '2' || val === 'cancha2') return 'cancha-2';
    const slug = val
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 32);
    return slug || 'cancha-1';
};

const configKeyForCourt = (courtId) => (
    normalizeCourtId(courtId) === 'cancha-1' ? 'main_poll' : `court_${normalizeCourtId(courtId)}`
);

const ensureDefaultCourts = (courtsList) => {
    const map = new Map();
    if (Array.isArray(courtsList)) {
        courtsList.forEach((c) => {
            if (!c || !c.id) return;
            const id = normalizeCourtId(c.id);
            const name = String(c.name || '').trim() || id;
            if (!map.has(id)) {
                map.set(id, { id, name });
            }
        });
    }
    DEFAULT_COURTS.forEach((def) => {
        if (!map.has(def.id)) {
            map.set(def.id, { ...def });
        }
    });
    return Array.from(map.values());
};

// Estado en memoria (respaldo cuando MongoDB no está conectado o para respuesta instantánea)
let memoryState = {
    courts: [...DEFAULT_COURTS],
    pollsByCourt: {
        'cancha-1': null,
        'cancha-2': null
    },
    dailyHistory: []
};

// Suscriptores SSE activos (OBS Overlays, páginas públicas en vivo, paneles de operador)
const sseClients = new Set();

// Anti-flood liviano por IP (permite decenas de espectadores compartiendo Wi-Fi del club)
const ipVoteBuckets = new Map();
const IP_WINDOW_MS = 60 * 1000;
const MAX_IP_REQUESTS_PER_MIN = 80;

const getClientIp = (req) => {
    const forwarded = req.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.trim()) {
        return forwarded.split(',')[0].trim();
    }
    return req.ip || req.socket?.remoteAddress || 'unknown';
};

const checkVoteFlood = (ip) => {
    const now = Date.now();
    const record = ipVoteBuckets.get(ip);
    if (!record || now > record.resetAt) {
        ipVoteBuckets.set(ip, { count: 1, resetAt: now + IP_WINDOW_MS });
        return false;
    }
    record.count += 1;
    return record.count > MAX_IP_REQUESTS_PER_MIN;
};

const isDbConnected = () => mongoose.connection.readyState === 1;

const serializeSinglePoll = (rawActive, courtMeta = { id: 'cancha-1', name: 'Cancha 1' }) => {
    if (!rawActive) return null;
    const optionsRaw = Array.isArray(rawActive.options) ? rawActive.options : [];
    const totalVotes = optionsRaw.reduce((sum, opt) => sum + (Number(opt.votes) || 0), 0);
    const maxVotes = optionsRaw.reduce((max, opt) => Math.max(max, Number(opt.votes) || 0), 0);
    const leadingIds = maxVotes > 0
        ? optionsRaw.filter((opt) => (Number(opt.votes) || 0) === maxVotes).map((opt) => opt.id)
        : [];

    return {
        pollId: rawActive.pollId,
        courtId: courtMeta.id,
        courtName: courtMeta.name,
        question: rawActive.question,
        matchLabel: rawActive.matchLabel || '',
        status: rawActive.status || 'draft',
        showOverlay: Boolean(rawActive.showOverlay),
        showResults: Boolean(rawActive.showResults),
        totalVotes,
        leadingIds,
        options: optionsRaw.map((opt, idx) => {
            const votes = Number(opt.votes) || 0;
            const percentage = totalVotes > 0 ? Math.round((votes / totalVotes) * 1000) / 10 : 0;
            return {
                id: opt.id,
                index: opt.index || idx + 1,
                label: opt.label,
                votes,
                percentage
            };
        }),
        createdAt: rawActive.createdAt || null,
        updatedAt: rawActive.updatedAt || null
    };
};

const serializeMultiCourtState = (snapshot, requestedCourtId = 'cancha-1') => {
    const safeCourts = ensureDefaultCourts(snapshot?.courts);
    const normCourtId = normalizeCourtId(requestedCourtId);
    const sourcePolls = snapshot?.rawPollsByCourt || snapshot?.pollsByCourt || {};
    const dailyHistory = snapshot?.dailyHistory;
    const pollsByCourt = {};

    safeCourts.forEach((court) => {
        pollsByCourt[court.id] = serializeSinglePoll(sourcePolls?.[court.id] || null, court);
    });

    const formattedHistory = Array.isArray(dailyHistory)
        ? dailyHistory.map((item) => ({
            id: item.id,
            pollId: item.pollId,
            courtId: item.courtId || 'cancha-1',
            courtName: item.courtName || 'Cancha 1',
            question: item.question,
            matchLabel: item.matchLabel || '',
            winnerOptionId: item.winnerOptionId,
            winnerLabel: item.winnerLabel,
            winnerVotes: Number(item.winnerVotes) || 0,
            totalVotes: Number(item.totalVotes) || 0,
            manualTieBreak: Boolean(item.manualTieBreak),
            optionsSnapshot: Array.isArray(item.optionsSnapshot) ? item.optionsSnapshot : [],
            finishedAt: item.finishedAt
        }))
        : [];

    return {
        courtId: normCourtId,
        courts: safeCourts,
        pollsByCourt,
        activePoll: pollsByCourt[normCourtId] || null,
        dailyHistory: formattedHistory,
        serverTime: new Date().toISOString()
    };
};

const getOrCreateMainDoc = async () => {
    let mainDoc = await LivePoll.findOne({ configKey: 'main_poll' });
    if (!mainDoc) {
        mainDoc = await new LivePoll({
            configKey: 'main_poll',
            courtId: 'cancha-1',
            courtName: 'Cancha 1',
            courts: DEFAULT_COURTS,
            activePoll: null,
            dailyHistory: []
        }).save();
    } else {
        const ensured = ensureDefaultCourts(mainDoc.courts);
        if (!Array.isArray(mainDoc.courts) || mainDoc.courts.length < ensured.length) {
            mainDoc.courts = ensured;
            mainDoc.markModified('courts');
            await mainDoc.save();
        }
    }
    return mainDoc;
};

const getOrCreateCourtDoc = async (courtId, courtName) => {
    const normId = normalizeCourtId(courtId);
    const key = configKeyForCourt(normId);
    if (key === 'main_poll') {
        return getOrCreateMainDoc();
    }
    let doc = await LivePoll.findOne({ configKey: key });
    if (!doc) {
        doc = await new LivePoll({
            configKey: key,
            courtId: normId,
            courtName: courtName || normId,
            activePoll: null,
            dailyHistory: []
        }).save();
    }
    return doc;
};

const loadFullSnapshot = async () => {
    if (!isDbConnected()) {
        return {
            courts: ensureDefaultCourts(memoryState.courts),
            rawPollsByCourt: memoryState.pollsByCourt,
            dailyHistory: memoryState.dailyHistory
        };
    }

    const mainDoc = await getOrCreateMainDoc();
    const courts = ensureDefaultCourts(mainDoc.courts);
    const keys = courts.map((c) => configKeyForCourt(c.id));
    const docs = await LivePoll.find({ configKey: { $in: keys } });
    const docsByKey = new Map(docs.map((d) => [d.configKey, d]));

    const rawPollsByCourt = {};
    courts.forEach((court) => {
        const doc = docsByKey.get(configKeyForCourt(court.id));
        rawPollsByCourt[court.id] = doc?.activePoll ? (doc.activePoll.toObject ? doc.activePoll.toObject() : doc.activePoll) : null;
    });

    const dailyHistory = Array.isArray(mainDoc.dailyHistory)
        ? mainDoc.dailyHistory.map((h) => (h.toObject ? h.toObject() : h))
        : [];

    memoryState = {
        courts,
        pollsByCourt: rawPollsByCourt,
        dailyHistory
    };

    return {
        courts,
        rawPollsByCourt,
        dailyHistory
    };
};

const broadcastAllState = async (snapshotOverride = null) => {
    const snapshot = snapshotOverride || await loadFullSnapshot();
    const baseState = serializeMultiCourtState(snapshot, 'cancha-1');

    sseClients.forEach((clientRes) => {
        try {
            const clientCourt = normalizeCourtId(clientRes._courtId || 'cancha-1');
            const clientPayload = JSON.stringify({
                ...baseState,
                courtId: clientCourt,
                activePoll: baseState.pollsByCourt[clientCourt] || null
            });
            clientRes.write(`event: poll_update\ndata: ${clientPayload}\n\n`);
        } catch (err) {
            sseClients.delete(clientRes);
        }
    });
};

// Keep-alive cada 20s para que OBS y proxies no cierren la conexión SSE
setInterval(() => {
    if (sseClients.size === 0) return;
    sseClients.forEach((clientRes) => {
        try {
            clientRes.write(': ping\n\n');
        } catch (err) {
            sseClients.delete(clientRes);
        }
    });
}, 20000);

// 1. OBTENER ESTADO ACTUAL (Multi-cancha, retrocompatible con ?cancha=)
router.get('/', async (req, res) => {
    const requestedCourt = normalizeCourtId(req.query.cancha || req.query.court || 'cancha-1');
    try {
        const snapshot = await loadFullSnapshot();
        res.json(serializeMultiCourtState(snapshot, requestedCourt));
    } catch (error) {
        console.error('Error al obtener live-poll:', error);
        res.json(serializeMultiCourtState(memoryState, requestedCourt));
    }
});

// 2. STREAM SSE EN TIEMPO REAL (OBS Overlay por cancha + Público + Operadores)
router.get('/stream', async (req, res) => {
    const requestedCourt = normalizeCourtId(req.query.cancha || req.query.court || 'cancha-1');
    res._courtId = requestedCourt;

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof res.flushHeaders === 'function') {
        res.flushHeaders();
    }

    sseClients.add(res);

    try {
        const snapshot = await loadFullSnapshot();
        const initialPayload = JSON.stringify(serializeMultiCourtState(snapshot, requestedCourt));
        res.write(`event: poll_update\ndata: ${initialPayload}\n\n`);
    } catch (err) {
        const fallbackPayload = JSON.stringify(serializeMultiCourtState(memoryState, requestedCourt));
        res.write(`event: poll_update\ndata: ${fallbackPayload}\n\n`);
    }

    req.on('close', () => {
        sseClients.delete(res);
    });
});

// 3. REGISTRAR VOTO PÚBLICO (aislado por cancha / pollId)
router.post('/vote', async (req, res) => {
    try {
        const ip = getClientIp(req);
        if (checkVoteFlood(ip)) {
            return res.status(429).json({ error: 'Demasiadas solicitudes. Esperá unos segundos.' });
        }

        const { courtId: rawCourtId, pollId, optionId, voterId } = req.body || {};
        const cleanPollId = String(pollId || '').trim();
        const cleanOptionId = String(optionId || '').trim();
        const cleanVoterId = String(voterId || '').trim();

        if (!cleanPollId || !cleanOptionId || !cleanVoterId) {
            return res.status(400).json({ error: 'Datos de voto incompletos.' });
        }

        let targetCourtId = rawCourtId ? normalizeCourtId(rawCourtId) : null;

        if (!isDbConnected()) {
            if (!targetCourtId) {
                const matched = Object.entries(memoryState.pollsByCourt).find(
                    ([, poll]) => poll && poll.pollId === cleanPollId
                );
                targetCourtId = matched ? matched[0] : 'cancha-1';
            }

            const active = memoryState.pollsByCourt[targetCourtId];
            if (!active || active.pollId !== cleanPollId) {
                return res.status(409).json({ error: 'Esta encuesta ya finalizó o cambió.' });
            }
            if (active.status !== 'open') {
                return res.status(409).json({ error: 'La votación no está abierta en este momento.' });
            }
            if (!Array.isArray(active.voterIds)) active.voterIds = [];
            if (active.voterIds.includes(cleanVoterId)) {
                return res.status(409).json({ error: 'Ya registraste tu voto en esta encuesta.' });
            }
            const option = active.options.find((o) => o.id === cleanOptionId);
            if (!option) {
                return res.status(400).json({ error: 'Opción inválida.' });
            }
            option.votes = (Number(option.votes) || 0) + 1;
            active.voterIds.push(cleanVoterId);
            active.updatedAt = new Date();

            await broadcastAllState(memoryState);
            return res.json({
                message: `¡Voto registrado para ${option.label}!`,
                state: serializeMultiCourtState(memoryState, targetCourtId)
            });
        }

        if (!targetCourtId) {
            const matchedDoc = await LivePoll.findOne({ 'activePoll.pollId': cleanPollId });
            targetCourtId = matchedDoc ? normalizeCourtId(matchedDoc.courtId || 'cancha-1') : 'cancha-1';
        }

        const targetConfigKey = configKeyForCourt(targetCourtId);
        const currentDoc = await LivePoll.findOne({ configKey: targetConfigKey });
        const active = currentDoc?.activePoll;
        if (!active || active.pollId !== cleanPollId) {
            return res.status(409).json({ error: 'Esta encuesta ya finalizó o fue reemplazada.' });
        }
        if (active.status !== 'open') {
            return res.status(409).json({ error: 'La votación se encuentra pausada o cerrada.' });
        }
        if (Array.isArray(active.voterIds) && active.voterIds.includes(cleanVoterId)) {
            return res.status(409).json({ error: 'Ya registraste tu voto en esta encuesta.' });
        }

        const updatedDoc = await LivePoll.findOneAndUpdate(
            {
                configKey: targetConfigKey,
                'activePoll.pollId': cleanPollId,
                'activePoll.status': 'open',
                'activePoll.voterIds': { $ne: cleanVoterId },
                'activePoll.options.id': cleanOptionId
            },
            {
                $inc: { 'activePoll.options.$.votes': 1 },
                $push: { 'activePoll.voterIds': cleanVoterId },
                $set: { 'activePoll.updatedAt': new Date() }
            },
            { new: true }
        );

        if (!updatedDoc) {
            return res.status(409).json({ error: 'No se pudo registrar el voto (encuesta cerrada o voto ya enviado).' });
        }

        const snapshot = await loadFullSnapshot();
        const chosen = updatedDoc.activePoll.options.find((o) => o.id === cleanOptionId);
        await broadcastAllState(snapshot);

        return res.json({
            message: `¡Voto registrado para ${chosen?.label || 'tu elegido'}!`,
            state: serializeMultiCourtState(snapshot, targetCourtId)
        });
    } catch (error) {
        console.error('Error al votar en live-poll:', error);
        res.status(500).json({ error: 'Error interno al registrar el voto.' });
    }
});

// 4. CREAR / REEMPLAZAR ENCUESTA ACTIVA EN UNA CANCHA (Solo Operador / Admin)
router.post('/create', isPollOperator, async (req, res) => {
    try {
        const { courtId: rawCourtId, question, matchLabel, players, autoOpen, showOverlay } = req.body || {};
        const targetCourtId = normalizeCourtId(rawCourtId || req.query.cancha || 'cancha-1');
        const cleanQuestion = String(question || '').trim() || '¿Quién crees que es el jugador del partido?';
        const cleanMatchLabel = String(matchLabel || '').trim();

        const rawPlayers = Array.isArray(players) ? players : [];
        const cleanPlayers = rawPlayers
            .map((p) => String(p || '').trim())
            .filter(Boolean)
            .slice(0, 4);

        if (cleanPlayers.length !== 4) {
            return res.status(400).json({ error: 'Debes completar los 4 nombres de jugadores para crear la encuesta.' });
        }

        const now = Date.now();
        const newPoll = {
            pollId: `poll_${targetCourtId}_${now}`,
            question: cleanQuestion,
            matchLabel: cleanMatchLabel,
            options: cleanPlayers.map((label, idx) => ({
                id: `opt_${idx + 1}_${now}`,
                index: idx + 1,
                label,
                votes: 0
            })),
            status: autoOpen ? 'open' : 'draft',
            showOverlay: Boolean(showOverlay),
            showResults: false,
            voterIds: [],
            createdAt: new Date(),
            updatedAt: new Date()
        };

        if (!isDbConnected()) {
            const courts = ensureDefaultCourts(memoryState.courts);
            if (!courts.some((c) => c.id === targetCourtId)) {
                courts.push({ id: targetCourtId, name: targetCourtId.replace('-', ' ').replace(/\b\w/g, (l) => l.toUpperCase()) });
            }
            memoryState.courts = courts;
            memoryState.pollsByCourt[targetCourtId] = newPoll;
            await broadcastAllState(memoryState);
            return res.json({ message: 'Encuesta creada.', state: serializeMultiCourtState(memoryState, targetCourtId) });
        }

        const mainDoc = await getOrCreateMainDoc();
        const courts = ensureDefaultCourts(mainDoc.courts);
        let courtMeta = courts.find((c) => c.id === targetCourtId);
        if (!courtMeta) {
            courtMeta = { id: targetCourtId, name: targetCourtId.replace('-', ' ').replace(/\b\w/g, (l) => l.toUpperCase()) };
            mainDoc.courts = [...courts, courtMeta];
            mainDoc.markModified('courts');
            await mainDoc.save();
        }

        const targetConfigKey = configKeyForCourt(targetCourtId);
        await LivePoll.findOneAndUpdate(
            { configKey: targetConfigKey },
            {
                $set: {
                    courtId: targetCourtId,
                    courtName: courtMeta.name,
                    activePoll: newPoll
                }
            },
            { new: true, upsert: true }
        );

        const snapshot = await loadFullSnapshot();
        await broadcastAllState(snapshot);
        res.json({ message: 'Encuesta creada.', state: serializeMultiCourtState(snapshot, targetCourtId) });
    } catch (error) {
        console.error('Error al crear encuesta en vivo:', error);
        res.status(500).json({ error: 'No se pudo crear la encuesta.' });
    }
});

// 5. CONTROLAR ESTADOS EN TIEMPO REAL POR CANCHA (Abrir, Pausar, Overlay ON/OFF, Mostrar Resultados)
router.put('/control', isPollOperator, async (req, res) => {
    try {
        const { courtId: rawCourtId, status, showOverlay, showResults, question, matchLabel, playerLabels } = req.body || {};
        const targetCourtId = normalizeCourtId(rawCourtId || req.query.cancha || 'cancha-1');

        if (!isDbConnected()) {
            const active = memoryState.pollsByCourt[targetCourtId];
            if (!active) {
                return res.status(404).json({ error: 'No hay ninguna encuesta activa cargada en esta cancha.' });
            }
            if (status && ['draft', 'open', 'closed'].includes(status)) active.status = status;
            if (typeof showOverlay === 'boolean') active.showOverlay = showOverlay;
            if (typeof showResults === 'boolean') active.showResults = showResults;
            if (typeof question === 'string' && question.trim()) active.question = question.trim();
            if (typeof matchLabel === 'string') active.matchLabel = matchLabel.trim();
            if (Array.isArray(playerLabels) && playerLabels.length === 4) {
                active.options = active.options.map((opt, idx) => ({
                    id: opt.id,
                    index: opt.index || idx + 1,
                    label: String(playerLabels[idx] || '').trim() || opt.label,
                    votes: Number(opt.votes) || 0
                }));
            }
            active.updatedAt = new Date();
            await broadcastAllState(memoryState);
            return res.json({ state: serializeMultiCourtState(memoryState, targetCourtId) });
        }

        const doc = await getOrCreateCourtDoc(targetCourtId);
        if (!doc.activePoll) {
            return res.status(404).json({ error: 'No hay ninguna encuesta activa cargada en esta cancha.' });
        }

        if (status && ['draft', 'open', 'closed'].includes(status)) {
            doc.activePoll.status = status;
        }
        if (typeof showOverlay === 'boolean') {
            doc.activePoll.showOverlay = showOverlay;
        }
        if (typeof showResults === 'boolean') {
            doc.activePoll.showResults = showResults;
        }
        if (typeof question === 'string' && question.trim()) {
            doc.activePoll.question = question.trim();
        }
        if (typeof matchLabel === 'string') {
            doc.activePoll.matchLabel = matchLabel.trim();
        }
        if (Array.isArray(playerLabels) && playerLabels.length === 4) {
            doc.activePoll.options = doc.activePoll.options.map((opt, idx) => ({
                id: opt.id,
                index: opt.index || idx + 1,
                label: String(playerLabels[idx] || '').trim() || opt.label,
                votes: Number(opt.votes) || 0
            }));
        }
        doc.activePoll.updatedAt = new Date();

        doc.markModified('activePoll');
        await doc.save();

        const snapshot = await loadFullSnapshot();
        await broadcastAllState(snapshot);
        res.json({ state: serializeMultiCourtState(snapshot, targetCourtId) });
    } catch (error) {
        console.error('Error al controlar live-poll:', error);
        res.status(500).json({ error: 'Error al actualizar estado de la encuesta.' });
    }
});

// 6. FINALIZAR Y GUARDAR GANADOR EN HISTORIAL DEL DÍA (con soporte desempate manual)
router.post('/finalize', isPollOperator, async (req, res) => {
    try {
        const { courtId: rawCourtId, winnerOptionId } = req.body || {};
        const targetCourtId = normalizeCourtId(rawCourtId || req.query.cancha || 'cancha-1');

        const mainDoc = isDbConnected() ? await getOrCreateMainDoc() : null;
        const courtsList = ensureDefaultCourts(isDbConnected() ? mainDoc.courts : memoryState.courts);
        const courtMeta = courtsList.find((c) => c.id === targetCourtId) || { id: targetCourtId, name: targetCourtId };

        const courtDoc = isDbConnected()
            ? (targetCourtId === 'cancha-1' ? mainDoc : await getOrCreateCourtDoc(targetCourtId, courtMeta.name))
            : null;

        const active = isDbConnected() ? courtDoc.activePoll : memoryState.pollsByCourt[targetCourtId];
        if (!active) {
            return res.status(404).json({ error: 'No hay ninguna encuesta activa para finalizar en esta cancha.' });
        }

        const options = Array.isArray(active.options) ? active.options : [];
        if (options.length === 0) {
            return res.status(400).json({ error: 'La encuesta no tiene opciones.' });
        }

        const totalVotes = options.reduce((sum, opt) => sum + (Number(opt.votes) || 0), 0);
        const maxVotes = options.reduce((max, opt) => Math.max(max, Number(opt.votes) || 0), 0);
        const topOptions = options.filter((opt) => (Number(opt.votes) || 0) === maxVotes);

        let selectedWinner = null;
        let manualTieBreak = false;

        if (winnerOptionId) {
            selectedWinner = options.find((opt) => opt.id === winnerOptionId) || null;
            if (!selectedWinner) {
                return res.status(400).json({ error: 'El jugador elegido para el desempate no es válido.' });
            }
            manualTieBreak = topOptions.length > 1;
        } else if (topOptions.length > 1) {
            active.status = 'closed';
            active.updatedAt = new Date();

            if (isDbConnected()) {
                courtDoc.markModified('activePoll');
                await courtDoc.save();
                const snapshot = await loadFullSnapshot();
                await broadcastAllState(snapshot);
                return res.status(409).json({
                    requiresTieBreak: true,
                    message: 'Hay empate en el primer puesto. Seleccioná manualmente al ganador para guardar.',
                    tiedOptions: topOptions.map((o) => ({
                        id: o.id,
                        label: o.label,
                        votes: Number(o.votes) || 0
                    })),
                    state: serializeMultiCourtState(snapshot, targetCourtId)
                });
            }

            await broadcastAllState(memoryState);
            return res.status(409).json({
                requiresTieBreak: true,
                message: 'Hay empate en el primer puesto. Seleccioná manualmente al ganador para guardar.',
                tiedOptions: topOptions.map((o) => ({
                    id: o.id,
                    label: o.label,
                    votes: Number(o.votes) || 0
                })),
                state: serializeMultiCourtState(memoryState, targetCourtId)
            });
        } else {
            selectedWinner = topOptions[0];
        }

        const winnerRecord = {
            id: `win_${Date.now()}`,
            pollId: active.pollId,
            courtId: courtMeta.id,
            courtName: courtMeta.name,
            question: active.question,
            matchLabel: active.matchLabel || '',
            winnerOptionId: selectedWinner.id,
            winnerLabel: selectedWinner.label,
            winnerVotes: Number(selectedWinner.votes) || 0,
            totalVotes,
            manualTieBreak,
            optionsSnapshot: options.map((opt) => {
                const votes = Number(opt.votes) || 0;
                const percentage = totalVotes > 0 ? Math.round((votes / totalVotes) * 1000) / 10 : 0;
                return {
                    id: opt.id,
                    label: opt.label,
                    votes,
                    percentage
                };
            }),
            finishedAt: new Date()
        };

        if (!isDbConnected()) {
            if (!Array.isArray(memoryState.dailyHistory)) memoryState.dailyHistory = [];
            memoryState.dailyHistory.unshift(winnerRecord);
            memoryState.pollsByCourt[targetCourtId] = null;
            await broadcastAllState(memoryState);
            return res.json({
                message: `Ganador guardado (${courtMeta.name}): ${winnerRecord.winnerLabel}`,
                winnerRecord,
                state: serializeMultiCourtState(memoryState, targetCourtId)
            });
        }

        if (!Array.isArray(mainDoc.dailyHistory)) mainDoc.dailyHistory = [];
        mainDoc.dailyHistory.unshift(winnerRecord);
        mainDoc.markModified('dailyHistory');

        if (targetCourtId === 'cancha-1') {
            mainDoc.activePoll = null;
            mainDoc.markModified('activePoll');
            await mainDoc.save();
        } else {
            await mainDoc.save();
            courtDoc.activePoll = null;
            courtDoc.markModified('activePoll');
            await courtDoc.save();
        }

        const snapshot = await loadFullSnapshot();
        await broadcastAllState(snapshot);

        res.json({
            message: `Ganador guardado (${courtMeta.name}): ${winnerRecord.winnerLabel}`,
            winnerRecord,
            state: serializeMultiCourtState(snapshot, targetCourtId)
        });
    } catch (error) {
        console.error('Error al finalizar encuesta:', error);
        res.status(500).json({ error: 'No se pudo finalizar la encuesta.' });
    }
});

// 7. GESTIONAR CANCHAS (Agregar Cancha 3+ o renombrar canchas existentes)
router.post('/courts', isPollOperator, async (req, res) => {
    try {
        const { courtId: rawCourtId, name } = req.body || {};
        const cleanName = String(name || '').trim();

        if (!isDbConnected()) {
            const courts = ensureDefaultCourts(memoryState.courts);
            if (rawCourtId) {
                const normId = normalizeCourtId(rawCourtId);
                const idx = courts.findIndex((c) => c.id === normId);
                if (idx === -1) return res.status(404).json({ error: 'Cancha no encontrada.' });
                if (!cleanName) return res.status(400).json({ error: 'Ingresa un nombre válido para la cancha.' });
                courts[idx] = { ...courts[idx], name: cleanName };
                memoryState.courts = courts;
                await broadcastAllState(memoryState);
                return res.json({ message: 'Nombre de cancha actualizado.', courtId: normId, state: serializeMultiCourtState(memoryState, normId) });
            }

            if (courts.length >= MAX_COURTS) {
                return res.status(400).json({ error: `Máximo de ${MAX_COURTS} canchas simultáneas alcanzado.` });
            }
            let nextNum = courts.length + 1;
            let nextId = `cancha-${nextNum}`;
            while (courts.some((c) => c.id === nextId)) {
                nextNum += 1;
                nextId = `cancha-${nextNum}`;
            }
            const newCourt = { id: nextId, name: cleanName || `Cancha ${nextNum}` };
            memoryState.courts = [...courts, newCourt];
            memoryState.pollsByCourt[nextId] = null;
            await broadcastAllState(memoryState);
            return res.json({ message: `${newCourt.name} agregada.`, courtId: nextId, state: serializeMultiCourtState(memoryState, nextId) });
        }

        const mainDoc = await getOrCreateMainDoc();
        const courts = ensureDefaultCourts(mainDoc.courts);

        if (rawCourtId) {
            const normId = normalizeCourtId(rawCourtId);
            const idx = courts.findIndex((c) => c.id === normId);
            if (idx === -1) return res.status(404).json({ error: 'Cancha no encontrada.' });
            if (!cleanName) return res.status(400).json({ error: 'Ingresa un nombre válido para la cancha.' });
            courts[idx] = { ...courts[idx], name: cleanName };
            mainDoc.courts = courts;
            mainDoc.markModified('courts');
            await mainDoc.save();
            if (normId !== 'cancha-1') {
                await LivePoll.updateOne({ configKey: configKeyForCourt(normId) }, { $set: { courtName: cleanName } });
            }
            const snapshot = await loadFullSnapshot();
            await broadcastAllState(snapshot);
            return res.json({ message: 'Nombre de cancha actualizado.', courtId: normId, state: serializeMultiCourtState(snapshot, normId) });
        }

        if (courts.length >= MAX_COURTS) {
            return res.status(400).json({ error: `Máximo de ${MAX_COURTS} canchas simultáneas alcanzado.` });
        }
        let nextNum = courts.length + 1;
        let nextId = `cancha-${nextNum}`;
        while (courts.some((c) => c.id === nextId)) {
            nextNum += 1;
            nextId = `cancha-${nextNum}`;
        }
        const newCourt = { id: nextId, name: cleanName || `Cancha ${nextNum}` };
        mainDoc.courts = [...courts, newCourt];
        mainDoc.markModified('courts');
        await mainDoc.save();
        await getOrCreateCourtDoc(nextId, newCourt.name);

        const snapshot = await loadFullSnapshot();
        await broadcastAllState(snapshot);
        res.json({ message: `${newCourt.name} agregada.`, courtId: nextId, state: serializeMultiCourtState(snapshot, nextId) });
    } catch (error) {
        console.error('Error al gestionar canchas:', error);
        res.status(500).json({ error: 'No se pudo actualizar la cancha.' });
    }
});

// 8. ELIMINAR CANCHA EXTRA (Cancha 3+, mantiene Cancha 1 y Cancha 2 siempre disponibles)
router.delete('/courts/:courtId', isPollOperator, async (req, res) => {
    try {
        const targetCourtId = normalizeCourtId(req.params.courtId);
        if (targetCourtId === 'cancha-1' || targetCourtId === 'cancha-2') {
            return res.status(400).json({ error: 'Cancha 1 y Cancha 2 son fijas y no se pueden eliminar.' });
        }

        if (!isDbConnected()) {
            memoryState.courts = ensureDefaultCourts(memoryState.courts).filter((c) => c.id !== targetCourtId);
            delete memoryState.pollsByCourt[targetCourtId];
            await broadcastAllState(memoryState);
            return res.json({ message: 'Cancha eliminada.', state: serializeMultiCourtState(memoryState, 'cancha-1') });
        }

        const mainDoc = await getOrCreateMainDoc();
        mainDoc.courts = ensureDefaultCourts(mainDoc.courts).filter((c) => c.id !== targetCourtId);
        mainDoc.markModified('courts');
        await mainDoc.save();
        await LivePoll.deleteOne({ configKey: configKeyForCourt(targetCourtId) });

        const snapshot = await loadFullSnapshot();
        await broadcastAllState(snapshot);
        res.json({ message: 'Cancha eliminada.', state: serializeMultiCourtState(snapshot, 'cancha-1') });
    } catch (error) {
        console.error('Error al eliminar cancha:', error);
        res.status(500).json({ error: 'No se pudo eliminar la cancha.' });
    }
});

// 9. LIMPIAR HISTORIAL DEL DÍA (Solo Operador / Admin)
router.delete('/history', isPollOperator, async (req, res) => {
    try {
        if (!isDbConnected()) {
            memoryState.dailyHistory = [];
            await broadcastAllState(memoryState);
            return res.json({ message: 'Historial del día limpiado.', state: serializeMultiCourtState(memoryState, 'cancha-1') });
        }

        const updatedDoc = await LivePoll.findOneAndUpdate(
            { configKey: 'main_poll' },
            { $set: { dailyHistory: [] } },
            { new: true, upsert: true }
        );

        const snapshot = await loadFullSnapshot();
        snapshot.dailyHistory = updatedDoc.dailyHistory || [];
        await broadcastAllState(snapshot);
        res.json({ message: 'Historial del día limpiado.', state: serializeMultiCourtState(snapshot, 'cancha-1') });
    } catch (error) {
        console.error('Error al limpiar historial:', error);
        res.status(500).json({ error: 'No se pudo limpiar el historial.' });
    }
});

module.exports = router;
