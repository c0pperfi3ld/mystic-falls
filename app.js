/* MYSTIC FALLS - Dense Isometric Voxel World (block build v3) */

document.addEventListener('DOMContentLoaded', () => {
    'use strict';

    // =====================================================================
    // 1. STATE
    // =====================================================================
    const state = {
        user: {
            name: 'Astronaut X',
            color: '#ff3366',
            icon: '🤖',
            x: 27, y: 31,
            renderX: 27, renderY: 31,
            isMoving: false,
            bubbleText: '',
            avatarId: 'crimson-bot'
        },
        me: null,                 // logged-in account (server user object)
        users: [],                // every account + presence, from the server
        asleep: false,            // idle / disconnected -> resting in own bed
        pendingSleep: false,
        lastInput: Date.now(),
        activeZone: 'Hallway',
        activeRoom: null,
        gameSpeedPaused: false,
        gameSpeed: 1,
        todos: [
            { id: 1, text: 'Review Gemini integration specs', assignee: 'Commander Alex', completed: false },
            { id: 2, text: 'Optimize WebGL orbit renderer', assignee: 'Engineer Leo', completed: true },
            { id: 3, text: 'Prepare cybersecurity lab brief', assignee: 'Navigator Maya', completed: false }
        ],
        calendarEvents: {
            '2026-12-18': ['Orbit Sync Meeting (10:00 AM)', 'Security Audit Review (3:00 PM)'],
            '2026-12-20': ['AI Agentic Framework Demo']
        },
        selectedDate: '2026-12-18',
        currentMonth: 11,
        currentYear: 2026,
        emergency: null,              // { text, assignee, at }
        nearby: null,                 // id of interactable in reach
        activity: null,               // running room routine: { roomId, spec, t, seat }
        emgPop: 0,                    // seconds since an emergency was deployed (drives the big letters)
        pendingAct: null,             // routine queued: the avatar is walking to its spot
        path: [],                     // queued tiles for click-to-walk
        pathTimer: 0,
        zoom: 1,                      // view scale (wheel / +- keys); the world is re-rendered, never upscaled
        tv: { dvd: 0, fade: 0, t: 0, osd: 3 },
        tvLight: 0,                   // 0..1 eased: cinema lighting rig + spotlights
        mediaRev: 0,                  // bumped whenever the media library changes
        mediaSort: 'default',         // 'default' | 'rating' (highest star rating first)
        messages: [],                 // mention messages shared through presence (bubble stays until read)
        panX: 0, panY: 0,             // view pan set by click-dragging the map
        suppressClickUntil: 0,        // set after a drag so the release does not count as a walk click
        todosRev: 0,
        calRev: 0,
        roomTime: {},                 // { roomId: seconds spent inside }
        media: [
            { id: 't1', kind: 'title', title: 'Interstellar' },
            { id: 't2', kind: 'title', title: 'The Expanse' },
            { id: 't3', kind: 'title', title: 'Dune: Part Two' },
            { id: 't4', kind: 'title', title: 'Severance' }
        ]
    };
    window.__gameState = state;
    window.__gameError = null;

    const appContainer = document.getElementById('app-container');
    const interactionPrompt = document.getElementById('interaction-prompt');
    const promptLabel = document.getElementById('interaction-label');

    // =====================================================================
    // 2. CLOCK + SPEED CONTROLS
    // =====================================================================
    function startClock() {
        const updateDate = () => {
            const now = new Date();
            const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
            const seasons = ['Winter', 'Winter', 'Spring', 'Spring', 'Spring', 'Summer', 'Summer', 'Summer', 'Fall', 'Fall', 'Fall', 'Winter'];
            document.getElementById('hud-date').textContent = `${days[now.getDay()]}, ${seasons[now.getMonth()]} ${now.getDate()}, year 11`;
        };
        updateDate();
        setInterval(updateDate, 1000);
    }

    document.getElementById('speed-pause').addEventListener('click', (e) => {
        state.gameSpeedPaused = !state.gameSpeedPaused;
        document.querySelectorAll('.speed-btn').forEach(b => b.classList.remove('active'));
        if (state.gameSpeedPaused) e.target.classList.add('active');
        else document.getElementById('speed-normal').classList.add('active');
    });
    document.getElementById('speed-normal').addEventListener('click', (e) => {
        state.gameSpeedPaused = false;
        document.querySelectorAll('.speed-btn').forEach(b => b.classList.remove('active'));
        e.target.classList.add('active');
    });
    document.getElementById('speed-fast').addEventListener('click', (e) => {
        state.gameSpeedPaused = false;
        document.querySelectorAll('.speed-btn').forEach(b => b.classList.remove('active'));
        e.target.classList.add('active');
    });

    // =====================================================================
    // 3. CANVAS + PROJECTION
    // =====================================================================
    const canvas = document.getElementById('game-canvas');
    // alpha:false + desynchronized:true -> Chrome draws straight to a GPU overlay with no
    // compositor copy; powerPreference asks for the discrete GPU where the browser honours it.
    const mainCtx = canvas.getContext('2d', { alpha: false, desynchronized: true, powerPreference: 'high-performance' });
    mainCtx.imageSmoothingQuality = 'low';
    let ctx = mainCtx;

    // Offscreen cache for the static world (rebuilt only on resize or when zoom settles)
    const worldCanvas = document.createElement('canvas');
    const worldCtx = worldCanvas.getContext('2d', { alpha: false });
    let worldDirty = true;

    // Zoom is instant: the cached world is GPU-scaled about the screen centre while you zoom,
    // then re-rendered sharply once the zoom stops for a beat.
    let renderedZoom = 1;
    let lastZoomChange = 0;
    const ZOOM_SETTLE_MS = 140;

    // Ask the browser for the discrete GPU when one exists (WebGL probe + WebGPU adapter hint).
    (function requestDiscreteGPU() {
        try {
            const probe = document.createElement('canvas');
            const gl = probe.getContext('webgl2', { powerPreference: 'high-performance' })
                || probe.getContext('webgl', { powerPreference: 'high-performance' });
            if (gl) {
                const ext = gl.getExtension('WEBGL_debug_renderer_info');
                window.__gpuRenderer = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
                const r = String(window.__gpuRenderer || '');
                window.__hwAccel = !/swiftshader|software|basic render/i.test(r);
                window.__discreteGpu = /nvidia|geforce|rtx|gtx|radeon rx|rx\s?\d{3,4}|intel.*arc/i.test(r);
                if (!window.__discreteGpu) console.warn('[gpu] running on ' + r + ' — for the discrete GPU set this browser to High performance in Windows > Graphics settings');
                const lose = gl.getExtension('WEBGL_lose_context');
                if (lose) lose.loseContext();
            }
            if (navigator.gpu && navigator.gpu.requestAdapter) {
                navigator.gpu.requestAdapter({ powerPreference: 'high-performance' })
                    .then(a => { if (a && a.info) window.__gpuAdapter = a.info.vendor + ' ' + a.info.architecture; })
                    .catch(() => { });
            }
        } catch (e) { }
    })();

    // Bigger world so the whole screen is filled with rooms + open space for future rooms
    const MAP_W = 52;
    const MAP_H = 52;

    // Backing store runs at device resolution so the scene stays crisp when zoomed.
    let bakedPanX = 0, bakedPanY = 0;             // pan the static world bitmap was last rendered at
    let panLastMove = 0;
    function resizeCanvas() {
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        canvas.width = Math.round(window.innerWidth * dpr);
        canvas.height = Math.round(window.innerHeight * dpr);
        worldCanvas.width = canvas.width;
        worldCanvas.height = canvas.height;
        worldDirty = true;
    }
    resizeCanvas();
    window.addEventListener('resize', () => { resizeCanvas(); initSnow(); });

    function getTileSize() {
        // measured against the backing store: everything is redrawn as vectors at the new scale
        const fitW = (canvas.width * 0.95) / ((MAP_W + MAP_H) / 2);
        const fitH = (canvas.height * 0.95) / ((MAP_W + MAP_H) / 4);
        const z = Math.max(0.55, Math.min(2.6, renderedZoom));
        const v = Math.floor(Math.min(fitW, fitH) * 1.15 * z);
        return Math.max(12, Math.min(180, v - (v & 1)));   // even width keeps tileH an integer
    }

    function toScreen(x, y, tileW, tileH, originX, originY) {
        return {
            x: originX + (x - y) * (tileW / 2),
            y: originY + (x + y) * (tileH / 2)
        };
    }

    // screen -> grid (for click-to-walk)
    function toGrid(px, py, tileW, tileH, originX, originY) {
        const a = (px - originX) / (tileW / 2);
        const b = (py - originY) / (tileH / 2);
        return { x: Math.floor((a + b) / 2), y: Math.floor((b - a) / 2) };
    }

    // =====================================================================
    // 4. WORLD LAYOUT
    // =====================================================================
    // 3x3 districts: top row = Study / Management / (expansion plot)
    //               mid row = Cinema / Plaza / Calendar
    //               bot row = Garden / Feast Hall / Garden
    const rooms = [
        { id: 'study', name: 'Study Department', x1: 3, y1: 3, x2: 15, y2: 15, label: 'STUDY', accent: '#ffd166' },
        { id: 'todoboard', name: 'Management / Todo', x1: 3, y1: 39, x2: 17, y2: 49, label: 'MANAGEMENT', accent: '#7ed957' },
        { id: 'entertainment', name: 'Cinema Room', x1: 3, y1: 19, x2: 15, y2: 35, label: 'CINEMA', accent: '#e8873a' },
        { id: 'calendar', name: 'Operations / Calendar', x1: 36, y1: 19, x2: 48, y2: 35, label: 'OPERATIONS', accent: '#5ec7de' },
        { id: 'feast', name: 'Feast Hall', x1: 19, y1: 39, x2: 35, y2: 51, label: 'FEAST HALL', accent: '#ffb347', door: { x1: 20, x2: 22 } },
        { id: 'quarters', name: 'Quarters', x1: 36, y1: 39, x2: 48, y2: 49, label: 'QUARTERS', accent: '#b9a8ff' }
    ];

    // one bed per account, laid out on the old expansion plot (12 slots; extra users stack on top)
    const BEDS = [];
    for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 4; c++) {
            BEDS.push({ x: 37.4 + c * 2.6, y: 40.4 + r * 3.0 });
        }
    }
    function bedForUser(u) {
        const idx = (u && typeof u.bed === 'number') ? u.bed : 0;
        return BEDS[((idx % BEDS.length) + BEDS.length) % BEDS.length];
    }

    // ---- avatar models: body, limbs, head, eyes, accessory ----
    const AVATARS = [
        { id: 'crimson-bot', name: 'Crimson', body: ['#ff3366', '#a61b3f', '#7d0f2c'], limb: ['#94a3b8', '#64748b', '#475569'], head: ['#e2e8f0', '#94a3b8', '#64748b'], eye: '#00ffcc', antenna: '#ff3366', style: 'ball' },
        { id: 'azure-bot', name: 'Azure', body: ['#3d9bff', '#1c5fb8', '#123f80'], limb: ['#9db4cc', '#6c87a6', '#4a6078'], head: ['#e6eef8', '#9fb2c9', '#6c7f96'], eye: '#7df9ff', antenna: '#3d9bff', style: 'ball' },
        { id: 'emerald-bot', name: 'Emerald', body: ['#2ecc71', '#17864a', '#0f5c33'], limb: ['#94b8a2', '#648a74', '#466653'], head: ['#e3f2e8', '#9db9a6', '#6a8775'], eye: '#b6ff8a', antenna: '#2ecc71', style: 'spike' },
        { id: 'amber-bot', name: 'Amber', body: ['#ffb020', '#bd7a0c', '#8a5707'], limb: ['#c9b08a', '#9a825d', '#6f5c3d'], head: ['#fff1d6', '#c9ad7f', '#8e774e'], eye: '#ffe066', antenna: '#ffb020', style: 'ball' },
        { id: 'violet-bot', name: 'Violet', body: ['#a55eea', '#6c35a8', '#4a2178'], limb: ['#a79bc4', '#7a6d9a', '#544a6c'], head: ['#ece4fa', '#a99cc4', '#73668e'], eye: '#e0b3ff', antenna: '#a55eea', style: 'halo' },
        { id: 'rose-bot', name: 'Rose', body: ['#ff7eb6', '#b84a7d', '#8a345c'], limb: ['#c9a9b8', '#9a7a8a', '#6f5662'], head: ['#ffe6f0', '#c9a0b2', '#906e7c'], eye: '#ffd6e7', antenna: '#ff7eb6', style: 'ball' },
        { id: 'teal-bot', name: 'Teal', body: ['#1fd1c1', '#0f8a80', '#0a5f58'], limb: ['#93bdb8', '#64898a', '#456365'], head: ['#e0f7f5', '#9cc4c0', '#6b8f8d'], eye: '#aefcf4', antenna: '#1fd1c1', style: 'spike' },
        { id: 'gold-bot', name: 'Gold', body: ['#ffd166', '#c29a2e', '#8f6f1c'], limb: ['#c4b48d', '#94835f', '#6a5c40'], head: ['#fff6dc', '#c9b78a', '#8e7e5a'], eye: '#fff3c4', antenna: '#ffd166', style: 'halo' },
        { id: 'shadow-bot', name: 'Shadow', body: ['#4b5563', '#2d3440', '#1b2028'], limb: ['#5b6472', '#3c4450', '#262c34'], head: ['#6b7480', '#474f5a', '#2e343c'], eye: '#ff4d6d', antenna: '#ff4d6d', style: 'horns' },
        { id: 'snow-bot', name: 'Snow', body: ['#e8eef5', '#a8b4c4', '#7c8898'], limb: ['#c8d0da', '#98a2b0', '#6e7884'], head: ['#ffffff', '#bcc6d2', '#8e98a6'], eye: '#4fc3ff', antenna: '#4fc3ff', style: 'ball' },
        { id: 'lava-bot', name: 'Lava', body: ['#ff5a2e', '#b8321a', '#8a2212'], limb: ['#c49b8c', '#94705f', '#6a4e40'], head: ['#ffe1d2', '#c49a84', '#8e6a56'], eye: '#ffd23f', antenna: '#ffd23f', style: 'horns' },
        { id: 'mint-bot', name: 'Mint', body: ['#7ef0c0', '#3fa87f', '#2b7457'], limb: ['#a9c9bc', '#7c9a8d', '#587066'], head: ['#e6fff5', '#9cc0af', '#6e9080'], eye: '#f4fff0', antenna: '#7ef0c0', style: 'ball' },
        { id: 'cobalt-bot', name: 'Cobalt', body: ['#2b5cff', '#1a3aa8', '#122678'], limb: ['#8f9bc4', '#5f6b96', '#404a6a'], head: ['#e0e6fa', '#9aa2c4', '#6a7190'], eye: '#9ad0ff', antenna: '#2b5cff', style: 'spike' },
        { id: 'copper-bot', name: 'Copper', body: ['#d97706', '#9a4f05', '#6f3803'], limb: ['#c4a684', '#94775a', '#6a553e'], head: ['#ffe9cc', '#c4a67f', '#8e7653'], eye: '#ffe4b0', antenna: '#d97706', style: 'ball' },
        { id: 'magenta-bot', name: 'Magenta', body: ['#e040fb', '#9c27b0', '#6a1b78'], limb: ['#b394c4', '#85679a', '#5d486c'], head: ['#f8e2ff', '#b496c4', '#7e668e'], eye: '#ffd0ff', antenna: '#e040fb', style: 'halo' },
        { id: 'lime-bot', name: 'Lime', body: ['#a3e635', '#6fa11f', '#4d7315'], limb: ['#aec48f', '#7e9462', '#586a44'], head: ['#f4ffdc', '#a8c084', '#798f5e'], eye: '#f6ffd0', antenna: '#a3e635', style: 'spike' }
    ];
    function avatarById(id) {
        return AVATARS.find(a => a.id === id) || AVATARS[0];
    }
    function paletteOf(av) {
        if (av && typeof av === 'object' && av.body) return av;
        return avatarById(av || state.user.avatarId);
    }

    // one time-spent counter per room (drives the plaques on the floor)
    rooms.forEach(r => { if (state.roomTime[r.id] == null) state.roomTime[r.id] = 0; });

    const PLAZA = { x1: 19, y1: 19, x2: 35, y2: 35 };
    const PLAZA_CX = 27, PLAZA_CY = 27;   // emergency box stands here

    // --- collision grid -------------------------------------------------
    const blocked = new Uint8Array(MAP_W * MAP_H);
    function blockTile(x, y) {
        if (x >= 0 && y >= 0 && x < MAP_W && y < MAP_H) blocked[y * MAP_W + x] = 1;
    }
    function blockRect(x1, y1, x2, y2) {
        for (let y = y1; y <= y2; y++) for (let x = x1; x <= x2; x++) blockTile(x, y);
    }
    function isBlocked(x, y) {
        if (x < 0 || y < 0 || x >= MAP_W || y >= MAP_H) return true;
        return blocked[y * MAP_W + x] === 1;
    }
    // reserve every bed footprint on the collision grid
    BEDS.forEach(b => { blockRect(Math.floor(b.x), Math.floor(b.y), Math.floor(b.x) + 1, Math.floor(b.y)); });
    // debug hook: lets the test harness probe walkable tiles
    window.__isBlocked = isBlocked;

    // rooms are open floor plates now (no walls), so only furniture and props block
    blockTile(PLAZA_CX, PLAZA_CY);   // emergency box

    // --- interaction points (walk close + press E) ----------------------
    const interactables = [
        { id: 'tv', label: 'Use the TV', x: 5.6, y: 27.0, r: 3.6, modal: 'tv-modal' },
        { id: 'calendar', label: 'Read the calendar', x: 42.0, y: 21.4, r: 3.4, modal: 'calendar-modal' },
        { id: 'todo', label: 'Open the task board', x: 5.0, y: 44.2, r: 3.2, modal: 'todo-modal' },
        { id: 'study', label: 'Use the study desk', x: 9.2, y: 5.6, r: 3.2, modal: 'study-modal' },
        { id: 'emergency', label: 'Open the emergency chest', x: PLAZA_CX, y: PLAZA_CY, r: 2.6, modal: 'emergency-modal' }
    ];

    // --- room routines: stand inside a room, press INTERACT, the avatar performs it ---
    const MAX_SEATS = 5;   // every room routine offers 5 seats; the 6th arrival has to wait
    const ACTIVITIES = {
        entertainment: { kind: 'tv', label: 'Watch a film on the sofa', icon: '🍿', seats: [
            { x: 9.2, y: 27.0 }, { x: 10.4, y: 27.0 }, { x: 11.6, y: 27.0 }, { x: 12.6, y: 27.0 }, { x: 9.4, y: 31.0 }
        ] },
        study: { kind: 'books', label: 'Study at the reading table', icon: '📚', seats: [
            { x: 7.2, y: 11.3 }, { x: 8.4, y: 10.85 }, { x: 9.6, y: 10.9 }, { x: 6.4, y: 11.0 }, { x: 10.6, y: 11.2 }
        ] },
        todoboard: { kind: 'research', label: 'Research tasks at the board', icon: '🔍', seats: [
            { x: 5.8, y: 44.25 }, { x: 7.6, y: 44.25 }, { x: 10.0, y: 44.25 }, { x: 12.0, y: 44.25 }, { x: 14.0, y: 44.25 }
        ] },
        calendar: { kind: 'plan', label: 'Brief the schedule wall', icon: '📅', seats: [
            { x: 39.2, y: 21.7 }, { x: 40.8, y: 21.7 }, { x: 42.4, y: 21.7 }, { x: 44.0, y: 21.7 }, { x: 45.6, y: 21.7 }
        ] },
        feast: { kind: 'feast', label: 'Feast at the long table', icon: '🍗', seats: [
            { x: 24.6, y: 44.35 }, { x: 26.0, y: 44.35 }, { x: 27.4, y: 44.35 }, { x: 28.8, y: 44.35 }, { x: 30.2, y: 44.35 }
        ] }
    };

    // a seat is taken when another active account reported the same room + seat on its last heartbeat
    function seatTaken(roomId, idx) {
        return (state.users || []).some(u => u && u.act && u.act.room === roomId && u.act.seat === idx &&
            !(state.me && u.id === state.me.id));
    }
    function claimSeat(roomId) {
        for (let i = 0; i < MAX_SEATS; i++) if (!seatTaken(roomId, i)) return i;
        return -1;
    }
    let presenceBeatFn = null;   // set once the heartbeat loop starts; used to push a seat change at once

    // closest walkable tile to a seat (seats sit on furniture, so the avatar walks up and slides in)
    function nearestFreeTile(x, y, maxR) {
        const cx = Math.round(x), cy = Math.round(y);
        if (!isBlocked(cx, cy)) return { x: cx, y: cy };
        const R = maxR || 7;
        let best = null, bestD = 1e9;
        for (let dy = -R; dy <= R; dy++) {
            for (let dx = -R; dx <= R; dx++) {
                const nx = cx + dx, ny = cy + dy;
                if (isBlocked(nx, ny)) continue;
                const d = dx * dx + dy * dy;
                if (d < bestD) { bestD = d; best = { x: nx, y: ny }; }
            }
        }
        return best;
    }

    // --- interact button: appears while the avatar stands inside a room -----
    const interactBtn = document.getElementById('interact-btn');
    const interactBtnMain = document.getElementById('interact-btn-main');
    const interactBtnSub = document.getElementById('interact-btn-sub');

    function activityFor(room) {
        return room ? (ACTIVITIES[room.id] || null) : null;
    }

    function startActivity() {
        if (state.activity) { stopActivity(); return; }
        const spec = activityFor(state.activeRoom);
        if (!spec) return;
        const seatIdx = claimSeat(state.activeRoom.id);
        if (seatIdx < 0) {
            state.user.bubbleText = 'All 5 seats are taken';
            setTimeout(() => { if (state.user.bubbleText === 'All 5 seats are taken') state.user.bubbleText = ''; }, 3000);
            return;
        }
        const seat = spec.seats[seatIdx];
        const spot = nearestFreeTile(seat.x, seat.y);
        if (!spot) return;
        releaseKeys();
        state.path.length = 0;
        const from = { x: Math.round(state.user.x), y: Math.round(state.user.y) };
        const path = findPath(from.x, from.y, spot.x, spot.y);
        state.path = path.length ? path : [{ x: spot.x, y: spot.y }];
        state.user.isMoving = true;
        state.pendingAct = { roomId: state.activeRoom.id, spec: spec, spot: spot, seatIdx: seatIdx };
        if (presenceBeatFn) presenceBeatFn();
        updateInteractButton();
    }

    function stopActivity() {
        const was = !!(state.activity || state.pendingAct);
        state.activity = null;
        state.pendingAct = null;
        state.path.length = 0;
        state.user.isMoving = false;
        // step back out of the seat onto the tile the avatar walked to
        state.user.renderX = state.user.x;
        state.user.renderY = state.user.y;
        if (presenceBeatFn) presenceBeatFn();
        updateInteractButton();
        return was;
    }

    function updateInteractButton() {
        if (!interactBtn) return;
        const spec = activityFor(state.activeRoom);
        let mode = 'none';
        if (state.activity) mode = 'running';
        else if (state.pendingAct) mode = 'walking';
        else if (spec) mode = 'ready';
        const sig = mode + '|' + (state.activity ? state.activity.roomId : (state.activeRoom ? state.activeRoom.id : ''));
        if (interactBtn.dataset.sig === sig) return;
        interactBtn.dataset.sig = sig;
        if (mode === 'none') {
            interactBtn.classList.add('hidden');
            return;
        }
        interactBtn.classList.remove('hidden');
        interactBtn.classList.toggle('running', mode === 'running');
        if (mode === 'running') {
            interactBtnMain.textContent = 'LEAVE';
            interactBtnSub.textContent = 'Move freely again · WASD or Esc';
        } else if (mode === 'walking') {
            interactBtnMain.textContent = 'INTERACT';
            interactBtnSub.textContent = 'Walking into position…';
        } else {
            interactBtnMain.textContent = 'INTERACT';
            interactBtnSub.textContent = spec.label;
        }
    }

    if (interactBtn) {
        interactBtn.addEventListener('click', (e) => {
            e.preventDefault();
            interactBtn.blur();
            startActivity();
        });
    }

    // --- clickable screen-space targets (boards, tv, emergency box) -----
    const hitTargets = [];
    function addHit(plane, at, u0, u1, z0, z1, modal, tileW, tileH, originX, originY) {
        const P = makeWallPlane(plane, at, tileW, tileH, originX, originY);
        const a = P(u0, z0), b = P(u1, z0), c = P(u1, z1), d = P(u0, z1);
        hitTargets.push({ corners: [a, b, c, d], modal });
    }
    function hitTarget(px, py) {
        for (const t of hitTargets) {
            const [a, b, c, d] = t.corners;
            const dx1 = b.x - a.x, dy1 = b.y - a.y;
            const dx2 = d.x - a.x, dy2 = d.y - a.y;
            const det = dx1 * dy2 - dy1 * dx2;
            if (!det) continue;
            const s = ((px - a.x) * dy2 - (py - a.y) * dx2) / det;
            const t2 = (dx1 * (py - a.y) - dy1 * (px - a.x)) / det;
            if (s >= 0 && s <= 1 && t2 >= 0 && t2 <= 1) return t;
        }
        return null;
    }

    // =====================================================================
    // 5. INPUT
    // =====================================================================
    const keysDown = {};

    // true while a gadget panel is open or a text field has focus:
    // typing W/A/S/D there must never walk the avatar
    function uiBlocksKeys() {
        if (document.querySelector('.modal-overlay:not(.hidden)')) return true;
        const ae = document.activeElement;
        if (!ae) return false;
        const isField = ae.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName);
        if (!isField) return false;
        // a field inside a hidden panel no longer owns the keyboard
        return ae.offsetParent !== null || ae.getClientRects().length > 0;
    }

    function releaseKeys() {
        for (const k in keysDown) keysDown[k] = false;
        state.user.isMoving = false;
    }

    function setZoom(z) {
        state.zoom = Math.max(0.55, Math.min(2.6, z));
        lastZoomChange = Date.now();
        const lbl = document.getElementById('zoom-reset');
        if (lbl) lbl.textContent = Math.round(state.zoom * 100) + '%';
    }

    window.addEventListener('keydown', (e) => {
        if (window.__gameBooted) { state.lastInput = Date.now(); wakeUp(); }
        if (e.code === 'Escape') {
            document.querySelectorAll('.modal-overlay').forEach(m => m.classList.add('hidden'));
            releaseKeys();
            stopActivity();
            return;
        }
        if (uiBlocksKeys()) {
            // a gadget panel or input owns the keyboard right now
            releaseKeys();
            return;
        }
        if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyW', 'KeyA', 'KeyS', 'KeyD'].includes(e.code)) {
            e.preventDefault();
            // walking away ends the routine (or cancels walking into one)
            if (state.pendingAct) state.pendingAct = null;
            if (state.activity) stopActivity();
            keysDown[e.code] = true;
            state.path.length = 0;
            state.user.isMoving = true;
        }
        if (e.code === 'KeyE') {
            const near = currentInteractable();
            if (near) openModal(near.modal);
        }
        if (e.code === 'KeyF') { e.preventDefault(); startActivity(); }
        if (e.code === 'Equal' || e.code === 'NumpadAdd') { e.preventDefault(); setZoom(state.zoom * 1.12); }
        if (e.code === 'Minus' || e.code === 'NumpadSubtract') { e.preventDefault(); setZoom(state.zoom / 1.12); }
        if (e.code === 'Digit0' || e.code === 'Numpad0') setZoom(1);
    });

    window.addEventListener('keyup', (e) => {
        keysDown[e.code] = false;
        if (!Object.keys(keysDown).some(k => keysDown[k])) state.user.isMoving = false;
    });

    // wheel zoom: the static world is re-rendered at the new scale (no bitmap stretching)
    canvas.addEventListener('wheel', (e) => {
        e.preventDefault();
        setZoom(state.zoom * Math.exp(-e.deltaY * 0.0012));
    }, { passive: false });

    document.getElementById('zoom-in').addEventListener('click', () => setZoom(state.zoom * 1.12));
    document.getElementById('zoom-out').addEventListener('click', () => setZoom(state.zoom / 1.12));
    document.getElementById('zoom-reset').addEventListener('click', () => setZoom(1));

    function tryStep(dx, dy) {
        const nx = state.user.x + dx;
        const ny = state.user.y + dy;
        if (isBlocked(nx, ny)) return false;
        state.user.x = nx;
        state.user.y = ny;
        updateZone();
        return true;
    }

    // BFS pathfinding so click-to-walk goes around walls and furniture
    function findPath(sx, sy, tx, ty) {
        if (isBlocked(tx, ty)) {
            // snap to the closest walkable neighbour
            let best = null, bestD = 1e9;
            for (let dy = -3; dy <= 3; dy++) {
                for (let dx = -3; dx <= 3; dx++) {
                    const nx = tx + dx, ny = ty + dy;
                    if (isBlocked(nx, ny)) continue;
                    const d = dx * dx + dy * dy;
                    if (d < bestD) { bestD = d; best = { x: nx, y: ny }; }
                }
            }
            if (!best) return [];
            tx = best.x; ty = best.y;
        }
        const prev = new Int32Array(MAP_W * MAP_H).fill(-1);
        const start = sy * MAP_W + sx;
        const goal = ty * MAP_W + tx;
        if (start === goal) return [];
        const q = [start];
        prev[start] = start;
        let head = 0;
        while (head < q.length) {
            const cur = q[head++];
            if (cur === goal) break;
            const cx = cur % MAP_W, cy = (cur - cx) / MAP_W;
            const nb = [[cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]];
            for (const [nx, ny] of nb) {
                if (isBlocked(nx, ny)) continue;
                const idx = ny * MAP_W + nx;
                if (prev[idx] !== -1) continue;
                prev[idx] = cur;
                q.push(idx);
            }
        }
        if (prev[goal] === -1) return [];
        const path = [];
        let cur = goal;
        while (cur !== start) {
            path.push({ x: cur % MAP_W, y: Math.floor(cur / MAP_W) });
            cur = prev[cur];
        }
        return path.reverse();
    }

    canvas.addEventListener('click', (e) => {
        const rect = canvas.getBoundingClientRect();
        const sx = rect.width ? canvas.width / rect.width : 1;
        const sy = rect.height ? canvas.height / rect.height : 1;
        const clickX = (e.clientX - rect.left) * sx;
        const clickY = (e.clientY - rect.top) * sy;
        const tileW = getTileSize();
        const tileH = tileW / 2;
        const originX = Math.round(canvas.width / 2) + Math.round(state.panX);
        const originY = Math.round(canvas.height / 2 - (MAP_W + MAP_H) * tileH / 4) + Math.round(state.panY);
        if (Date.now() < (state.suppressClickUntil || 0)) return;   // a drag just ended, not a walk click

        // 1) wall boards / TV / emergency box are clickable
        const hit = hitTarget(clickX, clickY);
        if (hit) { openModal(hit.modal); return; }

        // 2) otherwise walk there along the paths
        if (state.asleep || state.pendingSleep) wakeUp();
        else state.lastInput = Date.now();
        const g = toGrid(clickX, clickY, tileW, tileH, originX, originY);
        if (state.activity) stopActivity();
        const path = findPath(state.user.x, state.user.y, g.x, g.y);
        if (path.length) {
            state.path = path;
            state.user.isMoving = true;
        }
    });

    // ---- drag-to-pan: click and drag anywhere on the map to look around ----
    const panDrag = { active: false, id: null, sx: 0, sy: 0, ox: 0, oy: 0, moved: false };
    canvas.style.touchAction = 'none';
    canvas.style.cursor = 'grab';
    canvas.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        panDrag.active = true; panDrag.id = e.pointerId;
        panDrag.sx = e.clientX; panDrag.sy = e.clientY;
        panDrag.ox = state.panX; panDrag.oy = state.panY; panDrag.moved = false;
        try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
    });
    canvas.addEventListener('pointermove', (e) => {
        if (!panDrag.active || e.pointerId !== panDrag.id) return;
        const rect = canvas.getBoundingClientRect();
        const kx = rect.width ? canvas.width / rect.width : 1;
        const ky = rect.height ? canvas.height / rect.height : 1;
        const dx = (e.clientX - panDrag.sx) * kx, dy = (e.clientY - panDrag.sy) * ky;
        if (!panDrag.moved && Math.hypot(dx, dy) > 6) {
            panDrag.moved = true;
            canvas.style.cursor = 'grabbing';
        }
        if (!panDrag.moved) return;
        const maxX = canvas.width * 0.85, maxY = canvas.height * 0.85;
        state.panX = Math.max(-maxX, Math.min(maxX, panDrag.ox + dx));
        state.panY = Math.max(-maxY, Math.min(maxY, panDrag.oy + dy));
        panLastMove = Date.now();
        state.hover = null;
        state.lastInput = Date.now();
    });
    const endPanDrag = (e) => {
        if (!panDrag.active) return;
        if (e && e.pointerId !== undefined && e.pointerId !== panDrag.id) return;
        panDrag.active = false;
        canvas.style.cursor = 'grab';
        try { canvas.releasePointerCapture(panDrag.id); } catch (_) {}
        if (panDrag.moved) {
            state.suppressClickUntil = Date.now() + 150;
            panDrag.moved = false;
        }
    };
    canvas.addEventListener('pointerup', endPanDrag);
    canvas.addEventListener('pointercancel', endPanDrag);

    // hovered tile: white diamond destination preview
    function tileFromEvent(e) {
        const rect = canvas.getBoundingClientRect();
        const cx = (e.clientX - rect.left) * (rect.width ? canvas.width / rect.width : 1);
        const cy = (e.clientY - rect.top) * (rect.height ? canvas.height / rect.height : 1);
        const tileW = getTileSize();
        const tileH = tileW / 2;
        const originX = Math.round(canvas.width / 2) + Math.round(state.panX);
        const originY = Math.round(canvas.height / 2 - (MAP_W + MAP_H) * tileH / 4) + Math.round(state.panY);
        return toGrid(cx, cy, tileW, tileH, originX, originY);
    }
    canvas.addEventListener('mousemove', (e) => {
        if (window.__gameBooted) state.lastInput = Date.now();
        state.hover = tileFromEvent(e);
    });
    canvas.addEventListener('mouseleave', () => { state.hover = null; });
    canvas.addEventListener('wheel', () => { if (window.__gameBooted) state.lastInput = Date.now(); }, { passive: true });

    function updateZone() {
        let found = 'Hallway';
        state.activeRoom = null;
        for (const r of rooms) {
            if (state.user.x >= r.x1 && state.user.x <= r.x2 && state.user.y >= r.y1 && state.user.y <= r.y2) {
                found = r.name;
                state.activeRoom = r;
                break;
            }
        }
        state.activeZone = found;
    }
    window.__updateZone = updateZone;   // test hook

    function currentInteractable() {
        let best = null, bestD = 1e9;
        for (const it of interactables) {
            const d = Math.hypot(state.user.x - it.x, state.user.y - it.y);
            if (d <= it.r && d < bestD) { bestD = d; best = it; }
        }
        return best;
    }

    // =====================================================================
    // 6. TEXTURES (reference tile-sheet style: grass sod, dirt strata,
    //    cobble cells, plank boards, chunky cartoon bricks)
    // =====================================================================
    function hash2(a, b, c) {
        const s = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453;
        return s - Math.floor(s);
    }

    // Draws one flat face of a block. `slope` = +0.5 for the left face,
    // -0.5 for the right face (the top edge of the face is slanted).
    function drawPixelFace(x, y, w, h, baseColor, shade, pattern, seed, slope) {
        const s = seed || 0;
        const sl = slope === undefined ? 0.5 : slope;
        const topY = (dx) => sl > 0 ? y + 0.5 * dx : (sl < 0 ? y + 0.5 * (w - dx) : y);

        // ---- grass: brown soil body with a chunky green sod band on top ----
        if (pattern === 'grass') {
            // soil body
            ctx.fillStyle = '#a06a34';
            ctx.fillRect(x, y, w, h);
            // strata bands
            for (let i = 0; i < 3; i++) {
                ctx.fillStyle = i % 2 ? 'rgba(60, 32, 12, 0.22)' : 'rgba(255, 214, 150, 0.12)';
                ctx.fillRect(x, y + (i / 3) * h, w, h / 3 + 1);
            }
            // pebbles
            const pebbles = Math.max(3, Math.round(w * h / 90));
            for (let i = 0; i < pebbles; i++) {
                const px = x + hash2(i, s, 1) * (w - 3) + 1;
                const py = y + h * 0.34 + hash2(i, s, 2) * (h * 0.58);
                const r = 0.9 + hash2(i, s, 3) * 1.3;
                ctx.fillStyle = i % 3 === 0 ? 'rgba(255, 236, 200, 0.42)' : 'rgba(86, 52, 22, 0.5)';
                ctx.beginPath();
                ctx.ellipse(px, py, r, r * 0.8, 0, 0, Math.PI * 2);
                ctx.fill();
            }
            // sod band following the slanted top edge, jagged lower boundary
            const sodH = h * 0.44;
            ctx.beginPath();
            ctx.moveTo(x, topY(0));
            ctx.lineTo(x + w, topY(w));
            ctx.lineTo(x + w, topY(w) + sodH * 0.82);
            const steps = 6;
            for (let i = steps; i >= 0; i--) {
                const dx = (i / steps) * w;
                const jag = 0.62 + hash2(i, s, 7) * 0.55;
                ctx.lineTo(x + dx, topY(dx) + sodH * jag);
            }
            ctx.closePath();
            ctx.fillStyle = baseColor;
            ctx.fill();
            // sod shading: light lip along the top edge + a darker underside
            ctx.strokeStyle = 'rgba(210, 255, 150, 0.5)';
            ctx.lineWidth = 1.4;
            ctx.beginPath();
            ctx.moveTo(x + 1, topY(1) + 1.2);
            ctx.lineTo(x + w - 1, topY(w - 1) + 1.2);
            ctx.stroke();
            ctx.strokeStyle = 'rgba(20, 60, 16, 0.45)';
            ctx.beginPath();
            ctx.moveTo(x, topY(0) + sodH * 0.82);
            ctx.lineTo(x + w, topY(w) + sodH * 0.82);
            ctx.stroke();
            return;
        }

        // ---- dirt: layered soil cross-section with pebbles ----
        if (pattern === 'dirt') {
            ctx.fillStyle = baseColor;
            ctx.fillRect(x, y, w, h);
            for (let i = 0; i < 3; i++) {
                ctx.fillStyle = i % 2 ? 'rgba(70, 38, 14, 0.24)' : 'rgba(255, 226, 170, 0.14)';
                ctx.fillRect(x, y + (i / 3) * h, w, h / 3 + 1);
            }
            const pebbles = Math.max(3, Math.round(w * h / 80));
            for (let i = 0; i < pebbles; i++) {
                const px = x + hash2(i, s, 11) * (w - 3) + 1;
                const py = y + hash2(i, s, 12) * (h - 3) + 1;
                const r = 1 + hash2(i, s, 13) * 1.4;
                ctx.fillStyle = i % 3 === 0 ? 'rgba(255, 240, 205, 0.5)' : 'rgba(96, 58, 24, 0.5)';
                ctx.beginPath();
                ctx.ellipse(px, py, r, r * 0.8, 0, 0, Math.PI * 2);
                ctx.fill();
            }
            ctx.strokeStyle = 'rgba(255, 230, 180, 0.35)';
            ctx.beginPath();
            ctx.moveTo(x + 1, topY(1) + 1);
            ctx.lineTo(x + w - 1, topY(w - 1) + 1);
            ctx.stroke();
            return;
        }

        // ---- stone: grey cobble cells with mortar ----
        if (pattern === 'stone') {
            ctx.fillStyle = '#2f2a25';
            ctx.fillRect(x, y, w, h);
            const rows = Math.max(2, Math.round(h / Math.max(3, w * 0.55)));
            const sh = h / rows;
            for (let r = 0; r < rows; r++) {
                const off = (r % 2) ? w / 4 : 0;
                for (let c = -1; c < 2; c++) {
                    const sx = x + off + c * (w / 2) + 0.9;
                    const sy = y + r * sh + 0.9;
                    const sw = w / 2 - 1.8;
                    const shh = sh - 1.8;
                    if (sw <= 1 || shh <= 1) continue;
                    const t = hash2(r * 3 + c, s, 5);
                    ctx.fillStyle = baseColor;
                    ctx.fillRect(sx, sy, sw, shh);
                    ctx.fillStyle = t > 0.6 ? 'rgba(255,255,255,0.20)' : (t > 0.3 ? 'rgba(0,0,0,0.10)' : 'rgba(0,0,0,0.24)');
                    ctx.fillRect(sx, sy, sw, shh);
                    // rounded top lip + bottom shade
                    ctx.fillStyle = 'rgba(255,255,255,0.34)';
                    ctx.fillRect(sx + 1, sy, Math.max(1, sw - 2), 1);
                    ctx.fillStyle = 'rgba(0,0,0,0.34)';
                    ctx.fillRect(sx, sy + shh - 1, sw, 1);
                }
            }
            return;
        }

        // ---- planks: horizontal boards with grain ----
        if (pattern === 'planks') {
            ctx.fillStyle = baseColor;
            ctx.fillRect(x, y, w, h);
            const boards = Math.max(2, Math.round(h / Math.max(3, w * 0.42)));
            const bh = h / boards;
            for (let b = 0; b < boards; b++) {
                const t = hash2(b, s, 3);
                ctx.fillStyle = t > 0.66 ? 'rgba(255, 226, 180, 0.16)' : (t > 0.33 ? 'rgba(60, 30, 8, 0.16)' : 'rgba(0,0,0,0.06)');
                ctx.fillRect(x, y + b * bh, w, bh);
                // seam
                ctx.fillStyle = 'rgba(40, 20, 6, 0.45)';
                ctx.fillRect(x, y + b * bh, w, 1);
                ctx.fillStyle = 'rgba(255, 226, 180, 0.30)';
                ctx.fillRect(x, y + b * bh + 1, w, 1);
                // grain dashes
                for (let g = 0; g < 2; g++) {
                    const gx2 = x + hash2(b * 5 + g, s, 9) * (w - 4);
                    ctx.fillStyle = 'rgba(70, 38, 12, 0.30)';
                    ctx.fillRect(gx2, y + b * bh + bh * 0.55, 3, 1);
                }
            }
            return;
        }

        // ---- water: layered blue with wave dashes ----
        if (pattern === 'water') {
            ctx.fillStyle = baseColor;
            ctx.fillRect(x, y, w, h);
            for (let i = 0; i < 4; i++) {
                ctx.fillStyle = i % 2 ? 'rgba(255,255,255,0.10)' : 'rgba(0,40,70,0.16)';
                ctx.fillRect(x, y + (i / 4) * h, w, h / 4 + 1);
            }
            for (let i = 0; i < 3; i++) {
                const wy = y + h * (0.2 + i * 0.26);
                const wx = x + hash2(i, s, 4) * (w * 0.5);
                ctx.strokeStyle = 'rgba(200, 245, 255, 0.5)';
                ctx.lineWidth = 1.2;
                ctx.beginPath();
                ctx.moveTo(wx, wy);
                ctx.lineTo(wx + w * 0.32, wy + 1);
                ctx.stroke();
            }
            return;
        }

        // ---- leaf / wool / generic: 8x4 sub-block speckle ----
        const cols = 8;
        const rows = 4;
        const pw = w / cols;
        const ph = h / rows;
        for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
                let color = baseColor;
                const sd = (r * 7 + c * 13 + s) % 5;
                if (pattern === 'leaf' && (sd === 1 || sd === 3)) color = shade;
                else if (pattern === 'wool' && sd === 2) color = shade;
                else if (sd === 2) color = shade;
                ctx.fillStyle = color;
                ctx.fillRect(x + c * pw, y + r * ph, pw + 0.5, ph + 0.5);
            }
        }
    }

    // ---- brick side faces (chunky cartoon bricks with light mortar) ----
    function drawBrickFace(x, y, w, h, baseColor, seed) {
        const rows = Math.max(2, Math.round(h / 3.8));
        const rh = h / rows;
        const brickW = Math.max(5, w / 2);
        const mortar = 1.2;

        // light mortar bed
        ctx.fillStyle = 'rgba(226, 200, 170, 0.85)';
        ctx.fillRect(x, y, w, h);

        for (let r = 0; r < rows; r++) {
            const offset = (r % 2) ? brickW / 2 : 0;
            for (let c = -1; c < 2; c++) {
                const bx = x + offset + c * brickW + mortar * 0.5;
                const by = y + r * rh + mortar * 0.5;
                const bw = brickW - mortar;
                const bh = rh - mortar;
                if (bw < 2 || bh < 1.5) continue;

                ctx.fillStyle = baseColor;
                ctx.fillRect(bx, by, bw, bh);

                const t = hash2(r * 3 + c, seed, 4);
                ctx.fillStyle = t > 0.66 ? 'rgba(255, 220, 190, 0.26)' : (t > 0.33 ? 'rgba(0,0,0,0.10)' : 'rgba(60, 14, 8, 0.22)');
                ctx.fillRect(bx, by, bw, bh);

                // rounded top-left highlight + bottom shade (cartoon bevel)
                ctx.fillStyle = 'rgba(255, 236, 214, 0.55)';
                ctx.fillRect(bx, by, bw, 1);
                ctx.fillRect(bx, by, 1, bh);
                ctx.fillStyle = 'rgba(70, 16, 8, 0.55)';
                ctx.fillRect(bx, by + bh - 1, bw, 1);
                ctx.fillRect(bx + bw - 1, by, 1, bh);

                // one grain fleck per brick
                if (bw > 4 && bh > 3) {
                    const fx = bx + 1.5 + hash2(r, c, seed) * (bw - 4);
                    const fy = by + 1.5 + hash2(c, r, seed + 1) * (bh - 4);
                    ctx.fillStyle = 'rgba(255, 226, 200, 0.5)';
                    ctx.fillRect(fx, fy, 1.4, 1.4);
                }
            }
        }
    }

    // ---- top-face texture painted through the iso unit square ----
    function drawTopTexture(gx, gy, bx, topY, halfW, halfH, tileW, topColor, tex, seed) {
        const P = (u, v) => ({ x: bx + (u - v) * halfW, y: topY + (u + v) * halfH });
        const quad = (u1, v1, u2, v2, fill, stroke) => {
            const a = P(u1, v1), b = P(u2, v1), c = P(u2, v2), d = P(u1, v2);
            ctx.beginPath();
            ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(c.x, c.y); ctx.lineTo(d.x, d.y);
            ctx.closePath();
            if (fill) { ctx.fillStyle = fill; ctx.fill(); }
            if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.stroke(); }
        };
        const dot = (u, v, col, sw, sh) => {
            const p = P(u, v);
            ctx.fillStyle = col;
            ctx.fillRect(p.x - sw / 2, p.y - sh / 2, sw, sh);
        };

        if (tex === 'grass') {
            for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
                if ((i + j + gx + gy) % 2) quad(i / 4, j / 4, (i + 1) / 4, (j + 1) / 4, 'rgba(255,255,255,0.045)');
            }
            for (let i = 0; i < 18; i++) {
                const u = hash2(gx * 3 + i, gy * 5 + i * 2, 1);
                const v = hash2(gx * 7 + i, gy * 3 + i, 2);
                dot(u, v, i % 2 ? 'rgba(190, 240, 130, 0.6)' : 'rgba(46, 104, 32, 0.5)', 2, 3);
            }
            return;
        }
        if (tex === 'dirt') {
            for (let i = 0; i < 3; i++) quad(0, i / 3, 1, (i + 1) / 3, i % 2 ? 'rgba(255, 226, 170, 0.08)' : 'rgba(70, 40, 14, 0.10)');
            for (let i = 0; i < 12; i++) {
                const u = hash2(gx * 5 + i, gy * 9 + i, 3);
                const v = hash2(gx * 11 + i, gy * 7 + i, 4);
                const p = P(u, v);
                ctx.fillStyle = i % 2 ? 'rgba(255, 240, 205, 0.45)' : 'rgba(96, 58, 24, 0.45)';
                ctx.beginPath();
                ctx.ellipse(p.x, p.y, 1.4, 1.1, 0, 0, Math.PI * 2);
                ctx.fill();
            }
            return;
        }
        if (tex === 'stone') {
            quad(0, 0, 1, 1, '#2f2a25');
            const n = 3;
            for (let i = 0; i < n; i++) {
                for (let j = 0; j < n; j++) {
                    const pad = 0.055;
                    const u1 = i / n + pad, u2 = (i + 1) / n - pad;
                    const v1 = j / n + pad, v2 = (j + 1) / n - pad;
                    const t = hash2(i + gx * 3, j + gy * 5, 6);
                    ctx.fillStyle = topColor;
                    quad(u1, v1, u2, v2, topColor, null);
                    quad(u1, v1, u2, v2, t > 0.6 ? 'rgba(255,255,255,0.22)' : (t > 0.3 ? 'rgba(0,0,0,0.12)' : 'rgba(0,0,0,0.26)'), null);
                    // bright upper edge of each cobble
                    const a = P(u1 + 0.02, v1 + 0.02), b = P(u2 - 0.02, v1 + 0.02);
                    ctx.strokeStyle = 'rgba(255,255,255,0.34)';
                    ctx.lineWidth = 1;
                    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
                }
            }
            return;
        }
        if (tex === 'planks') {
            const n = 4;
            for (let j = 0; j < n; j++) {
                const t = hash2(j, seed, 8);
                quad(0, j / n, 1, (j + 1) / n, topColor);
                quad(0, j / n, 1, (j + 1) / n, t > 0.66 ? 'rgba(255, 226, 180, 0.16)' : (t > 0.33 ? 'rgba(70, 36, 10, 0.16)' : 'rgba(0,0,0,0.06)'));
                const a = P(0, j / n), b = P(1, j / n);
                ctx.strokeStyle = 'rgba(50, 24, 6, 0.55)';
                ctx.lineWidth = 1;
                ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
                // grain dash
                const gu = hash2(j + gx, gy + j, 9) * 0.6 + 0.15;
                const g1 = P(gu, j / n + 0.06), g2 = P(gu + 0.14, j / n + 0.06);
                ctx.strokeStyle = 'rgba(70, 38, 12, 0.35)';
                ctx.beginPath(); ctx.moveTo(g1.x, g1.y); ctx.lineTo(g2.x, g2.y); ctx.stroke();
            }
            return;
        }
        if (tex === 'water') {
            for (let i = 0; i < 4; i++) quad(0, i / 4, 1, (i + 1) / 4, i % 2 ? 'rgba(255,255,255,0.10)' : 'rgba(0, 50, 80, 0.18)');
            for (let i = 0; i < 3; i++) {
                const v = 0.18 + i * 0.28;
                const u = hash2(i + gx, gy + i * 3, 5) * 0.5;
                const a = P(u, v), b = P(u + 0.34, v);
                ctx.strokeStyle = 'rgba(210, 248, 255, 0.55)';
                ctx.lineWidth = 1.2;
                ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
            }
            return;
        }
        if (tex === 'brick') {
            const courses = 3;
            for (let i = 0; i < courses; i++) {
                const v0 = i / courses, v1 = (i + 1) / courses;
                quad(0, v0, 1, v1, i % 2 ? 'rgba(60, 14, 8, 0.16)' : 'rgba(255, 190, 160, 0.10)');
            }
            for (let i = 0; i < 14; i++) {
                const u = ((i * 37 + 11) % 97) / 97;
                const v = ((i * 53 + 7) % 89) / 89;
                dot(u, v, i % 2 ? 'rgba(255, 210, 180, 0.30)' : 'rgba(58, 12, 6, 0.28)', 1.6, 1.6);
            }
            ctx.strokeStyle = 'rgba(245, 225, 200, 0.55)';
            ctx.lineWidth = 1;
            for (let i = 1; i < courses; i++) {
                const a = P(0, i / courses), b = P(1, i / courses);
                ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
            }
            for (let i = 0; i < courses; i++) {
                const v0 = i / courses, v1 = (i + 1) / courses;
                const u = (i % 2) ? 0.5 : 0.25;
                const a = P(u, v0), b = P(u, v1);
                ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
            }
            return;
        }

        // leaf / wool / default speckle
        for (let r = 0; r < 4; r++) {
            for (let c = 0; c < 8; c++) {
                const sd = (r * 13 + c * 29 + Math.floor(gx * 7 + gy * 11)) % 11;
                if (sd > 6) continue;
                let dotColor;
                if (tex === 'leaf') dotColor = sd % 2 ? '#9ce85c' : '#4f9c2c';
                else if (tex === 'wool') dotColor = sd % 2 ? 'rgba(255,255,255,0.16)' : 'rgba(0,0,0,0.14)';
                else dotColor = 'rgba(255,255,255,0.1)';
                dot((c + 0.5) / 8, (r + 0.5) / 4, dotColor, Math.max(1.5, tileW / 36), Math.max(1.5, tileW / 36));
            }
        }
    }

    // Dense T-RPG style block with fine sub-block texture and dark outlines
    function drawBlock(gx, gy, tileW, tileH, originX, originY, z, topColor, leftColor, rightColor, textureType, blockHeight, size, seedOverride) {
        const pt = toScreen(gx, gy, tileW, tileH, originX, originY);
        if (size && size !== 1) { tileW = tileW * size; tileH = tileH * size; }
        const bx = pt.x;
        const by = pt.y - z;

        const halfW = tileW / 2;
        const halfH = tileH / 2;
        const blockH = blockHeight !== undefined ? blockHeight : tileW * 0.34;
        const outline = '#171310';
        const seed = seedOverride !== undefined ? seedOverride : Math.floor(gx * 131 + gy * 17) + 3;
        // when baking a sprite the block is drawn at tile (0,0); fake texture coords keep pattern variation
        const texGx = seedOverride !== undefined ? (seed * 7) % 97 : gx;
        const texGy = seedOverride !== undefined ? (seed * 13) % 89 : gy;

        // --- Top face ---
        ctx.beginPath();
        ctx.moveTo(bx, by - blockH);
        ctx.lineTo(bx + halfW, by + halfH - blockH);
        ctx.lineTo(bx, by + tileH - blockH);
        ctx.lineTo(bx - halfW, by + halfH - blockH);
        ctx.closePath();
        ctx.fillStyle = topColor;
        ctx.fill();
        ctx.strokeStyle = outline;
        ctx.lineWidth = 1.2;
        ctx.stroke();

        ctx.save();
        ctx.clip();
        drawTopTexture(texGx, texGy, bx, by - blockH, halfW, halfH, tileW, topColor, textureType, seed);

        // Top-edge bevel highlight
        ctx.strokeStyle = 'rgba(255,255,255,0.38)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(bx - halfW + 2, by + halfH - blockH);
        ctx.lineTo(bx, by - blockH + 1);
        ctx.lineTo(bx + halfW - 2, by + halfH - blockH);
        ctx.stroke();
        ctx.restore();

        // --- Left face ---
        ctx.beginPath();
        ctx.moveTo(bx - halfW, by + halfH - blockH);
        ctx.lineTo(bx, by + tileH - blockH);
        ctx.lineTo(bx, by + tileH);
        ctx.lineTo(bx - halfW, by + halfH);
        ctx.closePath();
        ctx.fillStyle = leftColor;
        ctx.fill();
        ctx.strokeStyle = outline;
        ctx.lineWidth = 1.2;
        ctx.stroke();

        ctx.save();
        ctx.clip();
        if (textureType === 'brick') drawBrickFace(bx - halfW, by + halfH - blockH, halfW, blockH, leftColor, seed);
        else drawPixelFace(bx - halfW, by + halfH - blockH, halfW, blockH, leftColor, 'rgba(0,0,0,0.22)', textureType, seed, 0.5);
        ctx.restore();

        // --- Right face ---
        ctx.beginPath();
        ctx.moveTo(bx + halfW, by + halfH - blockH);
        ctx.lineTo(bx, by + tileH - blockH);
        ctx.lineTo(bx, by + tileH);
        ctx.lineTo(bx + halfW, by + halfH);
        ctx.closePath();
        ctx.fillStyle = rightColor;
        ctx.fill();
        ctx.strokeStyle = outline;
        ctx.lineWidth = 1.2;
        ctx.stroke();

        ctx.save();
        ctx.clip();
        if (textureType === 'brick') drawBrickFace(bx, by + halfH - blockH, halfW, blockH, rightColor, seed + 7);
        else drawPixelFace(bx, by + halfH - blockH, halfW, blockH, rightColor, 'rgba(0,0,0,0.28)', textureType, seed + 7, -0.5);
        ctx.restore();

        // Special textures
        if (textureType === 'bookshelf') {
            ctx.fillStyle = '#d94f4f'; ctx.fillRect(bx - halfW + 5, by + halfH - blockH + 4, 3, blockH - 8);
            ctx.fillStyle = '#e8c547'; ctx.fillRect(bx - halfW + 9, by + halfH - blockH + 4, 3, blockH - 8);
            ctx.fillStyle = '#5ab552'; ctx.fillRect(bx - halfW + 13, by + halfH - blockH + 4, 3, blockH - 8);
            ctx.fillStyle = '#4a90d9'; ctx.fillRect(bx + 2, by + halfH - blockH + 4, 3, blockH - 8);
            ctx.fillStyle = '#c76b98'; ctx.fillRect(bx + 6, by + halfH - blockH + 4, 3, blockH - 8);
        }
    }

    // =====================================================================
    // 6b. SHADOWS — soft isometric cast shadows so props read as standing
    // =====================================================================
    // (x1,y1)-(x2,y2) are grid coords of the footprint the shadow covers
    function drawShadowRect(x1, y1, x2, y2, tileW, tileH, originX, originY, alpha) {
        const p = toScreen((x1 + x2) / 2, (y1 + y2) / 2, tileW, tileH, originX, originY);
        const rx = ((x2 - x1) + (y2 - y1)) * tileW * 0.25 * 1.04;
        const ry = rx * 0.5;
        const ox = rx * 0.12, oy = tileH * 0.10;   // nudged away from the key light (top-left)
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.fillStyle = '#0a0705';
        ctx.beginPath();
        ctx.moveTo(p.x + ox, p.y - ry + oy);
        ctx.lineTo(p.x + rx + ox, p.y + oy);
        ctx.lineTo(p.x + ox, p.y + ry + oy);
        ctx.lineTo(p.x - rx + ox, p.y + oy);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
    }

    // =====================================================================
    // 7. TREES
    // =====================================================================
    function drawTree(gx, gy, tileW, tileH, originX, originY, variant) {
        const vSeed = variant === undefined ? undefined : variant * 131 + 3;
        drawShadowRect(gx - 0.6, gy - 0.6, gx + 0.6, gy + 0.6, tileW, tileH, originX, originY, 0.36);
        drawBlock(gx, gy, tileW, tileH, originX, originY, 0, '#8a5a2c', '#6b3e19', '#4a2a10', 'planks', tileW * 0.5, 1, vSeed);
        drawBlock(gx, gy, tileW, tileH, originX, originY, tileW * 0.5, '#76c442', '#327320', '#1e4612', 'leaf', tileW * 0.26, 1, vSeed === undefined ? undefined : vSeed + 11);
        drawBlock(gx, gy, tileW, tileH, originX, originY, tileW * 0.76, '#98e255', '#4fa32e', '#2f7a1d', 'leaf', tileW * 0.26, 1, vSeed === undefined ? undefined : vSeed + 23);
    }

    // =====================================================================
    // 8. CHARACTER (kept as-is from the previous build)
    // =====================================================================
    function drawIsoCube(cx, cy, hw, h, topColor, leftColor, rightColor) {
        const hh = hw / 2;
        const outline = '#171310';

        // Top face (bright diamond)
        ctx.beginPath();
        ctx.moveTo(cx, cy - hh);
        ctx.lineTo(cx + hw, cy);
        ctx.lineTo(cx, cy + hh);
        ctx.lineTo(cx - hw, cy);
        ctx.closePath();
        ctx.fillStyle = topColor;
        ctx.fill();

        // Sub-block speckle on the top face
        ctx.fillStyle = 'rgba(255,255,255,0.22)';
        ctx.fillRect(cx - Math.max(1, hw * 0.25), cy - Math.max(1, hh * 0.2), Math.max(1.5, hw * 0.3), Math.max(1.5, hh * 0.3));

        ctx.strokeStyle = outline;
        ctx.lineWidth = 1;
        ctx.stroke();

        // Left face (medium tone)
        ctx.beginPath();
        ctx.moveTo(cx - hw, cy);
        ctx.lineTo(cx, cy + hh);
        ctx.lineTo(cx, cy + hh + h);
        ctx.lineTo(cx - hw, cy + h);
        ctx.closePath();
        ctx.fillStyle = leftColor;
        ctx.fill();
        ctx.strokeStyle = outline;
        ctx.stroke();

        // Right face (dark tone)
        ctx.beginPath();
        ctx.moveTo(cx + hw, cy);
        ctx.lineTo(cx, cy + hh);
        ctx.lineTo(cx, cy + hh + h);
        ctx.lineTo(cx + hw, cy + h);
        ctx.closePath();
        ctx.fillStyle = rightColor;
        ctx.fill();
        ctx.strokeStyle = outline;
        ctx.stroke();

        // Bright bevel highlight on the two front top edges (3D read)
        ctx.strokeStyle = 'rgba(255,255,255,0.4)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(cx - hw + 1, cy);
        ctx.lineTo(cx, cy + hh - 1);
        ctx.lineTo(cx + hw - 1, cy);
        ctx.stroke();

        // Dark vertical crease between the two side faces
        ctx.strokeStyle = 'rgba(0,0,0,0.5)';
        ctx.beginPath();
        ctx.moveTo(cx, cy + hh);
        ctx.lineTo(cx, cy + hh + h);
        ctx.stroke();
    }

    function drawRobot(gx, gy, tileW, tileH, originX, originY, av, isMoving, statusIcon, name, bubble) {
        const pal = paletteOf(av);
        const pt = toScreen(gx, gy, tileW, tileH, originX, originY);
        const bx = pt.x;
        const by = pt.y;
        const dispName = String(name || state.user.name || 'Guest');

        // Cast shadow: a tight contact shadow + a wider soft penumbra
        ctx.fillStyle = 'rgba(0, 0, 0, 0.40)';
        ctx.beginPath();
        ctx.ellipse(bx + tileW * 0.03, by + tileH / 2 + 1, tileW * 0.34, tileH * 0.2, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(0, 0, 0, 0.20)';
        ctx.beginPath();
        ctx.ellipse(bx + tileW * 0.06, by + tileH / 2 + 2, tileW * 0.44, tileH * 0.26, 0, 0, Math.PI * 2);
        ctx.fill();

        // Walk animation
        const phase = Date.now() * 0.025;
        const legSwing = isMoving ? Math.sin(phase) * tileW * 0.12 : 0;
        const armSwing = isMoving ? Math.cos(phase) * tileW * 0.12 : 0;
        const bob = isMoving ? Math.abs(Math.sin(phase)) * tileW * 0.04 : 0;

        // Character uses the same isometric voxel cube style as the world blocks
        const hw = tileW * 0.21;
        const baseY = by + tileH * 0.2 - bob;

        // Two legs (isometric cubes, animated when walking)
        drawIsoCube(bx - hw * 0.8, baseY - legSwing, hw * 0.85, tileW * 0.26, pal.limb[1], pal.limb[2], '#2b3440');
        drawIsoCube(bx + hw * 0.8, baseY + legSwing, hw * 0.85, tileW * 0.26, pal.limb[1], pal.limb[2], '#2b3440');

        // Torso (larger isometric cube)
        const torsoY = baseY - tileW * 0.32;
        drawIsoCube(bx, torsoY, hw * 1.35, tileW * 0.34, pal.body[0], pal.body[1], pal.body[2]);
        // Chest light placed on the iso left face
        ctx.fillStyle = pal.eye;
        ctx.fillRect(bx - hw * 1.0, torsoY + hw * 0.45, Math.max(2, hw * 0.45), Math.max(2, hw * 0.45));

        // Arms (cubes on either side, swinging opposite)
        drawIsoCube(bx - hw * 1.95, torsoY + armSwing, hw * 0.6, tileW * 0.28, pal.limb[0], pal.limb[1], pal.limb[2]);
        drawIsoCube(bx + hw * 1.95, torsoY - armSwing, hw * 0.6, tileW * 0.28, pal.limb[0], pal.limb[1], pal.limb[2]);

        // Head (isometric cube)
        const headY = torsoY - tileW * 0.42;
        drawIsoCube(bx, headY, hw * 1.2, tileW * 0.28, pal.head[0], pal.head[1], pal.head[2]);

        // Glowing eyes placed on the two iso front faces of the head cube
        ctx.fillStyle = pal.eye;
        ctx.fillRect(bx - hw * 0.62, headY + hw * 0.3, Math.max(2, hw * 0.36), Math.max(2, hw * 0.36));
        ctx.fillRect(bx + hw * 0.2, headY + hw * 0.3, Math.max(2, hw * 0.36), Math.max(2, hw * 0.36));

        // Antenna / accessory: each avatar model has its own silhouette
        const style = pal.style || 'ball';
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 1.5;
        if (style === 'ball') {
            ctx.beginPath();
            ctx.moveTo(bx, headY - hw * 0.6);
            ctx.lineTo(bx, headY - hw * 0.6 - 8);
            ctx.stroke();
            ctx.fillStyle = pal.antenna;
            ctx.beginPath();
            ctx.arc(bx, headY - hw * 0.6 - 9, 3, 0, Math.PI * 2);
            ctx.fill();
        } else if (style === 'spike') {
            ctx.beginPath();
            ctx.moveTo(bx, headY - hw * 0.6);
            ctx.lineTo(bx, headY - hw * 0.6 - 11);
            ctx.stroke();
            ctx.fillStyle = pal.antenna;
            ctx.beginPath();
            ctx.moveTo(bx, headY - hw * 0.6 - 16);
            ctx.lineTo(bx + 4, headY - hw * 0.6 - 7);
            ctx.lineTo(bx - 4, headY - hw * 0.6 - 7);
            ctx.closePath();
            ctx.fill();
        } else if (style === 'halo') {
            ctx.strokeStyle = pal.antenna;
            ctx.lineWidth = 2.5;
            ctx.beginPath();
            ctx.ellipse(bx, headY - hw * 0.95, hw * 0.9, hw * 0.32, 0, 0, Math.PI * 2);
            ctx.stroke();
        } else if (style === 'horns') {
            ctx.strokeStyle = pal.antenna;
            ctx.lineWidth = 2.5;
            ctx.beginPath();
            ctx.moveTo(bx - hw * 0.75, headY - hw * 0.45); ctx.lineTo(bx - hw * 1.05, headY - hw * 1.1);
            ctx.moveTo(bx + hw * 0.75, headY - hw * 0.45); ctx.lineTo(bx + hw * 1.05, headY - hw * 1.1);
            ctx.stroke();
        }

        const topY = headY - hw * 0.6 - 16;

        // Name tag
        const tagW = Math.max(46, Math.min(110, dispName.length * 5.2 + 12));
        ctx.fillStyle = 'rgba(20, 16, 12, 0.9)';
        ctx.fillRect(bx - tagW / 2, topY - 36, tagW, 13);
        ctx.strokeStyle = '#171310';
        ctx.strokeRect(bx - tagW / 2, topY - 36, tagW, 13);
        ctx.fillStyle = '#ffd166';
        ctx.font = '7px "Press Start 2P"';
        ctx.textAlign = 'center';
        ctx.fillText(dispName.substring(0, 14), bx, topY - 27);
        ctx.textAlign = 'left';

        // Chat bubble
        const bub = (bubble != null) ? bubble : (name ? '' : state.user.bubbleText);
        if (bub) {
            const bw = Math.max(90, bub.length * 7);
            ctx.fillStyle = 'rgba(20, 16, 12, 0.95)';
            ctx.fillRect(bx - bw / 2, topY - 62, bw, 18);
            ctx.strokeStyle = '#7ed957';
            ctx.strokeRect(bx - bw / 2, topY - 62, bw, 18);
            ctx.fillStyle = '#fff7e6';
            ctx.font = '10px sans-serif';
            ctx.fillText(bub, bx - bw / 2 + 5, topY - 50);
        }
    }

    // A robot asleep in its bed: head on the pillow, blanket over the body, Zzz drifting up
    function drawSleepingRobot(gx, gy, tileW, tileH, originX, originY, av, name, now, offline) {
        const pal = paletteOf(av);
        const u = tileW;
        const pt = toScreen(gx - 0.42, gy, tileW, tileH, originX, originY);   // pillow end (west)
        const hx = pt.x, hy = pt.y;
        const dispName = String(name || 'Guest');

        // blanket over the body, tinted by the avatar's body colour
        ctx.save();
        ctx.globalAlpha = 0.94;
        const b0 = toScreen(gx - 0.05, gy, tileW, tileH, originX, originY);
        const b1 = toScreen(gx + 0.85, gy, tileW, tileH, originX, originY);
        drawIsoCube((b0.x + b1.x) / 2, (b0.y + b1.y) / 2 - u * 0.06, u * 0.44, u * 0.2, pal.body[0], pal.body[1], pal.body[2]);
        ctx.restore();

        // head on the pillow
        const headX = hx + u * 0.16, headY = hy - u * 0.28;
        drawIsoCube(headX, headY, u * 0.2, u * 0.16, pal.head[0], pal.head[1], pal.head[2]);
        // closed eyes
        ctx.strokeStyle = pal.eye;
        ctx.lineWidth = Math.max(1, u * 0.025);
        ctx.beginPath();
        ctx.moveTo(headX - u * 0.12, headY + u * 0.005); ctx.lineTo(headX - u * 0.055, headY + u * 0.005);
        ctx.moveTo(headX + u * 0.02, headY + u * 0.005); ctx.lineTo(headX + u * 0.085, headY + u * 0.005);
        ctx.stroke();

        // Zzz drifting up and fading
        ctx.save();
        ctx.font = 'bold ' + Math.max(8, Math.round(u * 0.16)) + 'px "Press Start 2P", monospace';
        for (let i = 0; i < 3; i++) {
            const ph = ((now * 0.00045 + i * 0.33) % 1);
            const zx = headX + u * (0.25 + ph * 0.45 + i * 0.04);
            const zy = headY - u * (0.35 + ph * 0.75);
            ctx.globalAlpha = Math.max(0, 1 - ph) * 0.95;
            ctx.fillStyle = i === 1 ? pal.eye : '#eaf6ff';
            ctx.fillText('z', zx, zy);
        }
        ctx.restore();

        // name tag + offline marker
        const tagW = Math.max(46, Math.min(110, dispName.length * 5.2 + 24));
        const ty = headY - u * 1.25;
        ctx.fillStyle = 'rgba(20, 16, 12, 0.9)';
        ctx.fillRect(headX - tagW / 2, ty, tagW, 13);
        ctx.strokeStyle = offline ? '#8a94a6' : '#171310';
        ctx.strokeRect(headX - tagW / 2, ty, tagW, 13);
        ctx.fillStyle = offline ? '#aeb8c8' : '#ffd166';
        ctx.font = '7px "Press Start 2P"';
        ctx.textAlign = 'center';
        ctx.fillText((offline ? 'ᶻ ' : '') + dispName.substring(0, 12), headX, ty + 9);
        ctx.textAlign = 'left';
    }

    // A voxel bed: frame, mattress, pillow, folded blanket (static; drawn with the furniture)
    function drawBed(gx, gy, tileW, tileH, originX, originY, tint) {
        const u = tileW;
        const p = toScreen(gx + 0.5, gy + 0.5, tileW, tileH, originX, originY);
        const hw = u * 0.44;
        // frame
        drawIsoCube(p.x - hw * 1.02, p.y + u * 0.06, hw * 0.9, u * 0.2, '#5a4630', '#3f3020', '#2a2014');
        drawIsoCube(p.x + hw * 1.02, p.y + u * 0.06, hw * 0.9, u * 0.2, '#5a4630', '#3f3020', '#2a2014');
        drawIsoCube(p.x, p.y - u * 0.02, hw * 1.02, u * 0.16, '#7a5f40', '#584327', '#3a2b18');
        // mattress
        drawIsoCube(p.x, p.y - u * 0.16, hw * 0.92, u * 0.14, '#eae3d4', '#c9c0ae', '#a59c89');
        // pillow at the west end
        drawIsoCube(p.x - hw * 0.62, p.y - u * 0.3, hw * 0.42, u * 0.1, '#ffffff', '#dcd8ce', '#b9b4a8');
        // blanket
        drawIsoCube(p.x + hw * 0.3, p.y - u * 0.3, hw * 0.58, u * 0.1, tint || '#7f8fa6', '#5f6d82', '#465166');
        // headboard posts
        drawIsoCube(p.x - hw * 1.05, p.y - u * 0.42, u * 0.06, u * 0.34, '#8a5a2c', '#6b4220', '#4a2c13');
        drawIsoCube(p.x - hw * 0.7, p.y - u * 0.22, u * 0.05, u * 0.26, '#8a5a2c', '#6b4220', '#4a2c13');
    }

    // =====================================================================
    // 8b. ROOM ROUTINES: the avatar performs a room-specific animation
    // =====================================================================
    function drawActivityRobot(act, tileW, tileH, originX, originY, now, who) {
        const W = who || state.user;
        const pt = toScreen(W.renderX, W.renderY, tileW, tileH, originX, originY);
        const bx = pt.x, by = pt.y;
        const u = tileW;
        const hw = u * 0.21;
        const kind = act.spec.kind;
        const t = act.t;
        if (kind === 'sleep') {
            drawSleepingRobot(W.renderX, W.renderY, tileW, tileH, originX, originY,
                W.avatarId, W.name, now, false);
            return;
        }
        const pal = paletteOf(W.avatarId);
        const color = W.color;
        const SKIN = pal.limb[1], SKIN_L = pal.limb[0], SKIN_D = pal.limb[2], DARK = '#2b3440';

        // screen offset of a (dx,dy) tile step, in isometric
        const fw = (dx, dy) => ({ x: (dx - dy) * u * 0.5, y: (dx + dy) * u * 0.25 });

        // contact shadow
        ctx.fillStyle = 'rgba(0,0,0,0.36)';
        ctx.beginPath();
        ctx.ellipse(bx + u * 0.04, by + tileH * 0.5 + 1, u * 0.38, tileH * 0.19, 0, 0, Math.PI * 2);
        ctx.fill();

        // a limb drawn as three chunky cubes so a raised arm reads as an arm
        const drawArm = (x0, y0, x1, y1, w) => {
            for (let i = 1; i <= 3; i++) {
                const f = i / 3;
                drawIsoCube(x0 + (x1 - x0) * f, y0 + (y1 - y0) * f, w, w * 1.15, SKIN_L, SKIN, SKIN_D);
            }
        };
        const legsStanding = () => {
            drawIsoCube(bx - hw * 0.8, baseY, hw * 0.85, u * 0.26, SKIN, SKIN_D, DARK);
            drawIsoCube(bx + hw * 0.8, baseY, hw * 0.85, u * 0.26, SKIN, SKIN_D, DARK);
        };
        const torso = (torsoY) => {
            drawIsoCube(bx, torsoY, hw * 1.35, u * 0.33, pal.body[0], pal.body[1], pal.body[2]);
            ctx.fillStyle = pal.eye;
            ctx.fillRect(bx - hw, torsoY + hw * 0.45, Math.max(2, hw * 0.42), Math.max(2, hw * 0.42));
        };
        const head = (headY) => {
            drawIsoCube(bx, headY, hw * 1.2, u * 0.27, pal.head[0], pal.head[1], pal.head[2]);
            ctx.fillStyle = pal.eye;
            ctx.fillRect(bx - hw * 0.62, headY + hw * 0.3, Math.max(2, hw * 0.34), Math.max(2, hw * 0.34));
            ctx.fillRect(bx + hw * 0.2, headY + hw * 0.3, Math.max(2, hw * 0.34), Math.max(2, hw * 0.34));
        };

        const sitting = kind === 'tv' || kind === 'feast' || kind === 'books';
        let baseY = by + tileH * 0.2 - (sitting ? u * 0.03 : 0);
        let topY = by - u * 1.0;

        if (kind === 'tv') {
            // ---------- sitting on the sofa, watching the cinema wall ----------
            const F = fw(-0.42, 0);
            const hipY = baseY - u * 0.1;
            drawIsoCube(bx + F.x * 0.55 - hw * 0.66, hipY + u * 0.09, hw * 0.7, u * 0.15, SKIN, SKIN_D, DARK);
            drawIsoCube(bx + F.x * 0.55 + hw * 0.66, hipY + u * 0.09, hw * 0.7, u * 0.15, SKIN, SKIN_D, DARK);
            drawIsoCube(bx + F.x * 1.25 - hw * 0.66, hipY + u * 0.2, hw * 0.56, u * 0.2, SKIN, SKIN_D, DARK);
            drawIsoCube(bx + F.x * 1.25 + hw * 0.66, hipY + u * 0.2, hw * 0.56, u * 0.2, SKIN, SKIN_D, DARK);

            const torsoY = hipY - u * 0.32;
            torso(torsoY);

            // popcorn bowl held in both hands, kernels pop on a loop
            const bowlX = bx + F.x * 0.95;
            const bowlY = torsoY + u * 0.16 + Math.sin(t * 2.2) * u * 0.012;
            drawIsoCube(bowlX, bowlY, hw * 0.8, u * 0.14, '#f8f4e8', '#d9d2c2', '#b8b0a0');
            drawIsoCube(bowlX, bowlY - u * 0.035, hw * 0.52, u * 0.05, '#ffd166', '#e8a93a', '#b8801f');
            const pop = (t * 1.6) % 1;
            if (pop < 0.5) {
                drawIsoCube(bowlX + (pop - 0.25) * u * 0.5, bowlY - u * 0.09 - pop * u * 0.26,
                    hw * 0.16, u * 0.06, '#fff7d6', '#ffd166', '#c98a3a');
            }
            drawArm(bx - hw * 1.5, torsoY + u * 0.14, bowlX - hw * 0.55, bowlY + u * 0.04, hw * 0.5);
            drawArm(bx + hw * 1.5, torsoY + u * 0.14, bowlX + hw * 0.55, bowlY + u * 0.04, hw * 0.5);

            const headY = torsoY - u * 0.4 + Math.sin(t * 1.35) * u * 0.012;
            head(headY);

            // screen light spilling onto the robot
            const flick = 0.10 + 0.06 * Math.sin(t * 5.3) + 0.04 * Math.sin(t * 11.7);
            ctx.fillStyle = `rgba(150, 220, 255, ${Math.max(0.02, flick)})`;
            ctx.beginPath();
            ctx.ellipse(bx + F.x * 0.9, torsoY + u * 0.05, u * 0.5, u * 0.42, 0, 0, Math.PI * 2);
            ctx.fill();
            topY = headY - u * 0.6;

        } else if (kind === 'books') {
            // ---------- seated at the study table, reading a book and turning pages ----------
            const F = fw(0.42, 0);
            const hipY = baseY - u * 0.1;
            drawIsoCube(bx + F.x * 0.55 - hw * 0.66, hipY + u * 0.09, hw * 0.7, u * 0.15, SKIN, SKIN_D, DARK);
            drawIsoCube(bx + F.x * 0.55 + hw * 0.66, hipY + u * 0.09, hw * 0.7, u * 0.15, SKIN, SKIN_D, DARK);
            drawIsoCube(bx + F.x * 1.25 - hw * 0.66, hipY + u * 0.3, hw * 0.56, u * 0.2, SKIN, SKIN_D, DARK);
            drawIsoCube(bx + F.x * 1.25 + hw * 0.66, hipY + u * 0.3, hw * 0.56, u * 0.2, SKIN, SKIN_D, DARK);

            const torsoY = hipY - u * 0.32;
            torso(torsoY);

            // open book lying on the table in front of the robot
            const bkX = bx + F.x * 0.95, bkY = torsoY + u * 0.17;
            drawIsoCube(bkX, bkY + u * 0.02, hw * 1.28, u * 0.05, '#7a3b2a', '#5a281c', '#3e1a12');
            drawIsoCube(bkX, bkY, hw * 1.16, u * 0.07, '#f8f1dc', '#d9cfb4', '#b8ab8c');
            // centre gutter of the open pages
            ctx.strokeStyle = 'rgba(120,100,70,0.55)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(bkX, bkY - u * 0.06);
            ctx.lineTo(bkX, bkY + u * 0.06);
            ctx.stroke();

            // a page lifting and settling every couple of seconds
            const flip = (t % 2.6) / 2.6;
            if (flip < 0.3) {
                const a = flip / 0.3;
                ctx.save();
                ctx.fillStyle = '#fffdf2';
                ctx.strokeStyle = '#b8ab8c';
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.moveTo(bkX, bkY - u * 0.04);
                ctx.quadraticCurveTo(bkX - hw * 0.25, bkY - u * (0.06 + 0.24 * Math.sin(Math.PI * a)), bkX - hw * 1.02, bkY - u * 0.03);
                ctx.lineTo(bkX - hw * 1.02, bkY + u * 0.03);
                ctx.lineTo(bkX, bkY + u * 0.03);
                ctx.closePath();
                ctx.fill();
                ctx.stroke();
                ctx.restore();
            }

            // hands resting on the book's edges
            drawArm(bx - hw * 1.5, torsoY + u * 0.16, bkX - hw * 0.9, bkY, hw * 0.46);
            drawArm(bx + hw * 1.5, torsoY + u * 0.16, bkX + hw * 0.9, bkY, hw * 0.46);

            // head bowed slightly, nodding as it reads
            const headY = torsoY - u * 0.4 + Math.sin(t * 1.3) * u * 0.012;
            head(headY);
            topY = headY - u * 0.6;

        } else if (kind === 'research') {
            // ---------- researching at the task board: writing, notes, magnifier ----------
            const torsoY = baseY - u * 0.32;
            legsStanding();
            torso(torsoY);

            const P = makeWallPlane('x', 3.03, tileW, tileH, originX, originY);

            // sticky notes popping onto the board
            const noteCols = ['#ffd166', '#7ed957', '#5ec7de', '#ff8a5c', '#b06fe0'];
            for (let i = 0; i < 5; i++) {
                const pu = 41.0 + i * 1.1;
                const pz = u * (1.95 + (i % 2) * 0.4);
                const born = ((t * 0.45 + i * 0.31) % 1);
                const a = born < 0.14 ? born / 0.14 : 1;
                blockQuad(P, pu, pu + 0.52 * a, pz, pz + u * 0.42 * a, noteCols[i % 5], 'rgba(0,0,0,0.35)', null);
            }

            // writing hand sweeps across the board
            const wu = 40.3 + Math.abs(Math.sin(t * 0.9)) * 1.9;
            const wz = u * (1.2 + 0.32 * (0.5 + 0.5 * Math.sin(t * 2.3)));
            const bp = P(wu, wz);
            drawArm(bx + hw * 1.4, torsoY - u * 0.04, bp.x, bp.y, hw * 0.5);
            drawIsoCube(bp.x, bp.y, hw * 0.22, u * 0.07, '#f1f5f9', '#c9d3dd', '#93a1af');

            // chalk trail left by the marker
            for (let i = 0; i < 4; i++) {
                const k = (t * 0.35 + i * 0.25) % 1;
                blockQuad(P, wu - 1.1 + i * 0.28, wu - 0.86 + i * 0.28, wz - u * 0.12, wz - u * 0.07,
                    `rgba(255,255,255,${(1 - k) * 0.6})`, null, null);
            }

            // clipboard in the other hand
            drawArm(bx - hw * 1.4, torsoY, bx - hw * 1.75, torsoY + u * 0.3, hw * 0.5);
            drawIsoCube(bx - hw * 2.0, torsoY + u * 0.36, hw * 0.72, u * 0.075, '#f4ead6', '#d9cdb4', '#b8ab90');
            drawIsoCube(bx - hw * 2.0, torsoY + u * 0.3, hw * 0.6, u * 0.05, '#5ec7de', '#2e84a6', '#1d556b');

            // magnifier raised to the eye now and then
            const magP = (t % 5.2) / 5.2;
            const headY = torsoY - u * 0.42;
            if (magP > 0.55 && magP < 0.82) {
                const k = Math.sin(((magP - 0.55) / 0.27) * Math.PI);
                const mxx = bx + u * 0.34, myy = headY + u * 0.1;
                ctx.strokeStyle = '#cbd5e1';
                ctx.lineWidth = Math.max(1.5, u * 0.035);
                ctx.beginPath();
                ctx.arc(mxx, myy - u * 0.1, u * 0.16 * k, 0, Math.PI * 2);
                ctx.stroke();
                ctx.fillStyle = 'rgba(190, 240, 255, 0.28)';
                ctx.beginPath();
                ctx.arc(mxx, myy - u * 0.1, u * 0.16 * k, 0, Math.PI * 2);
                ctx.fill();
                ctx.beginPath();
                ctx.moveTo(mxx + u * 0.1 * k, myy - u * 0.02);
                ctx.lineTo(mxx + u * 0.2 * k, myy + u * 0.1);
                ctx.stroke();
            }
            head(headY);
            topY = headY - u * 0.6;

        } else if (kind === 'plan') {
            // ---------- briefing the calendar wall with a pointer ----------
            const torsoY = baseY - u * 0.32;
            legsStanding();
            torso(torsoY);
            drawArm(bx - hw * 1.4, torsoY, bx - hw * 2.0, torsoY + u * 0.24, hw * 0.48);

            const P = makeWallPlane('y', 19.97, tileW, tileH, originX, originY);
            const du = 40.4 + 3.4 * Math.sin(t * 0.55);
            const dz = u * (2.0 + 0.85 * Math.sin(t * 0.9 + 1));
            const tip = P(du, dz);
            const handX = bx + (tip.x - bx) * 0.62;
            const handY = torsoY - u * 0.14 + (tip.y - torsoY) * 0.5;
            drawArm(bx + hw * 1.4, torsoY - u * 0.04, handX, handY, hw * 0.48);
            // pointer stick
            ctx.strokeStyle = '#8a6034';
            ctx.lineWidth = Math.max(2, u * 0.05);
            ctx.beginPath();
            ctx.moveTo(handX, handY);
            ctx.lineTo(tip.x, tip.y);
            ctx.stroke();
            // laser dot on the calendar
            ctx.fillStyle = 'rgba(255,60,80,0.28)';
            ctx.beginPath();
            ctx.arc(tip.x, tip.y, Math.max(3, u * 0.12), 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = '#ff3c50';
            ctx.beginPath();
            ctx.arc(tip.x, tip.y, Math.max(1.5, u * 0.045), 0, Math.PI * 2);
            ctx.fill();

            const headY = torsoY - u * 0.42 + Math.sin(t * 0.55) * u * 0.015;
            head(headY);
            topY = headY - u * 0.6;

        } else if (kind === 'feast') {
            // ---------- sitting at the long table, eating and drinking ----------
            const F = fw(0.0, 0.6);
            const hipY = baseY - u * 0.09;
            drawIsoCube(bx + F.x * 0.55 - hw * 0.66, hipY + u * 0.09, hw * 0.7, u * 0.15, SKIN, SKIN_D, DARK);
            drawIsoCube(bx + F.x * 0.55 + hw * 0.66, hipY + u * 0.09, hw * 0.7, u * 0.15, SKIN, SKIN_D, DARK);
            drawIsoCube(bx + F.x * 1.2 - hw * 0.66, hipY + u * 0.19, hw * 0.56, u * 0.18, SKIN, SKIN_D, DARK);
            drawIsoCube(bx + F.x * 1.2 + hw * 0.66, hipY + u * 0.19, hw * 0.56, u * 0.18, SKIN, SKIN_D, DARK);

            const torsoY = hipY - u * 0.32;
            torso(torsoY);

            const plateP = toScreen(26.0, 45.25, tileW, tileH, originX, originY);
            // steam off the plate
            for (let i = 0; i < 3; i++) {
                const sp = ((t * 0.45 + i * 0.33) % 1);
                ctx.fillStyle = `rgba(255,255,255,${0.20 * (1 - sp)})`;
                ctx.beginPath();
                ctx.ellipse(plateP.x + Math.sin(sp * 6 + i) * u * 0.1, plateP.y - u * 0.32 - sp * u * 0.8,
                    u * 0.06, u * 0.12, 0, 0, Math.PI * 2);
                ctx.fill();
            }

            // drumstick: grab at the plate, lift to the mouth, chew, drop back
            const chew = (t % 2.4) / 2.4;
            const mouth = { x: bx + u * 0.04, y: torsoY - u * 0.34 };
            const grab = { x: plateP.x, y: plateP.y - u * 0.28 };
            let handX, handY, atMouth = false;
            if (chew < 0.35) {
                const r = chew / 0.35;
                handX = grab.x + (mouth.x - grab.x) * r;
                handY = grab.y + (mouth.y - grab.y) * r;
            } else if (chew < 0.8) {
                handX = mouth.x + Math.sin(t * 9) * u * 0.035;
                handY = mouth.y;
                atMouth = true;
            } else {
                const r = (chew - 0.8) / 0.2;
                handX = mouth.x + (grab.x - mouth.x) * r;
                handY = mouth.y + (grab.y - mouth.y) * r;
            }
            drawArm(bx + hw * 1.4, torsoY, handX, handY, hw * 0.5);
            drawIsoCube(handX, handY, hw * 0.3, u * 0.1, '#a8642e', '#7d4620', '#5a3116');
            drawIsoCube(handX, handY + u * 0.055, hw * 0.15, u * 0.05, '#f4ead6', '#d9cdb4', '#b8ab90');

            // mug raised on a slow cycle
            const mugT = (t * 0.55) % 1;
            const mugUp = mugT < 0.5 ? Math.sin((mugT / 0.5) * Math.PI) : 0;
            drawArm(bx - hw * 1.4, torsoY, bx - hw * 1.9, torsoY + u * 0.22 - mugUp * u * 0.2, hw * 0.5);
            drawIsoCube(bx - hw * 2.1, torsoY + u * 0.3 - mugUp * u * 0.2, hw * 0.34, u * 0.12, '#c9a26b', '#8a6034', '#5a3a1e');

            const headY = torsoY - u * 0.4 + (atMouth ? Math.sin(t * 12) * u * 0.008 : 0);
            head(headY);
            topY = headY - u * 0.6;
        }

        // name tag + routine bubble
        ctx.fillStyle = 'rgba(20, 16, 12, 0.9)';
        ctx.fillRect(bx - 36, topY - 36, 72, 13);
        ctx.strokeStyle = '#171310';
        ctx.strokeRect(bx - 36, topY - 36, 72, 13);
        ctx.fillStyle = '#ffd166';
        ctx.font = '7px "Press Start 2P"';
        ctx.fillText(W.name.substring(0, 9), bx - 32, topY - 27);

        ctx.lineWidth = 1;
    }

    // =====================================================================
    // 8c. RENDER CACHES (glow sprites + offscreen boards)
    // =====================================================================
    // one 128px radial sprite per colour, blitted with drawImage so lights cost no gradient work
    const _glowCache = new Map();
    function glowSprite(rgb) {
        let c = _glowCache.get(rgb);
        if (c) return c;
        const S = 128;
        c = document.createElement('canvas');
        c.width = c.height = S;
        const g2 = c.getContext('2d');
        const g = g2.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
        g.addColorStop(0, 'rgba(' + rgb + ',1)');
        g.addColorStop(0.32, 'rgba(' + rgb + ',0.42)');
        g.addColorStop(1, 'rgba(' + rgb + ',0)');
        g2.fillStyle = g;
        g2.fillRect(0, 0, S, S);
        _glowCache.set(rgb, c);
        return c;
    }

    // live boards (todo / calendar / tv covers) only change when their data does,
    // so they are painted once into an offscreen canvas and blitted afterwards
    const _boardCache = {};
    function drawCachedBoard(key, rev, render) {
        const ck = key + '|' + getTileSize().toFixed(2) + '|' + canvas.width + 'x' + canvas.height;
        let e = _boardCache[key];
        if (!e || e.ck !== ck || e.rev !== rev) {
            const cv = document.createElement('canvas');
            cv.width = canvas.width;
            cv.height = canvas.height;
            const prev = ctx;
            ctx = cv.getContext('2d');
            try { render(); } finally { ctx = prev; }
            e = _boardCache[key] = { ck: ck, rev: rev, cv: cv };
        }
        ctx.drawImage(e.cv, Math.round(state.panX), Math.round(state.panY));
    }

    // =====================================================================
    // 9. ROOM HIGHLIGHT
    // =====================================================================
    function drawRoomHighlight(room, tileW, tileH, originX, originY) {
        if (!room) return;
        const now = performance.now();
        const corners = [
            toScreen(room.x1, room.y1, tileW, tileH, originX, originY),
            toScreen(room.x2 + 1, room.y1, tileW, tileH, originX, originY),
            toScreen(room.x2 + 1, room.y2 + 1, tileW, tileH, originX, originY),
            toScreen(room.x1, room.y2 + 1, tileW, tileH, originX, originY)
        ];

        // NO floor-wide wash: each lamp only lights its own surroundings.
        // A faint dashed line still marks which plate you are standing on.
        ctx.save();
        ctx.strokeStyle = room.accent;
        ctx.globalAlpha = 0.28;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([tileW * 0.28, tileW * 0.24]);
        ctx.beginPath();
        ctx.moveTo(corners[0].x, corners[0].y);
        corners.slice(1).forEach(c => ctx.lineTo(c.x, c.y));
        ctx.closePath();
        ctx.stroke();
        ctx.restore();

        // the four corner lamps light up while you are inside
        roomCornerPoints(room).forEach(([gx, gy], ci) => {
            drawCornerLampGlow(gx, gy, room.accent, now, 1, tileW, tileH, originX, originY, false);
        });

        // and every other room's lamps stay dark with a dying ember
        rooms.forEach(r => {
            if (r.id === room.id) return;
            roomCornerPoints(r).forEach(([gx, gy], ci) => {
                drawCornerLampGlow(gx, gy, r.accent, now, 0.1, tileW, tileH, originX, originY, false);
            });
        });
    }

    // =====================================================================
    // 10. WALL-PLANE HELPERS (blocks + boards mounted on room walls)
    // =====================================================================
    // plane 'x' = plane at x=at spanning y; plane 'y' = plane at y=at spanning x
    function makeWallPlane(plane, at, tileW, tileH, originX, originY) {
        return (u, z) => {
            const p = plane === 'x'
                ? toScreen(at, u, tileW, tileH, originX, originY)
                : toScreen(u, at, tileW, tileH, originX, originY);
            return { x: p.x, y: p.y - z };
        };
    }

    // one flat block face on a wall plane (u = along the wall, z = height in px)
    function blockQuad(P, u1, u2, z1, z2, fill, stroke, hi) {
        if (u2 - u1 <= 0.0001 || z2 - z1 <= 0.0001) return;
        const a = P(u1, z1), b = P(u2, z1), c = P(u2, z2), d = P(u1, z2);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(c.x, c.y); ctx.lineTo(d.x, d.y);
        ctx.closePath();
        ctx.fillStyle = fill; ctx.fill();
        if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.stroke(); }
        if (hi) {
            ctx.beginPath();
            ctx.moveTo(d.x + 0.8, d.y + 0.6); ctx.lineTo(c.x - 0.8, c.y + 0.6);
            ctx.strokeStyle = hi; ctx.lineWidth = 1; ctx.stroke();
        }
    }

    // gives a wall-mounted board real thickness: top face + right end face going into the wall
    function drawBoardDepth(plane, at, depth, u0, u1, zBase, zTop, topCol, sideCol, edge, tileW, tileH, originX, originY) {
        const P2 = (u, z) => {
            const p = plane === 'x'
                ? toScreen(at - depth, u, tileW, tileH, originX, originY)
                : toScreen(u, at - depth, tileW, tileH, originX, originY);
            return { x: p.x, y: p.y - z };
        };
        const F = makeWallPlane(plane, at, tileW, tileH, originX, originY);
        // top face
        const a = F(u0, zTop), b = F(u1, zTop), c = P2(u1, zTop), d = P2(u0, zTop);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(c.x, c.y); ctx.lineTo(d.x, d.y);
        ctx.closePath();
        ctx.fillStyle = topCol; ctx.fill();
        ctx.strokeStyle = edge; ctx.lineWidth = 1; ctx.stroke();
        // right end face
        const e = F(u1, zBase), f = F(u1, zTop), g = P2(u1, zTop), h = P2(u1, zBase);
        ctx.beginPath();
        ctx.moveTo(e.x, e.y); ctx.lineTo(f.x, f.y); ctx.lineTo(g.x, g.y); ctx.lineTo(h.x, h.y);
        ctx.closePath();
        ctx.fillStyle = sideCol; ctx.fill();
        ctx.strokeStyle = edge; ctx.lineWidth = 1; ctx.stroke();
    }

    // Real text sheared onto a wall plane
    function boardText(plane, at, u, z, text, fs, color, tileW, tileH, originX, originY, opts) {
        opts = opts || {};
        const p = plane === 'y'
            ? toScreen(u, at, tileW, tileH, originX, originY)
            : toScreen(at, u, tileW, tileH, originX, originY);
        ctx.save();
        if (plane === 'y') {
            ctx.transform(0.5, 0.25, 0, 1, p.x, p.y - z);
        } else {
            ctx.transform(-0.5, 0.25, 0, 1, p.x, p.y - z);
            ctx.scale(-1, 1);                 // west wall: glyphs must not come out mirrored
        }
        ctx.font = `${opts.weight || 'bold'} ${fs}px "Courier New", ui-monospace, monospace`;
        ctx.textBaseline = 'middle';
        ctx.textAlign = opts.align || 'left';
        let txt = String(text == null ? '' : text);
        if (opts.maxW) {
            if (ctx.measureText(txt).width > opts.maxW) {
                while (txt.length > 1 && ctx.measureText(txt + '…').width > opts.maxW) txt = txt.slice(0, -1);
                txt += '…';
            }
        }
        const w = ctx.measureText(txt).width;
        if (opts.maxW && w > opts.maxW) ctx.scale(opts.maxW / w, 1);
        ctx.fillStyle = color;
        ctx.fillText(txt, 0, 0);
        if (opts.strike) {
            const x0 = (opts.align === 'right') ? -w : 0;
            ctx.strokeStyle = color;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(x0, 0);
            ctx.lineTo(x0 + w, 0);
            ctx.stroke();
        }
        ctx.restore();
        return w;
    }

    // Shape drawn in wall space with an arbitrary painter (arc/rect/line)
    function onWall(plane, at, u, z, tileW, tileH, originX, originY, draw) {
        const p = plane === 'y'
            ? toScreen(u, at, tileW, tileH, originX, originY)
            : toScreen(at, u, tileW, tileH, originX, originY);
        ctx.save();
        if (plane === 'y') {
            ctx.transform(0.5, 0.25, 0, 1, p.x, p.y - z);
        } else {
            ctx.transform(-0.5, 0.25, 0, 1, p.x, p.y - z);
            ctx.scale(-1, 1);
        }
        draw();
        ctx.restore();
    }

    // =====================================================================
    // 11. STUDY: modern floating library full of books
    // =====================================================================
    // mounted on the WEST wall like the cinema screen: same plane, same casing, same plinth line
    function drawBookshelfWall(tileW, tileH, originX, originY) {
        const plane = 'x', at = 3.97;
        // the unit stands proud of the wall: contact shadow falls east, into the room
        drawShadowRect(3.6, 4.4, 4.75, 14.2, tileW, tileH, originX, originY, 0.28);
        const P = makeWallPlane(plane, at, tileW, tileH, originX, originY);
        const u0 = 5.1, u1 = 13.5;
        const zBase = 0.34 * tileW;
        const levels = 5;
        const bookH = 0.5 * tileW;
        const boardH = 0.08 * tileW;
        const top = zBase + levels * (bookH + boardH) + 0.08 * tileW;

        // cabinet body thickness + dark modern carcass
        drawBoardDepth(plane, at, 0.4, u0 - 0.3, u1 + 0.3, zBase - 0.14 * tileW, top + 0.1 * tileW,
            '#2b2118', '#17110c', '#0b0806', tileW, tileH, originX, originY);
        blockQuad(P, u0 - 0.3, u1 + 0.3, zBase - 0.14 * tileW, top + 0.1 * tileW, '#15151a', '#0b0b0e', null);
        blockQuad(P, u0, u1, zBase, top, '#1d1d24', '#101014', null);

        const bookColors = ['#ff3366', '#ffd166', '#5ec7de', '#7ed957', '#b06fe0', '#e8873a',
            '#f1f5f9', '#94a3b8', '#c084fc', '#22c55e', '#f97316', '#38bdf8',
            '#e11d48', '#facc15', '#14b8a6', '#a78bfa'];

        // decoration slots (globe, plant, frame, lamp) per level
        const decos = [
            { lv: 0, u: u0 + 2.6, kind: 'globe' },
            { lv: 1, u: u0 + 5.9, kind: 'plant' },
            { lv: 2, u: u0 + 1.5, kind: 'frame' },
            { lv: 3, u: u0 + 4.4, kind: 'lamp' },
            { lv: 4, u: u0 + 6.8, kind: 'frame' }
        ];

        for (let lv = 0; lv < levels; lv++) {
            const zB = zBase + lv * (bookH + boardH) + boardH;
            const zShelf = zBase + lv * (bookH + boardH);

            // floating shelf board with warm LED strip under it
            blockQuad(P, u0, u1, zShelf, zShelf + boardH, '#c9a26b', '#7a5a35', 'rgba(255,236,198,0.75)');
            blockQuad(P, u0, u1, zShelf + boardH * 0.12, zShelf + boardH * 0.42, 'rgba(255, 214, 130, 0.85)', null, null);
            // shadow line above the shelf
            blockQuad(P, u0, u1, zShelf + boardH, zShelf + boardH + 0.02 * tileW, 'rgba(0,0,0,0.45)', null, null);

            // pack books along the shelf
            let u = u0 + 0.07, i = 0;
            while (u < u1 - 0.1) {
                // decoration window?
                const dec = decos.find(d => d.lv === lv && u > d.u - 0.62 && u < d.u + 0.62);
                if (dec) {
                    drawShelfDeco(P, dec, zB, tileW);
                    u = dec.u + 0.72;
                    i++;
                    continue;
                }
                const seed = (lv + 3) * 131 + i * 17 + ((i * i) % 23) * 7;
                const bw = 0.072 + (seed % 5) * 0.021;
                const bh = (0.26 + (seed % 7) * 0.027) * tileW;
                if (u + bw > u1 - 0.05) break;

                const col = bookColors[(seed * 7 + lv * 5) % bookColors.length];
                blockQuad(P, u, u + bw, zB, zB + bh, col, 'rgba(10,8,6,0.6)', 'rgba(255,255,255,0.28)');
                // spine band / title plate
                if (seed % 4 === 0) {
                    blockQuad(P, u, u + bw, zB + bh * 0.66, zB + bh * 0.8, 'rgba(255,255,255,0.62)', null, null);
                } else if (seed % 7 === 0) {
                    blockQuad(P, u, u + bw, zB + bh * 0.12, zB + bh * 0.24, 'rgba(0,0,0,0.45)', null, null);
                }
                // dark gap between books
                blockQuad(P, u + bw, u + bw + 0.014, zB, zB + bh, 'rgba(8,8,12,0.85)', null, null);

                u += bw + 0.016;
                i++;
            }
        }

        // slim side panels + top cap
        blockQuad(P, u0 - 0.28, u0, zBase - 0.14 * tileW, top + 0.06 * tileW, '#24242c', '#0d0d11', 'rgba(255,255,255,0.12)');
        blockQuad(P, u1, u1 + 0.28, zBase - 0.14 * tileW, top + 0.06 * tileW, '#1c1c23', '#0d0d11', 'rgba(255,255,255,0.08)');
        blockQuad(P, u0 - 0.32, u1 + 0.32, top, top + 0.12 * tileW, '#3a3a44', '#0d0d11', 'rgba(255,255,255,0.2)');

        // plinth with a low cabinet + handles
        blockQuad(P, u0 - 0.28, u1 + 0.28, zBase - 0.44 * tileW, zBase - 0.14 * tileW, '#2a2119', '#0e0a07', 'rgba(255,220,170,0.25)');
        for (let d = 0; d < 4; d++) {
            const du = u0 + 0.3 + d * ((u1 - u0 - 0.6) / 4);
            const dw = (u1 - u0 - 0.6) / 4 - 0.14;
            blockQuad(P, du, du + dw, zBase - 0.4 * tileW, zBase - 0.18 * tileW, '#3a2c1e', '#120c07', 'rgba(255,220,170,0.2)');
            blockQuad(P, du + dw - 0.12, du + dw - 0.05, zBase - 0.32 * tileW, zBase - 0.24 * tileW, '#c9a26b', null, null);
        }
    }

    function drawShelfDeco(P, dec, zB, tileW) {
        const u = dec.u;
        if (dec.kind === 'globe') {
            blockQuad(P, u - 0.2, u + 0.2, zB, zB + 0.06 * tileW, '#4a3a28', '#1a120a', null);
            blockQuad(P, u - 0.17, u + 0.17, zB + 0.06 * tileW, zB + 0.34 * tileW, '#2e84a6', '#123a52', 'rgba(180,240,255,0.6)');
            blockQuad(P, u - 0.1, u + 0.06, zB + 0.14 * tileW, zB + 0.3 * tileW, '#7ed957', null, null);
            blockQuad(P, u + 0.06, u + 0.15, zB + 0.1 * tileW, zB + 0.22 * tileW, '#ffd166', null, null);
        } else if (dec.kind === 'plant') {
            blockQuad(P, u - 0.12, u + 0.12, zB, zB + 0.14 * tileW, '#875122', '#3a1f0c', null);
            blockQuad(P, u - 0.22, u + 0.2, zB + 0.14 * tileW, zB + 0.34 * tileW, '#4fa32e', '#1e4612', 'rgba(180,255,140,0.5)');
            blockQuad(P, u - 0.12, u + 0.06, zB + 0.34 * tileW, zB + 0.48 * tileW, '#7ed957', '#2f7a1d', null);
        } else if (dec.kind === 'frame') {
            blockQuad(P, u - 0.26, u + 0.26, zB, zB + 0.38 * tileW, '#2b2118', '#0e0a07', 'rgba(255,230,190,0.4)');
            blockQuad(P, u - 0.19, u + 0.19, zB + 0.06 * tileW, zB + 0.32 * tileW, '#5ec7de', null, null);
            blockQuad(P, u - 0.1, u + 0.02, zB + 0.1 * tileW, zB + 0.26 * tileW, '#ff3366', null, null);
        } else {
            blockQuad(P, u - 0.06, u + 0.06, zB, zB + 0.2 * tileW, '#3a2c1e', '#120c07', null);
            blockQuad(P, u - 0.16, u + 0.16, zB + 0.2 * tileW, zB + 0.34 * tileW, '#ffe6a8', '#c9a26b', 'rgba(255,255,255,0.6)');
        }
    }

    // =====================================================================
    // 12. TODO BOARD: live, grows taller with every added task
    // =====================================================================
    const ASSIGNEE_TINT = { 'Commander Alex': '#ff6b6b', 'Navigator Maya': '#5ec7de', 'Engineer Leo': '#ffd166' };

    const TASK_NEON = ['#39f5ff', '#ff4fa3', '#9dff5c', '#ffd166', '#b06fe0', '#ff8a5c'];
    const MONTHS_FULL = ['January', 'February', 'March', 'April', 'May', 'June',
        'July', 'August', 'September', 'October', 'November', 'December'];

    // plain list board on the west wall: flat rows, no glow, no extrusion
    function drawTodoBoard(tileW, tileH, originX, originY) {
        const plane = 'x', at = 3.03;
        drawShadowRect(3.0, 39.4, 4.2, 48.4, tileW, tileH, originX, originY, 0.28);
        const P = makeWallPlane(plane, at, tileW, tileH, originX, originY);
        const u0 = 40.0, u1 = 48.2;               // west wall, u grows toward screen-left
        const zBase = 0.34 * tileW;
        const headH = 0.58 * tileW;
        const rowH = 0.62 * tileW;
        const gap = 0.12 * tileW;
        const padTop = 0.14 * tileW;
        const maxRows = 8;

        const items = state.todos || [];
        const total = items.length;
        const rows = Math.max(1, Math.min(maxRows, total));
        const top = zBase + padTop + headH + rows * (rowH + gap) + 0.1 * tileW;

        // board carcass + plain sheet
        drawBoardDepth(plane, at, 0.34, u0 - 0.2, u1 + 0.2, zBase - 0.14 * tileW, top + 0.14 * tileW,
            '#4a4238', '#2b251e', '#120e0a', tileW, tileH, originX, originY);
        blockQuad(P, u0 - 0.2, u1 + 0.2, zBase - 0.14 * tileW, top + 0.14 * tileW, '#171310', '#0d0a08', null);
        blockQuad(P, u0, u1, zBase, top, '#efe7d6', '#8d8069', null);

        // header strip
        const doneCount = items.filter(t => t.completed).length;
        blockQuad(P, u0, u1, top - headH, top, '#3d2f22', '#241a12', null);
        boardText(plane, at, u1 - 0.22, top - headH * 0.52, 'TASK LIST', tileW * 0.28, '#f3e6cf',
            tileW, tileH, originX, originY, { align: 'left', maxW: (u1 - u0 - 2.6) * tileW });
        boardText(plane, at, u0 + 0.22, top - headH * 0.52, `${doneCount}/${total}`, tileW * 0.24, '#c9bda4',
            tileW, tileH, originX, originY, { align: 'left' });

        // rows
        const ua = u0 + 0.28, ub = u1 - 0.28;
        for (let r = 0; r < rows; r++) {
            const t = items[r];
            const zTopRow = top - padTop - headH - r * (rowH + gap);
            const zBotRow = zTopRow - rowH;
            if (!t) continue;
            const done = !!t.completed;

            // flat row: paper tint, hairline rule, thin left accent
            blockQuad(P, ua, ub, zBotRow, zTopRow, done ? 'rgba(120,112,96,0.18)' : 'rgba(255,250,238,0.55)',
                'rgba(120,104,80,0.45)', null);
            blockQuad(P, ub - 0.09, ub, zBotRow, zTopRow, done ? '#7d8f6a' : '#8d8069', null, null);

            const zMid = (zBotRow + zTopRow) / 2;
            // task words, left-aligned inside the row
            boardText(plane, at, ub - 0.3, zMid, String(t.text), tileW * 0.25,
                done ? '#8c8574' : '#2f271c', tileW, tileH, originX, originY,
                { align: 'left', maxW: (ub - ua - 1.9) * tileW, strike: done });

            // assignee name, plain small text at the right end of the row
            if (t.assignee) {
                boardText(plane, at, ua + 0.16, zMid, String(t.assignee), tileW * 0.17, '#7a6a55',
                    tileW, tileH, originX, originY, { align: 'left', maxW: 1.5 * tileW });
            }
        }

        if (total > maxRows) {
            boardText(plane, at, u0 + 0.28, zBase + 0.12 * tileW, `+${total - maxRows} more`,
                tileW * 0.18, '#6b5a45', tileW, tileH, originX, originY, { align: 'left' });
        }
    }

    function calSchedule() {
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const out = [];
        Object.keys(state.calendarEvents).forEach(key => {
            const parts = key.split('-').map(Number);
            const d = new Date(parts[0], (parts[1] || 1) - 1, parts[2] || 1);
            const days = Math.round((d - today) / 86400000);
            (state.calendarEvents[key] || []).forEach((text, i) => {
                out.push({ key: key, date: d, days: days, text: text, i: i });
            });
        });
        out.sort((a, b) => a.date - b.date || a.i - b.i);
        return out;
    }

    function daysLabel(n) {
        if (n === 0) return 'TODAY';
        if (n > 0) return n === 1 ? 'IN 1 DAY' : 'IN ' + n + ' DAYS';
        const k = -n;
        return k === 1 ? '1 DAY OVERDUE' : k + ' DAYS OVERDUE';
    }

    function drawCalendarBoard(tileW, tileH, originX, originY) {
        const plane = 'y', at = 19.97;
        drawShadowRect(36.2, at - 0.62, 47.9, at + 0.08, tileW, tileH, originX, originY, 0.26);
        const P = makeWallPlane(plane, at, tileW, tileH, originX, originY);
        const u0 = 36.5, u1 = 47.6;
        const zBase = 0.34 * tileW;
        [u0 + 0.6, u1 - 0.6].forEach(lu => {
            drawBlock(lu, at, tileW, tileH, originX, originY, 0,
                BRICK_COLS[0], BRICK_COLS[1], BRICK_COLS[2], 'brick', zBase * 0.92);
        });
        const headH = 0.58 * tileW;
        const wdH = 0.28 * tileW;
        const cellH = 0.35 * tileW;
        const gridRows = 6;
        const footH = 0.1 * tileW;
        const top = zBase + footH + gridRows * cellH + wdH + headH;

        // thickness, frame, paper sheet
        drawBoardDepth(plane, at, 0.42, u0 - 0.18, u1 + 0.18, zBase - 0.14 * tileW, top + 0.12 * tileW,
            '#5a5047', '#332c26', '#14100c', tileW, tileH, originX, originY);
        blockQuad(P, u0 - 0.18, u1 + 0.18, zBase - 0.14 * tileW, top + 0.12 * tileW, '#1a1310', '#0f0b08', null);
        blockQuad(P, u0, u1, zBase, top, '#f4ead6', '#8a7a66', null);

        // header: live month + year, with prev/next arrow plates
        const year = state.currentYear, month = state.currentMonth;
        blockQuad(P, u0, u1, top - headH, top, '#c0392b', '#6b1f16', 'rgba(255,205,185,0.5)');
        blockQuad(P, u0 + 0.14, u0 + 0.5, top - headH * 0.78, top - headH * 0.22, '#e7d6b6', '#8a3b28', null);
        blockQuad(P, u1 - 0.5, u1 - 0.14, top - headH * 0.78, top - headH * 0.22, '#e7d6b6', '#8a3b28', null);
        boardText(plane, at, u0 + 0.32, top - headH * 0.5, '‹', tileW * 0.34, '#8a3b28', tileW, tileH, originX, originY, { align: 'center' });
        boardText(plane, at, u1 - 0.32, top - headH * 0.5, '›', tileW * 0.34, '#8a3b28', tileW, tileH, originX, originY, { align: 'center' });
        boardText(plane, at, (u0 + u1) / 2, top - headH * 0.5, `${MONTHS_FULL[month]} ${year}`,
            tileW * 0.3, '#fff3e0', tileW, tileH, originX, originY, { align: 'center', maxW: (u1 - u0 - 1.3) * tileW });

        // weekday strip
        const WD = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
        const cw = (u1 - u0) / 7;
        const zStripTop = top - headH;
        blockQuad(P, u0, u1, zStripTop - wdH, zStripTop, '#e7d6b6', '#b9a88f', null);
        for (let c = 0; c < 7; c++) {
            boardText(plane, at, u0 + c * cw + cw * 0.5, zStripTop - wdH * 0.5, WD[c],
                tileW * 0.17, (c === 0 || c === 6) ? '#b5533c' : '#7a6a55',
                tileW, tileH, originX, originY, { align: 'center' });
        }

        // live day grid
        const firstDay = new Date(year, month, 1).getDay();
        const totalDays = new Date(year, month + 1, 0).getDate();
        const monthKey = String(month + 1).padStart(2, '0');
        const gridTop = zStripTop - wdH;
        const todayKey = state.selectedDate;

        for (let r = 0; r < gridRows; r++) {
            for (let c = 0; c < 7; c++) {
                const day = r * 7 + c - firstDay + 1;
                const z1 = gridTop - (r + 1) * cellH;
                const z2 = z1 + cellH;
                const ua = u0 + c * cw + cw * 0.07;
                const ub = u0 + (c + 1) * cw - cw * 0.07;
                if (day < 1 || day > totalDays) {
                    blockQuad(P, ua, ub, z1 + cellH * 0.1, z2 - cellH * 0.1, 'rgba(210,196,170,0.35)', null, null);
                    continue;
                }
                const key = `${year}-${monthKey}-${String(day).padStart(2, '0')}`;
                const evs = state.calendarEvents[key] || [];
                const isSel = key === todayKey;

                let fill = (c === 0 || c === 6) ? '#e7d6b6' : '#fbf5e6';
                let edge = '#b9a88f';
                if (evs.length) { fill = '#f7d9a8'; edge = '#c98a3a'; }
                if (isSel) { fill = '#ffd166'; edge = '#a86f1d'; }

                blockQuad(P, ua, ub, z1 + cellH * 0.08, z2 - cellH * 0.08, fill, edge, null);
                boardText(plane, at, ua + cw * 0.16, z2 - cellH * 0.3, String(day), tileW * 0.26,
                    isSel ? '#4a2a10' : '#5c4a35', tileW, tileH, originX, originY);

                if (evs.length) {
                    const dots = Math.min(evs.length, 2);
                    for (let k = 0; k < dots; k++) {
                        const dx = ub - cw * (0.16 + k * 0.2);
                        blockQuad(P, dx, dx + cw * 0.13, z1 + cellH * 0.2, z1 + cellH * 0.44, '#c0392b', null, null);
                    }
                }
            }
        }

    }

    // =====================================================================
    // 14. CINEMA: wall-wide TV with an animated screen
    // =====================================================================
    // mounted on the WEST (left) wall of the cinema: wide landscape screen
    const TVGEO = { plane: 'x', at: 3.97, u0: 21.4, u1: 32.6, zBase: 0.62, bezel: 0.34, height: 3.0 };

    function drawTVStatic(tileW, tileH, originX, originY) {
        const plane = TVGEO.plane, at = TVGEO.at;
        const P = makeWallPlane(plane, at, tileW, tileH, originX, originY);
        const u0 = TVGEO.u0, u1 = TVGEO.u1;
        const zB = TVGEO.zBase * tileW;
        const zT = (TVGEO.zBase + TVGEO.height) * tileW;

        // casing thickness + outer shell
        drawBoardDepth(plane, at, 0.5, u0 - 0.2, u1 + 0.2, zB - 0.22 * tileW, zT + 0.18 * tileW,
            '#6b4a2a', '#33200f', '#120b06', tileW, tileH, originX, originY);
        blockQuad(P, u0 - 0.22, u1 + 0.22, zB - 0.24 * tileW, zT + 0.2 * tileW, '#15110d', '#080605', null);

        // block-grid bezel
        const nCols = 22, nRows = 10;
        const du = (u1 - u0) / nCols;
        const dz = (zT - zB) / nRows;
        for (let r = 0; r < nRows; r++) {
            for (let c = 0; c < nCols; c++) {
                const isFrame = (r === 0 || r === nRows - 1 || c === 0 || c === nCols - 1);
                const ua = u0 + c * du + 0.012, ub = u0 + (c + 1) * du - 0.012;
                const za = zB + r * dz + 1, zb = zB + (r + 1) * dz - 1;
                let col;
                if (isFrame) {
                    const t = (c + r) % 2;
                    col = t ? '#3a2f26' : '#2e251e';
                    if (r === nRows - 1) col = t ? '#4a3b2e' : '#3a2e24';
                } else {
                    col = ((c + r) % 2) ? '#070c12' : '#0a1119';
                }
                blockQuad(P, ua, ub, za, zb, col, isFrame ? '#120c08' : '#05080c', isFrame ? 'rgba(255,220,170,0.22)' : 'rgba(120,180,220,0.10)');
            }
        }

        // glass edge + brand plate + power LED
        blockQuad(P, u0 + TVGEO.bezel - 0.06, u1 - TVGEO.bezel + 0.06, (TVGEO.zBase + TVGEO.height - TVGEO.bezel) * tileW,
            (TVGEO.zBase + TVGEO.height - TVGEO.bezel) * tileW + 0.05 * tileW, 'rgba(150,220,255,0.35)', null, null);
        blockQuad(P, (u0 + u1) / 2 - 0.45, (u0 + u1) / 2 + 0.45, zB + 0.06 * tileW, zB + 0.2 * tileW, '#c9a227', '#6b4e12', null);
        blockQuad(P, u1 - 0.55, u1 - 0.38, zB + 0.08 * tileW, zB + 0.18 * tileW, '#7ed957', '#327320', null);

        // media console running along the west wall + a speaker at each end
        for (let cy = 22; cy <= 32; cy++) {
            drawBlock(4.02, cy, tileW, tileH, originX, originY, 0, '#6b4423', '#4a2c14', '#2e1a0b', 'planks', tileW * 0.55);
        }
        // drawers
        for (let cy = 23; cy <= 31; cy += 2) {
            drawBlock(4.02, cy + 0.5, tileW, tileH, originX, originY, tileW * 0.2, '#c9a26b', '#8a6a3a', '#5a4020', 'planks', tileW * 0.08, 0.16);
        }
        // speakers at both ends of the console (clear of the screen frame)
        drawBlock(4.1, 20.6, tileW, tileH, originX, originY, 0, '#2b2320', '#1a1512', '#100d0b', 'wool', tileW * 1.1);
        drawBlock(4.1, 33.4, tileW, tileH, originX, originY, 0, '#2b2320', '#1a1512', '#100d0b', 'wool', tileW * 1.1);
        drawBlock(4.18, 20.6, tileW, tileH, originX, originY, tileW * 0.35, '#4a4038', '#2f2823', '#1d1815', 'wool', tileW * 0.3, 0.6);
        drawBlock(4.18, 33.4, tileW, tileH, originX, originY, tileW * 0.35, '#4a4038', '#2f2823', '#1d1815', 'wool', tileW * 0.3, 0.6);
        drawBlock(4.26, 20.6, tileW, tileH, originX, originY, tileW * 0.8, '#5ec7de', '#2e84a6', '#1d556b', 'wool', tileW * 0.12, 0.32);
        drawBlock(4.26, 33.4, tileW, tileH, originX, originY, tileW * 0.8, '#5ec7de', '#2e84a6', '#1d556b', 'wool', tileW * 0.12, 0.32);
    }

    // animated screen content (drawn every frame, clipped to the screen quad)
    // the TV wall plane stretches local x by tileW/2, so text needs a counter-scale to stay
    // the same shape it has everywhere else on the canvas
    function screenText(xUnits, yPx, txt, fs, color, align, tileW) {
        ctx.save();
        ctx.translate(xUnits, yPx);
        ctx.scale(2 / tileW, 1);
        ctx.font = Math.max(6, Math.round(fs)) + 'px "Press Start 2P", monospace';
        ctx.textAlign = align || 'left';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = color;
        ctx.fillText(txt, 0, 0);
        ctx.restore();
    }
    function screenTextW(txt, fs) {
        ctx.save();
        ctx.font = Math.max(6, Math.round(fs)) + 'px "Press Start 2P", monospace';
        const w = ctx.measureText(txt).width;
        ctx.restore();
        return w;
    }

    function drawTVScreen(tileW, tileH, originX, originY, now) {
        const at = TVGEO.at;
        const u0 = TVGEO.u0 + TVGEO.bezel;
        const u1 = TVGEO.u1 - TVGEO.bezel;
        const z0 = (TVGEO.zBase + TVGEO.bezel) * tileW;
        const z1 = (TVGEO.zBase + TVGEO.height - TVGEO.bezel) * tileW;
        const W = u1 - u0;
        const H = z1 - z0;
        if (W <= 0 || H <= 0) return;

        const plane = TVGEO.plane;
        const P = makeWallPlane(plane, at, tileW, tileH, originX, originY);
        // the west wall runs down-left as u grows, so read the picture from u1 -> u0
        const a = plane === 'y' ? P(u0, z0) : P(u1, z0);
        const b = plane === 'y' ? P(u1, z0) : P(u0, z0);
        const c = plane === 'y' ? P(u1, z1) : P(u0, z1);
        const d = plane === 'y' ? P(u0, z1) : P(u1, z1);

        ctx.save();
        ctx.beginPath();
        ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(c.x, c.y); ctx.lineTo(d.x, d.y);
        ctx.closePath();
        ctx.clip();

        // local space: x = tiles along the wall (0..W), y = px from top (-H) to bottom (0)
        if (plane === 'y') ctx.transform(0.5 * tileW, 0.25 * tileW, 0, 1, a.x, a.y);
        else ctx.transform(0.5 * tileW, -0.25 * tileW, 0, 1, a.x, a.y);

        const t = state.tv.t;
        const media = state.media[state.tv.dvd];

        ctx.fillStyle = '#04070c';
        ctx.fillRect(0, -H, W, H);

        if (!media) {
            // no disc inserted: colour bars + NO SIGNAL
            const bars = ['#c0c0c0', '#c0c000', '#00c0c0', '#00c000', '#c000c0', '#c00000', '#0000c0'];
            for (let i = 0; i < bars.length; i++) {
                ctx.fillStyle = bars[i];
                ctx.fillRect((i * W) / bars.length, -H, W / bars.length + 1, H * 0.72);
            }
            ctx.fillStyle = 'rgba(6,10,16,0.86)';
            ctx.fillRect(0, -H * 0.38, W, H * 0.28);
            screenText(W / 2, -H * 0.24, 'NO SIGNAL', Math.max(8, H * 0.14), '#f1f5f9', 'center', tileW);
        } else if (media.kind === 'image' && media.el && media.el.complete) {
            const img = media.el;
            const screenAspect = (W * 0.559 * tileW) / H;
            const imgAspect = img.width / img.height || 1;
            const zoom = 1.07 + 0.06 * Math.sin(t * 0.55);
            let cw, ch;
            if (imgAspect > screenAspect) { ch = img.height / zoom; cw = ch * screenAspect; }
            else { cw = img.width / zoom; ch = cw / screenAspect; }
            const cx = Math.max(0, Math.min(img.width - cw, (img.width - cw) * (0.5 + 0.32 * Math.sin(t * 0.23))));
            const cy = Math.max(0, Math.min(img.height - ch, (img.height - ch) * (0.5 + 0.32 * Math.cos(t * 0.19))));
            try {
                ctx.drawImage(img, cx, cy, cw, ch, 0, -H, W, H);
            } catch (err) {
                ctx.fillStyle = '#1b2a3a';
                ctx.fillRect(0, -H, W, H);
            }
        } else if (media.kind === 'builtin') {
            drawBuiltinDVD(media.id, W, H, t);
        } else if (media.kind === 'title') {
            drawTitleCard(media.title, W, H, t, state.tv.dvd, tileW);
        }

        // CRT treatment: scanlines + travelling bright bar + vignette
        ctx.fillStyle = 'rgba(0,0,0,0.20)';
        for (let y = -H; y < 0; y += 3) ctx.fillRect(0, y, W, 1);
        const barY = -H + ((t * 0.22) % 1) * H;
        const grad = ctx.createLinearGradient(0, barY - 8, 0, barY + 8);
        grad.addColorStop(0, 'rgba(180,230,255,0)');
        grad.addColorStop(0.5, 'rgba(180,230,255,0.10)');
        grad.addColorStop(1, 'rgba(180,230,255,0)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, barY - 8, W, 16);

        const vig = ctx.createRadialGradient(W / 2, -H / 2, H * 0.15, W / 2, -H / 2, H * 0.95);
        vig.addColorStop(0, 'rgba(0,0,0,0)');
        vig.addColorStop(1, 'rgba(0,0,0,0.55)');
        ctx.fillStyle = vig;
        ctx.fillRect(0, -H, W, H);

        // on-screen display: disc title after a swap
        if (state.tv.osd > 0 && media) {
            const fs = Math.max(7, H * 0.11);
            const label = '\u25B6 ' + String(media.title).toUpperCase();
            const tw = screenTextW(label, fs);
            const kx = tileW / 2;                                   // px -> wall units
            const bw = Math.min(W - 0.3, tw / kx + 18 / kx);
            const bx = 0.2, by = -H * 0.72;
            ctx.fillStyle = 'rgba(4,10,18,0.8)';
            ctx.fillRect(bx, by, bw, fs + 12);
            ctx.strokeStyle = 'rgba(120,220,255,0.7)';
            ctx.lineWidth = 1;
            ctx.strokeRect(bx, by, bw, fs + 12);
            screenText(bx + 8 / kx, by + (fs + 12) / 2, label, fs, '#c8f4ff', 'left', tileW);
        }

        // disc swap fade
        if (state.tv.fade > 0) {
            ctx.fillStyle = `rgba(2,4,8,${Math.min(1, state.tv.fade).toFixed(3)})`;
            ctx.fillRect(0, -H, W, H);
            screenText(W / 2, -H / 2, 'TRACKING \u25AE\u25AE\u25AE', Math.max(7, H * 0.1), 'rgba(220,240,255,0.85)', 'center', tileW);
        }

        ctx.restore();
    }

    function hashStr(str) {
        let h = 2166136261;
        const t = String(str || '');
        for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 16777619); }
        return Math.abs(h);
    }

    // a "title" entry is a word in the library: the screen paints a generated poster for it
    function drawTitleCard(title, W, H, t, idx, tileW) {
        const h = hashStr(title || 'untitled');
        const PALS = [
            ['#070b1e', '#2a1f5c', 'rgba(255,120,180,0.55)'],
            ['#03151a', '#0e4a52', 'rgba(120,255,220,0.5)'],
            ['#1a0808', '#5c1f1f', 'rgba(255,190,120,0.55)'],
            ['#07160a', '#1f5a2a', 'rgba(190,255,140,0.5)'],
            ['#120a22', '#40206b', 'rgba(160,140,255,0.55)']
        ];
        const pal = PALS[h % PALS.length];
        const g = ctx.createLinearGradient(0, -H, 0, 0);
        g.addColorStop(0, pal[0]);
        g.addColorStop(0.58, pal[1]);
        g.addColorStop(1, '#04060b');
        ctx.fillStyle = g;
        ctx.fillRect(0, -H, W, H);

        // star drift
        ctx.fillStyle = '#ffffff';
        for (let i = 0; i < 34; i++) {
            const sx = (((h >> 3) + i * 977) % 1000) / 1000 * W;
            const sy = -H + ((h + i * 613) % 1000) / 1000 * H * 0.72;
            ctx.globalAlpha = 0.2 + 0.6 * Math.abs(Math.sin(t * (0.7 + (i % 5) * 0.25) + i));
            const sz = Math.max(1, H * 0.009);
            ctx.fillRect(sx, sy, sz, sz);
        }
        ctx.globalAlpha = 1;

        // glowing orb + reflection band
        const orbX = W * (0.7 + 0.04 * Math.sin(t * 0.21));
        const orbY = -H * 0.68;
        const orbR = H * 0.3;
        const rgb = pal[2].match(/\d+,\s*\d+,\s*\d+/)[0].replace(/\s/g, '');
        ctx.drawImage(glowSprite(rgb), orbX - orbR * 1.6, orbY - orbR * 1.6, orbR * 3.2, orbR * 3.2);
        ctx.fillStyle = pal[2];
        ctx.beginPath();
        ctx.arc(orbX, orbY, orbR * 0.36, 0, Math.PI * 2);
        ctx.fill();

        const bandTop = -H * 0.3;
        const bg = ctx.createLinearGradient(0, bandTop, 0, 0);
        bg.addColorStop(0, 'rgba(0,0,0,0)');
        bg.addColorStop(1, 'rgba(0,0,0,0.72)');
        ctx.fillStyle = bg;
        ctx.fillRect(0, bandTop, W, H * 0.3);

        // title, wrapped and auto-fitted in a 1:1 pixel sub-space
        const words = String(title || '').toUpperCase().split(/\s+/).filter(Boolean);
        const pxW = W * 0.5 * tileW;                     // real pixel width of the picture
        const boxW = pxW * 0.84;
        const boxH = H * 0.62;
        let fs = Math.min(H * 0.3, 46);
        let lines = [];
        for (let attempt = 0; attempt < 9; attempt++) {
            lines = [];
            let cur = '';
            let tooLong = false;
            for (let wi = 0; wi < words.length; wi++) {
                const trial = cur ? cur + ' ' + words[wi] : words[wi];
                if (screenTextW(trial, fs) <= boxW) cur = trial;
                else {
                    if (cur) lines.push(cur);
                    cur = words[wi];
                    if (screenTextW(cur, fs) > boxW) tooLong = true;
                }
                if (lines.length >= 3) break;
            }
            if (cur) lines.push(cur);
            const fitsH = lines.length * fs * 1.22 <= boxH;
            if (!tooLong && lines.length <= 3 && fitsH) break;
            fs *= 0.84;
        }
        const lh = fs * 1.22;
        const startY = -H * 0.44 - (lines.length - 1) * lh * 0.5;
        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,0.9)';
        ctx.shadowBlur = Math.max(4, fs * 0.3);
        ctx.shadowOffsetY = Math.max(1, fs * 0.06);
        lines.forEach((ln, i) => {
            screenText(W / 2, startY + i * lh, ln, fs, i === 0 ? '#fff8e6' : '#d8e6f2', 'center', tileW);
        });
        ctx.restore();

        // now-playing strip + progress bar
        const barH = Math.max(3, H * 0.045);
        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        ctx.fillRect(0, -barH * 3.0, W, barH * 3.0);
        const prog = (t * 0.05 + (h % 100) / 100) % 1;
        ctx.fillStyle = 'rgba(255,255,255,0.18)';
        ctx.fillRect(W * 0.04, -barH * 1.7, W * 0.92, barH);
        ctx.fillStyle = pal[2];
        ctx.fillRect(W * 0.04, -barH * 1.7, W * 0.92 * prog, barH);
        screenText(W * 0.04, -barH * 2.35, 'NOW PLAYING ' + String(idx + 1).padStart(2, '0'),
            Math.max(6, H * 0.075), 'rgba(255,255,255,0.78)', 'left', tileW);
    }

    function drawBuiltinDVD(id, W, H, t) {
        if (id === 'aurora') {
            const g = ctx.createLinearGradient(0, -H, 0, 0);
            g.addColorStop(0, '#04121f');
            g.addColorStop(1, '#071a2a');
            ctx.fillStyle = g;
            ctx.fillRect(0, -H, W, H);
            const cols = ['#2ee6a8', '#5ec7de', '#a56bff', '#7ed957'];
            for (let b = 0; b < 5; b++) {
                const baseY = -H * (0.25 + b * 0.14);
                ctx.beginPath();
                ctx.moveTo(0, -H);
                for (let i = 0; i <= 16; i++) {
                    const x = (i / 16) * W;
                    const y = baseY + Math.sin(t * (0.5 + b * 0.17) + i * 0.6 + b) * H * 0.07
                        + Math.sin(t * 0.3 + i * 0.25) * H * 0.04;
                    ctx.lineTo(x, y);
                }
                ctx.lineTo(W, 0);
                ctx.lineTo(0, 0);
                ctx.closePath();
                const gg = ctx.createLinearGradient(0, baseY - H * 0.2, 0, 0);
                gg.addColorStop(0, cols[b % cols.length] + '55');
                gg.addColorStop(1, cols[b % cols.length] + '00');
                ctx.fillStyle = gg;
                ctx.fill();
            }
            // stars
            for (let i = 0; i < 40; i++) {
                const x = hash2(i, 3, 1) * W;
                const y = -H + hash2(i, 7, 2) * H * 0.5;
                ctx.fillStyle = `rgba(255,255,255,${0.35 + 0.35 * Math.sin(t * 1.4 + i)})`;
                ctx.fillRect(x, y, 1.2, 1.2);
            }
        } else if (id === 'stars') {
            ctx.fillStyle = '#02040a';
            ctx.fillRect(0, -H, W, H);
            for (let i = 0; i < 120; i++) {
                const depth = 0.3 + hash2(i, 11, 3) * 0.7;
                const x = (hash2(i, 5, 1) * W + t * 0.35 * depth) % W;
                const y = -H + hash2(i, 9, 2) * H;
                const r = 0.6 + depth * 1.3;
                ctx.fillStyle = i % 5 === 0 ? `rgba(160,220,255,${0.5 + 0.4 * Math.sin(t * 2 + i)})` : `rgba(255,255,255,${0.4 + 0.4 * Math.sin(t * 1.3 + i)})`;
                ctx.fillRect(x, y, r, r);
            }
            // planet
            ctx.fillStyle = 'rgba(70,130,200,0.55)';
            ctx.beginPath();
            ctx.arc(W * 0.7, -H * 0.62, H * 0.16, 0, Math.PI * 2);
            ctx.fill();
        } else if (id === 'lava') {
            const g = ctx.createLinearGradient(0, -H, 0, 0);
            g.addColorStop(0, '#140a04');
            g.addColorStop(1, '#3a1206');
            ctx.fillStyle = g;
            ctx.fillRect(0, -H, W, H);
            const blobs = [
                ['#ff5a1f', 0.30, 0.55, 0.9], ['#ff9330', 0.55, 0.40, 0.7], ['#ffd166', 0.42, 0.68, 0.5],
                ['#ff3b6b', 0.72, 0.62, 0.6], ['#ffa14a', 0.62, 0.25, 0.55]
            ];
            for (let i = 0; i < blobs.length; i++) {
                const [col, bx, by, br] = blobs[i];
                const cx = W * (bx + 0.18 * Math.sin(t * (0.3 + i * 0.11) + i));
                const cy = -H * (by + 0.16 * Math.cos(t * (0.24 + i * 0.09) + i * 2));
                const r = H * br * (0.55 + 0.12 * Math.sin(t * 0.6 + i));
                const rg = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
                rg.addColorStop(0, col);
                rg.addColorStop(1, col + '00');
                ctx.fillStyle = rg;
                ctx.beginPath();
                ctx.arc(cx, cy, r, 0, Math.PI * 2);
                ctx.fill();
            }
        } else {
            // test card
            const bars = ['#c0c0c0', '#c0c000', '#00c0c0', '#00c000', '#c000c0', '#c00000', '#0000c0'];
            for (let i = 0; i < bars.length; i++) {
                ctx.fillStyle = bars[i];
                ctx.fillRect((i * W) / bars.length, -H, W / bars.length + 1, H * 0.62);
            }
            ctx.fillStyle = '#101418';
            ctx.fillRect(0, -H * 0.38, W, H * 0.38);
            // crosshair
            ctx.strokeStyle = 'rgba(255,255,255,0.8)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(W / 2, -H * 0.36);
            ctx.lineTo(W / 2, -H * 0.04);
            ctx.moveTo(W / 2 - W * 0.1, -H * 0.2);
            ctx.lineTo(W / 2 + W * 0.1, -H * 0.2);
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(W / 2, -H * 0.2, H * 0.13, 0, Math.PI * 2);
            ctx.stroke();
            // sweeping bar
            const sx = ((t * 0.4) % 1) * W;
            ctx.fillStyle = 'rgba(255,255,255,0.22)';
            ctx.fillRect(sx, -H, W * 0.03, H);
        }
    }

    // =====================================================================
    // 15. FURNITURE (all built from the same sub-tile blocks)
    // =====================================================================
    // A sofa runs along `orient` and faces the room interior
    function drawSofa(gx, gy, len, orient, tileW, tileH, originX, originY) {
        if (orient === 'y') drawShadowRect(gx - 0.5, gy - 0.5, gx + 1.5, gy + len - 0.5, tileW, tileH, originX, originY, 0.34);
        else drawShadowRect(gx - 0.5, gy - 0.5, gx + len - 0.5, gy + 1.5, tileW, tileH, originX, originY, 0.34);
        const SEAT_TOP = '#4a86ad', SEAT_L = '#2f6187', SEAT_R = '#21455f';
        const BACK_TOP = '#3d7196', BACK_L = '#28546f', BACK_R = '#1b3d51';
        const ARM_TOP = '#5aa3c7', ARM_L = '#37728f', ARM_R = '#265568';
        const BASE = ['#16303f', '#0e2029', '#0a1720'];

        const along = (i) => orient === 'y' ? [gx, gy + i] : [gx + i, gy];
        const back = (i) => orient === 'y' ? [gx + 1, gy + i] : [gx + i, gy + 1];
        const armAt = (i) => orient === 'y' ? [gx, gy + i] : [gx + i, gy];

        for (let i = 0; i < len; i++) {
            const [sx, sy] = along(i);
            drawBlock(sx, sy, tileW, tileH, originX, originY, tileW * 0.12, BASE[0], BASE[1], BASE[2], 'wool', tileW * 0.1, 0.94);
            drawBlock(sx, sy, tileW, tileH, originX, originY, tileW * 0.22, SEAT_TOP, SEAT_L, SEAT_R, 'wool', tileW * 0.2, 0.96);
        }
        for (let i = 0; i <= len; i++) {
            const [bx, by] = back(i - 1 + 1);
            drawBlock(bx, by, tileW, tileH, originX, originY, tileW * 0.12, BASE[0], BASE[1], BASE[2], 'wool', tileW * 0.1, 0.94);
            drawBlock(bx, by, tileW, tileH, originX, originY, tileW * 0.22, BACK_TOP, BACK_L, BACK_R, 'wool', tileW * 0.44, 0.96);
        }
        const [ax1, ay1] = armAt(-1);
        const [ax2, ay2] = armAt(len);
        drawBlock(ax1, ay1, tileW, tileH, originX, originY, tileW * 0.12, BASE[0], BASE[1], BASE[2], 'wool', tileW * 0.3, 0.94);
        drawBlock(ax2, ay2, tileW, tileH, originX, originY, tileW * 0.12, BASE[0], BASE[1], BASE[2], 'wool', tileW * 0.3, 0.94);
        drawBlock(ax1, ay1, tileW, tileH, originX, originY, tileW * 0.42, ARM_TOP, ARM_L, ARM_R, 'wool', tileW * 0.12, 0.94);
        drawBlock(ax2, ay2, tileW, tileH, originX, originY, tileW * 0.42, ARM_TOP, ARM_L, ARM_R, 'wool', tileW * 0.12, 0.94);
    }

    // Potted plant built from small blocks (pot + trunk + leaf cubes)
    function drawPottedPlant(gx, gy, tileW, tileH, originX, originY) {
        drawShadowRect(gx - 0.2, gy - 0.2, gx + 0.4, gy + 0.4, tileW, tileH, originX, originY, 0.30);
        drawBlock(gx + 0.1, gy + 0.1, tileW, tileH, originX, originY, tileW * 0.04,
            '#875122', '#6b3e19', '#4a2a10', 'planks', tileW * 0.26, 0.6);
        drawBlock(gx + 0.28, gy + 0.28, tileW, tileH, originX, originY, tileW * 0.3,
            '#6b3e19', '#4a2a10', '#33190a', 'planks', tileW * 0.14, 0.24);
        drawBlock(gx + 0.06, gy + 0.06, tileW, tileH, originX, originY, tileW * 0.44,
            '#76c442', '#327320', '#1e4612', 'leaf', tileW * 0.28, 0.62);
        drawBlock(gx + 0.24, gy + 0.24, tileW, tileH, originX, originY, tileW * 0.72,
            '#98e255', '#4fa32e', '#2f7a1d', 'leaf', tileW * 0.2, 0.34);
    }

    // Jukebox / music player built from stacked blocks
    function drawMusicPlayer(gx, gy, tileW, tileH, originX, originY) {
        drawShadowRect(gx - 0.35, gy - 0.35, gx + 0.55, gy + 0.55, tileW, tileH, originX, originY, 0.32);
        const s = 0.82;
        drawBlock(gx + 0.09, gy + 0.09, tileW, tileH, originX, originY, tileW * 0.06, '#241238', '#180b26', '#12081c', 'wool', tileW * 0.12, s);
        drawBlock(gx + 0.09, gy + 0.09, tileW, tileH, originX, originY, tileW * 0.18, '#7b3fa8', '#55257a', '#3a1757', 'planks', tileW * 0.5, s);
        drawBlock(gx + 0.09, gy + 0.09, tileW, tileH, originX, originY, tileW * 0.68, '#ffd166', '#d99a3a', '#a86f1d', 'wool', tileW * 0.12, s);
        drawBlock(gx + 0.56, gy + 0.1, tileW, tileH, originX, originY, tileW * 0.2, '#2b2b3a', '#1b1b28', '#12121b', 'wool', tileW * 0.26, 0.3);
        drawBlock(gx + 0.1, gy + 0.56, tileW, tileH, originX, originY, tileW * 0.2, '#2b2b3a', '#1b1b28', '#12121b', 'wool', tileW * 0.26, 0.3);
        drawBlock(gx + 0.36, gy + 0.36, tileW, tileH, originX, originY, tileW * 0.8, '#5ec7de', '#2e84a6', '#1d556b', 'wool', tileW * 0.14, 0.22);
        drawBlock(gx + 0.36, gy + 0.36, tileW, tileH, originX, originY, tileW * 0.94, '#e2e8f0', '#94a3b8', '#64748b', 'wool', tileW * 0.04, 0.16);
    }

    // Desk with a monitor + keyboard (runs along x)
    function drawDesk(gx, gy, w, tileW, tileH, originX, originY) {
        drawShadowRect(gx - 0.55, gy - 0.55, gx + w - 0.45, gy + 0.55, tileW, tileH, originX, originY, 0.32);
        for (let i = 0; i < w; i++) {
            drawBlock(gx + i, gy, tileW, tileH, originX, originY, tileW * 0.5, '#d9a05b', '#a87538', '#7d5222', 'planks', tileW * 0.09, 0.96);
        }
        // legs
        drawBlock(gx, gy, tileW, tileH, originX, originY, 0, '#8a6034', '#6b4a26', '#4a3018', 'planks', tileW * 0.5, 0.2);
        drawBlock(gx + w - 1, gy, tileW, tileH, originX, originY, 0, '#8a6034', '#6b4a26', '#4a3018', 'planks', tileW * 0.5, 0.2);
        // monitor in the middle
        const mx = gx + Math.floor(w / 2);
        drawBlock(mx + 0.34, gy + 0.16, tileW, tileH, originX, originY, tileW * 0.6, '#2b2b33', '#1c1c22', '#121216', 'wool', tileW * 0.06, 0.3);
        drawBlock(mx + 0.22, gy + 0.06, tileW, tileH, originX, originY, tileW * 0.64, '#1a2430', '#0f1620', '#0a1018', 'wool', tileW * 0.44, 0.5);
        drawBlock(mx + 0.28, gy + 0.12, tileW, tileH, originX, originY, tileW * 0.7, '#5ec7de', '#2e84a6', '#1d556b', 'wool', tileW * 0.3, 0.36);
        // keyboard + mug
        drawBlock(mx + 0.24, gy + 0.62, tileW, tileH, originX, originY, tileW * 0.59, '#cbd5e1', '#94a3b8', '#64748b', 'wool', tileW * 0.05, 0.4);
        drawBlock(gx + 0.2, gy + 0.66, tileW, tileH, originX, originY, tileW * 0.59, '#f1f5f9', '#cbd5e1', '#94a3b8', 'wool', tileW * 0.1, 0.2);
    }

    // Reading table in the study: solid table, open book, stacked books and a lamp
    function drawStudyTable(gx, gy, tileW, tileH, originX, originY) {
        const u = tileW;
        const p = toScreen(gx + 1.0, gy + 0.5, tileW, tileH, originX, originY);
        const hw = u * 0.5;
        drawShadowRect(gx - 0.3, gy - 0.3, gx + 1.3, gy + 0.7, tileW, tileH, originX, originY, 0.34);
        // four legs
        [[-0.85, -0.12], [0.85, -0.12], [-0.85, 0.2], [0.85, 0.2]].forEach(([dx, dy]) => {
            drawIsoCube(p.x + dx * hw, p.y + dy * u, u * 0.09, u * 0.42, '#7a5228', '#5a3a1a', '#3d2610');
        });
        // thick wooden top
        drawIsoCube(p.x, p.y - u * 0.3, hw * 1.15, u * 0.16, '#b07a3f', '#8a5a2c', '#5f3d1b');
        // open book for the reader
        drawIsoCube(p.x + hw * 0.18, p.y - u * 0.36, hw * 0.46, u * 0.06, '#f8f1dc', '#d9cfb4', '#b8ab8c');
        drawIsoCube(p.x + hw * 0.18, p.y - u * 0.34, hw * 0.52, u * 0.04, '#7a3b2a', '#5a281c', '#3e1a12');
        // stack of books on the west end
        drawIsoCube(p.x - hw * 0.72, p.y - u * 0.36, u * 0.2, u * 0.07, '#3d6c8f', '#2b4e69', '#1c3446');
        drawIsoCube(p.x - hw * 0.7, p.y - u * 0.42, u * 0.19, u * 0.06, '#c0392b', '#8e2a20', '#5e1b14');
        drawIsoCube(p.x - hw * 0.74, p.y - u * 0.47, u * 0.18, u * 0.05, '#c9a227', '#9a7a1c', '#6b5412');
        // desk lamp with a warm shade
        drawIsoCube(p.x - hw * 0.36, p.y - u * 0.4, u * 0.07, u * 0.3, '#3a3f47', '#2a2e34', '#1c1f24');
        drawIsoCube(p.x - hw * 0.36, p.y - u * 0.62, u * 0.16, u * 0.12, '#2f6f8f', '#21516a', '#173a4c');
        drawIsoCube(p.x - hw * 0.36, p.y - u * 0.52, u * 0.12, u * 0.05, '#ffe9a8', '#e8c66a', '#b8963a');
        // mug
        drawIsoCube(p.x + hw * 0.66, p.y - u * 0.36, u * 0.1, u * 0.12, '#e8e0d0', '#c2b8a4', '#968c78');
    }

    function drawChair(gx, gy, tileW, tileH, originX, originY) {
        drawShadowRect(gx - 0.35, gy - 0.35, gx + 0.35, gy + 0.65, tileW, tileH, originX, originY, 0.30);
        drawBlock(gx, gy, tileW, tileH, originX, originY, 0, '#3a3a44', '#26262e', '#191920', 'wool', tileW * 0.42, 0.4);
        drawBlock(gx, gy, tileW, tileH, originX, originY, tileW * 0.42, '#4a86ad', '#2f6187', '#21455f', 'wool', tileW * 0.12, 0.7);
        drawBlock(gx, gy + 0.4, tileW, tileH, originX, originY, tileW * 0.54, '#3d7196', '#28546f', '#1b3d51', 'wool', tileW * 0.42, 0.46);
    }

    function drawLamp(gx, gy, tileW, tileH, originX, originY) {
        drawShadowRect(gx - 0.3, gy - 0.3, gx + 0.3, gy + 0.3, tileW, tileH, originX, originY, 0.28);
        drawBlock(gx, gy, tileW, tileH, originX, originY, 0, '#3a3a44', '#26262e', '#191920', 'wool', tileW * 0.12, 0.5);
        drawBlock(gx + 0.18, gy + 0.18, tileW, tileH, originX, originY, tileW * 0.1, '#5a5a66', '#3a3a44', '#26262e', 'wool', tileW * 0.9, 0.16);
        drawBlock(gx + 0.12, gy + 0.12, tileW, tileH, originX, originY, tileW * 1.0, '#ffe6a8', '#e0b45a', '#a87a2a', 'wool', tileW * 0.32, 0.52);
        drawBlock(gx + 0.18, gy + 0.18, tileW, tileH, originX, originY, tileW * 1.32, '#fff3d0', '#ffe6a8', '#e0b45a', 'wool', tileW * 0.12, 0.34);
    }

    function drawCrate(gx, gy, tileW, tileH, originX, originY) {
        drawShadowRect(gx - 0.45, gy - 0.45, gx + 0.45, gy + 0.45, tileW, tileH, originX, originY, 0.30);
        drawBlock(gx, gy, tileW, tileH, originX, originY, 0, '#a06a34', '#7a4a22', '#553214', 'planks', tileW * 0.55, 0.86);
        drawBlock(gx + 0.12, gy + 0.12, tileW, tileH, originX, originY, tileW * 0.55, '#c98a4b', '#a06a34', '#7a4a22', 'planks', tileW * 0.08, 0.62);
    }

    function drawBarrel(gx, gy, tileW, tileH, originX, originY) {
        drawShadowRect(gx - 0.25, gy - 0.25, gx + 0.45, gy + 0.45, tileW, tileH, originX, originY, 0.32);
        drawBlock(gx + 0.1, gy + 0.1, tileW, tileH, originX, originY, 0, '#6b4423', '#4a2c14', '#2e1a0b', 'planks', tileW * 0.55, 0.72);
        drawBlock(gx + 0.08, gy + 0.08, tileW, tileH, originX, originY, tileW * 0.34, '#3a3a42', '#26262c', '#18181c', 'wool', tileW * 0.07, 0.76);
        drawBlock(gx + 0.14, gy + 0.14, tileW, tileH, originX, originY, tileW * 0.55, '#8a5a2c', '#6b3e19', '#4a2a10', 'planks', tileW * 0.14, 0.62);
    }

    function drawBrazier(gx, gy, tileW, tileH, originX, originY) {
        drawShadowRect(gx - 0.32, gy - 0.32, gx + 0.32, gy + 0.32, tileW, tileH, originX, originY, 0.32);
        drawBlock(gx, gy, tileW, tileH, originX, originY, 0, '#4a443c', '#2f2a24', '#1f1a16', 'stone', tileW * 0.34, 0.58);
        drawBlock(gx + 0.08, gy + 0.08, tileW, tileH, originX, originY, tileW * 0.34, '#ff8a2b', '#c25a12', '#7a2f08', 'wool', tileW * 0.16, 0.54);
        drawBlock(gx + 0.18, gy + 0.18, tileW, tileH, originX, originY, tileW * 0.5, '#ffd166', '#e8873a', '#b5533c', 'wool', tileW * 0.14, 0.3);
        drawBlock(gx + 0.26, gy + 0.26, tileW, tileH, originX, originY, tileW * 0.64, '#fff3c4', '#ffd166', '#e8873a', 'wool', tileW * 0.1, 0.16);
    }

    function drawFeastTable(gx, gy, len, tileW, tileH, originX, originY) {
        // trestle legs
        drawShadowRect(gx - 0.5, gy - 0.5, gx + len - 0.5, gy + 0.5, tileW, tileH, originX, originY, 0.34);
        for (let i = 0; i < 3; i++) {
            const lx = gx + Math.round(i * (len - 1) / 2);
            drawBlock(lx + 0.14, gy + 0.14, tileW, tileH, originX, originY, 0, '#5a3a1e', '#3d2610', '#281808', 'planks', tileW * 0.48, 0.7);
        }
        // table top
        for (let i = 0; i < len; i++) {
            drawBlock(gx + i, gy, tileW, tileH, originX, originY, tileW * 0.48, '#a06a34', '#7a4a22', '#553214', 'planks', tileW * 0.12, 0.96);
        }
        // feast spread: roast, plates, mugs, candle
        for (let i = 0; i < len; i++) {
            const seed = i * 37 + 5;
            if (i % 3 === 1) {
                drawBlock(gx + i + 0.22, gy + 0.22, tileW, tileH, originX, originY, tileW * 0.6, '#e2e8f0', '#94a3b8', '#64748b', 'wool', tileW * 0.05, 0.5);
                drawBlock(gx + i + 0.32, gy + 0.32, tileW, tileH, originX, originY, tileW * 0.65, '#8a4a22', '#5a2f12', '#3a1d0a', 'wool', tileW * 0.14, 0.3);
            } else if (seed % 4 === 0) {
                drawBlock(gx + i + 0.3, gy + 0.3, tileW, tileH, originX, originY, tileW * 0.6, '#ffd166', '#d99a3a', '#a86f1d', 'wool', tileW * 0.2, 0.26);
                drawBlock(gx + i + 0.34, gy + 0.34, tileW, tileH, originX, originY, tileW * 0.8, '#fff3c4', '#ffd166', '#e8873a', 'wool', tileW * 0.1, 0.14);
            } else {
                drawBlock(gx + i + 0.26, gy + 0.26, tileW, tileH, originX, originY, tileW * 0.6, '#e7d6b6', '#b9a88f', '#8a7a66', 'wool', tileW * 0.06, 0.42);
            }
        }
    }

    function drawBench(gx, gy, len, tileW, tileH, originX, originY) {
        drawShadowRect(gx - 0.42, gy - 0.42, gx + len - 0.58, gy + 0.42, tileW, tileH, originX, originY, 0.28);
        for (let i = 0; i < len; i++) {
            drawBlock(gx + i, gy, tileW, tileH, originX, originY, tileW * 0.14, '#8a5a2c', '#6b3e19', '#4a2a10', 'planks', tileW * 0.1, 0.8);
        }
        drawBlock(gx, gy, tileW, tileH, originX, originY, 0, '#5a3a1e', '#3d2610', '#281808', 'planks', tileW * 0.14, 0.3);
        drawBlock(gx + len - 1, gy, tileW, tileH, originX, originY, 0, '#5a3a1e', '#3d2610', '#281808', 'planks', tileW * 0.14, 0.3);
    }

    // Hanging banner on the feast hall wall
    function drawBanner(plane, at, u, zTop, w, h, colA, colB, tileW, tileH, originX, originY) {
        const P = makeWallPlane(plane, at, tileW, tileH, originX, originY);
        // rod
        blockQuad(P, u - w / 2 - 0.12, u + w / 2 + 0.12, zTop, zTop + 0.09 * tileW, '#c9a227', '#5a3f0c', 'rgba(255,236,170,0.7)');
        // three tails (centre one longer)
        blockQuad(P, u - w / 2, u - w / 6, zTop - h, zTop, colA, '#2b1d12', 'rgba(255,255,255,0.20)');
        blockQuad(P, u - w / 6, u + w / 6, zTop - h * 1.2, zTop, colA, '#2b1d12', 'rgba(255,255,255,0.20)');
        blockQuad(P, u + w / 6, u + w / 2, zTop - h, zTop, colA, '#2b1d12', 'rgba(255,255,255,0.20)');
        // stripes
        blockQuad(P, u - w / 2, u + w / 2, zTop - h * 0.30, zTop - h * 0.18, colB, null, null);
        blockQuad(P, u - w / 2, u + w / 2, zTop - h * 0.78, zTop - h * 0.7, colB, null, null);
    }

    // Wall torch: bracket + ember blocks
    function drawWallTorch(plane, at, u, z, tileW, tileH, originX, originY) {
        const P = makeWallPlane(plane, at, tileW, tileH, originX, originY);
        blockQuad(P, u - 0.06, u + 0.06, z - 0.25 * tileW, z, '#3a2a1a', '#140d07', null);
        blockQuad(P, u - 0.14, u + 0.14, z, z + 0.2 * tileW, '#ff8a2b', '#7a2f08', null);
        blockQuad(P, u - 0.08, u + 0.08, z + 0.06 * tileW, z + 0.32 * tileW, '#ffd166', null, null);
        blockQuad(P, u - 0.035, u + 0.035, z + 0.14 * tileW, z + 0.4 * tileW, '#fff3c4', null, null);
    }

    // Wall clock (static hands)
    function drawWallClock(plane, at, u, z, r, tileW, tileH, originX, originY) {
        onWall(plane, at, u, z, tileW, tileH, originX, originY, () => {
            ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2);
            ctx.fillStyle = '#f4ead6'; ctx.fill();
            ctx.lineWidth = 3; ctx.strokeStyle = '#3a2a1a'; ctx.stroke();
            ctx.strokeStyle = '#2b2118'; ctx.lineWidth = 1;
            for (let i = 0; i < 12; i++) {
                const a = (i / 12) * Math.PI * 2;
                ctx.beginPath();
                ctx.moveTo(Math.cos(a) * r * 0.78, Math.sin(a) * r * 0.78);
                ctx.lineTo(Math.cos(a) * r * 0.94, Math.sin(a) * r * 0.94);
                ctx.stroke();
            }
            // hands at 10:10
            ctx.lineWidth = 2.5;
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.lineTo(Math.cos(-Math.PI * 0.33) * r * 0.55, Math.sin(-Math.PI * 0.33) * r * 0.55);
            ctx.stroke();
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.lineTo(Math.cos(Math.PI * 0.17) * r * 0.78, Math.sin(Math.PI * 0.17) * r * 0.78);
            ctx.stroke();
            ctx.beginPath(); ctx.arc(0, 0, 2, 0, Math.PI * 2); ctx.fillStyle = '#c0392b'; ctx.fill();
        });
    }

    // Framed picture on a wall
    function drawWallPicture(plane, at, u, z, w, h, c1, c2, tileW, tileH, originX, originY) {
        const P = makeWallPlane(plane, at, tileW, tileH, originX, originY);
        blockQuad(P, u - w / 2, u + w / 2, z, z + h, '#2b2118', '#120c07', 'rgba(255,230,190,0.4)');
        blockQuad(P, u - w / 2 + 0.08, u + w / 2 - 0.08, z + 0.08 * tileW, z + h - 0.08 * tileW, c1, null, null);
        blockQuad(P, u - w / 2 + 0.16, u - 0.02, z + 0.14 * tileW, z + h * 0.6, c2, null, null);
        blockQuad(P, u, u + w / 2 - 0.14, z + h * 0.42, z + h - 0.14 * tileW, 'rgba(255,255,255,0.25)', null, null);
    }

    // Flat floor rug (drawn as low iso tiles so it sits on the floor)
    function drawRug(x1, y1, x2, y2, colA, colB, colEdge, tileW, tileH, originX, originY) {
        for (let y = y1; y <= y2; y++) {
            for (let x = x1; x <= x2; x++) {
                const p = toScreen(x, y, tileW, tileH, originX, originY);
                const hw = tileW / 2 * 0.94, hh = tileH / 2 * 0.94;
                const isEdge = (x === x1 || x === x2 || y === y1 || y === y2);
                const col = isEdge ? colEdge : ((x + y) % 2 ? colA : colB);
                ctx.beginPath();
                ctx.moveTo(p.x, p.y - hh);
                ctx.lineTo(p.x + hw, p.y);
                ctx.lineTo(p.x, p.y + hh);
                ctx.lineTo(p.x - hw, p.y);
                ctx.closePath();
                ctx.fillStyle = col;
                ctx.fill();
            }
        }
    }

    // Small levitating mystery box that hovers over the plaza and blinks (dynamic layer)
    function drawEmergencyBox(now, tileW, tileH, originX, originY) {
        const p = toScreen(PLAZA_CX + 0.5, PLAZA_CY + 0.5, tileW, tileH, originX, originY);
        const cx = p.x;
        const groundY = p.y + tileH * 0.06;
        const u = tileW;
        const hw = u * 0.88;                       // a BIG chest, ~1.75 tiles wide
        const hh = hw / 2;
        const bodyH = u * 0.64;
        const lidH = u * 0.36;
        const active = !!state.emergency;
        // lid swings open when a task is deployed (0 = shut, 1 = wide open)
        const openT = active ? Math.min(1, (state.emgPop || 1) / 0.5) : 0;
        const pulse = 0.5 + 0.5 * Math.sin(now * 0.0045);
        const WOOD_T = '#b9803f', WOOD_L = '#8a5a2c', WOOD_R = '#6b4220';
        const IRON_T = '#4b5563', IRON_L = '#374151', IRON_R = '#1f2937';
        const GOLD_T = '#ffd166', GOLD_L = '#d9a63a', GOLD_R = '#a87a1d';

        // ground shadow
        ctx.save();
        ctx.globalAlpha = 0.34;
        ctx.fillStyle = '#07060a';
        ctx.beginPath();
        ctx.ellipse(cx, groundY + 2, hw * 1.06, hh * 0.78, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        // warm glow behind an active chest
        if (active) {
            const R = u * (1.35 + 0.28 * pulse);
            const g = ctx.createRadialGradient(cx, groundY - bodyH, u * 0.1, cx, groundY - bodyH, R);
            g.addColorStop(0, `rgba(255, 226, 130, ${(0.30 + 0.22 * pulse).toFixed(3)})`);
            g.addColorStop(0.6, 'rgba(255, 150, 90, 0.14)');
            g.addColorStop(1, 'rgba(255, 107, 107, 0)');
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(cx, groundY - bodyH, R, 0, Math.PI * 2);
            ctx.fill();
        }

        const bodyTop = groundY - bodyH;
        // chest body
        drawIsoCube(cx, bodyTop, hw, bodyH, '#5a3717', WOOD_L, WOOD_R);

        // plank seams across both front faces
        ctx.save();
        ctx.strokeStyle = 'rgba(28, 14, 5, 0.55)';
        ctx.lineWidth = Math.max(1, u * 0.022);
        for (let i = 1; i <= 2; i++) {
            const yy = bodyTop + hh * 0.5 + (bodyH - hh * 0.5) * (i / 3);
            ctx.beginPath();
            ctx.moveTo(cx - hw, yy);
            ctx.lineTo(cx, yy + hh);
            ctx.lineTo(cx + hw, yy);
            ctx.stroke();
        }
        ctx.restore();

        // iron straps down the body
        [-0.52, 0.52].forEach(k => {
            drawIsoCube(cx + hw * k, bodyTop + 1, hw * 0.11, bodyH - 1, IRON_T, IRON_L, IRON_R);
        });
        // gold corner brackets
        [-0.9, 0.9].forEach(k => {
            drawIsoCube(cx + hw * k, bodyTop + u * 0.07, hw * 0.17, u * 0.1, GOLD_T, GOLD_L, GOLD_R);
            drawIsoCube(cx + hw * k, groundY - u * 0.03, hw * 0.17, u * 0.1, GOLD_T, GOLD_L, GOLD_R);
        });

        // treasure glow spilling out of the open lid
        if (openT > 0.05) {
            const gy = bodyTop + hh * 0.25;
            const g2 = ctx.createRadialGradient(cx, gy, 2, cx, gy, hw * 0.95);
            g2.addColorStop(0, `rgba(255, 247, 214, ${(0.85 * openT).toFixed(3)})`);
            g2.addColorStop(0.5, `rgba(255, 196, 90, ${(0.5 * openT).toFixed(3)})`);
            g2.addColorStop(1, 'rgba(255, 140, 60, 0)');
            ctx.fillStyle = g2;
            ctx.beginPath();
            ctx.ellipse(cx, gy, hw * 0.95, hh * 0.85, 0, 0, Math.PI * 2);
            ctx.fill();

            ctx.save();
            ctx.globalAlpha = 0.32 * openT;
            ctx.strokeStyle = '#ffe9a8';
            ctx.lineWidth = Math.max(2, u * 0.05);
            for (let i = 0; i < 6; i++) {
                const a = -Math.PI / 2 + (i - 2.5) * 0.34 + Math.sin(now * 0.0016 + i) * 0.05;
                ctx.beginPath();
                ctx.moveTo(cx + Math.cos(a) * hw * 0.2, gy + Math.sin(a) * hh * 0.2);
                ctx.lineTo(cx + Math.cos(a) * u * (0.85 + 0.2 * pulse), gy + Math.sin(a) * u * 0.85);
                ctx.stroke();
            }
            ctx.restore();
        }

        // lid: hinged at the back edge and swung open
        const lidY = bodyTop - lidH * 1.02;
        ctx.save();
        if (openT > 0.01) {
            const hx = cx, hy = bodyTop - hh;              // far tip of the body = hinge
            ctx.translate(hx, hy);
            ctx.rotate(-openT * 1.05);
            ctx.translate(-hx, -hy);
        }
        drawIsoCube(cx, lidY, hw * 1.05, lidH, WOOD_T, WOOD_L, WOOD_R);
        [-0.52, 0.52].forEach(k => {
            drawIsoCube(cx + hw * 1.05 * k, lidY + 1, hw * 0.11, lidH - 1, IRON_T, IRON_L, IRON_R);
        });
        // gold clasp on the lid lip
        drawIsoCube(cx, lidY + lidH - u * 0.06, hw * 0.16, u * 0.1, GOLD_T, GOLD_L, GOLD_R);
        ctx.restore();

        // hasp + keyhole on the body front
        drawIsoCube(cx, bodyTop + u * 0.04, hw * 0.13, u * 0.2, GOLD_T, GOLD_L, GOLD_R);
        ctx.save();
        ctx.fillStyle = '#1f1408';
        const ky = bodyTop + u * 0.26;
        ctx.beginPath();
        ctx.arc(cx, ky, Math.max(1.5, u * 0.03), 0, Math.PI * 2);
        ctx.fill();
        ctx.fillRect(cx - Math.max(1, u * 0.016), ky, Math.max(2, u * 0.032), u * 0.07);
        ctx.restore();
        // hinges on the back edge
        [-0.45, 0.45].forEach(k => {
            drawIsoCube(cx + hw * k, bodyTop - hh * 0.1 - u * 0.04, hw * 0.1, u * 0.08, IRON_T, IRON_L, IRON_R);
        });

        // beacon on the lid
        ctx.save();
        ctx.globalAlpha = active ? (0.35 + 0.65 * pulse) : (0.12 + 0.2 * pulse);
        ctx.fillStyle = active ? '#ff5d73' : '#8a7f6a';
        ctx.beginPath();
        ctx.arc(cx, lidY - hh - u * 0.12, Math.max(2, u * 0.06), 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
    }

    // ---- big animated letters when an emergency is deployed --------------
    // ---- chunky pixel-art dialog background (low-res canvas scaled up with smoothing off) ----
    const _pxPanels = new Map();
    function pixelPanel(pw, ph, accent) {
        const key = Math.round(pw) + 'x' + Math.round(ph) + '|' + accent;
        let cv = _pxPanels.get(key);
        if (cv) return cv;
        if (_pxPanels.size > 32) _pxPanels.clear();
        const LW = 160;
        const lh = Math.max(20, Math.round(LW * ph / pw));
        cv = document.createElement('canvas');
        cv.width = LW; cv.height = lh;
        const c = cv.getContext('2d');
        // dark violet body with a stepped top light band and bottom shade band
        c.fillStyle = '#150e2e'; c.fillRect(0, 0, LW, lh);
        const tb = Math.max(2, Math.round(lh * 0.16)), bb = Math.max(2, Math.round(lh * 0.22));
        c.fillStyle = 'rgba(130, 100, 230, 0.22)'; c.fillRect(0, 0, LW, tb);
        c.fillStyle = 'rgba(0, 0, 0, 0.30)'; c.fillRect(0, lh - bb, LW, bb);
        // 1px checker dither
        c.fillStyle = 'rgba(255,255,255,0.05)';
        for (let y = 0; y < lh; y += 2) for (let x = ((y / 2) % 2 ? 0 : 1); x < LW; x += 2) c.fillRect(x, y, 1, 1);
        // faint pixel "stars"
        c.fillStyle = 'rgba(255, 230, 160, 0.35)';
        for (let i = 0; i < 14; i++) {
            const sx2 = (i * 37 + 11) % LW, sy2 = (i * 53 + 7) % lh;
            c.fillRect(sx2, sy2, 1, 1);
        }
        // pixel frame: black outer line, accent line, pale inner bevel
        c.fillStyle = '#08040f';
        c.fillRect(0, 0, LW, 2); c.fillRect(0, lh - 2, LW, 2); c.fillRect(0, 0, 2, lh); c.fillRect(LW - 2, 0, 2, lh);
        c.fillStyle = accent;
        c.fillRect(2, 2, LW - 4, 2); c.fillRect(2, lh - 4, LW - 4, 2); c.fillRect(2, 2, 2, lh - 4); c.fillRect(LW - 4, 2, 2, lh - 4);
        c.fillStyle = 'rgba(255,255,255,0.22)';
        c.fillRect(4, 4, LW - 8, 1); c.fillRect(4, 4, 1, lh - 8);
        // corner studs
        c.fillStyle = '#fff3d6';
        [[4, 4], [LW - 6, 4], [4, lh - 6], [LW - 6, lh - 6]].forEach(([x, y]) => c.fillRect(x, y, 2, 2));
        // notched pixel corners
        c.clearRect(0, 0, 1, 1); c.clearRect(LW - 1, 0, 1, 1); c.clearRect(0, lh - 1, 1, 1); c.clearRect(LW - 1, lh - 1, 1, 1);
        _pxPanels.set(key, cv);
        return cv;
    }
    function drawPixelPanel(cx, cy, pw, ph, accent, alpha) {
        const bg = pixelPanel(pw, ph, accent);
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(bg, Math.round(cx - pw / 2), Math.round(cy - ph / 2), Math.round(pw), Math.round(ph));
        ctx.restore();
    }

    function drawEmergencyBanner(now) {
        if (!state.emergency || !state.emgPop) return;
        const T = state.emgPop;
        const DUR = 3.2;
        if (T > DUR) return;
        const W = canvas.width, H = canvas.height;
        const sc0 = Math.min(W, H) / 900;
        const cx = W / 2;
        const baseY = H * 0.27;
        const fade = T > DUR - 0.55 ? Math.max(0, 1 - (T - (DUR - 0.55)) / 0.55) : 1;
        const msg = String(state.emergency.text || '').toUpperCase();
        if (!msg) return;

        // the task message in the same pixel font as the UNDER CONSTRUCTION banners, popping in on a pixel panel
        ctx.save();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        let fs = Math.round(52 * sc0);
        let lines = [];
        const fitW = W * 0.70;                       // leave room for the pop overshoot + panel padding
        for (; fs >= Math.round(14 * sc0); fs -= 2) {
            ctx.font = `${fs}px "Press Start 2P", "Courier New", monospace`;
            lines = [];
            let cur = '';
            for (const w of msg.split(/\s+/)) {
                const t = cur ? cur + ' ' + w : w;
                if (ctx.measureText(t).width > fitW && cur) { lines.push(cur); cur = w; } else cur = t;
            }
            if (cur) lines.push(cur);
            if (lines.length <= 3) break;
        }
        const lineH = fs * 1.5;
        const startY = baseY - ((lines.length - 1) * lineH) / 2;
        // pixel-art dialog panel sized to the widest line (with margin for the overshoot), never wider than the screen
        let maxLineW = 0;
        lines.forEach(l => { maxLineW = Math.max(maxLineW, ctx.measureText(l).width); });
        const pw = Math.min(W * 0.96, maxLineW * 1.12 + fs * 2.2);
        const ph = Math.min(H * 0.56, lines.length * lineH + fs * 1.75);
        drawPixelPanel(cx, startY + ((lines.length - 1) * lineH) / 2, pw, ph, '#ff3b5c', fade * 0.93);
        let charIdx = 0;
        const shadow = Math.max(3, Math.round(fs * 0.1));
        lines.forEach((ln, li) => {
            const chars = Array.from(ln);
            let totalW = 0;
            const widths = chars.map(ch => { const w = ctx.measureText(ch).width; totalW += w; return w; });
            let x = cx - totalW / 2;
            const y0 = startY + li * lineH + fs * 0.8;      // visually centred inside the panel (Press Start 2P ink sits high)
            chars.forEach((ch, ci) => {
                const cw = widths[ci];
                const px = x + cw / 2;
                x += cw;
                const local = T - charIdx * 0.028;
                charIdx++;
                if (local <= 0) return;
                const k = Math.min(1, local / 0.28);
                const c1 = 1.70158, c3 = c1 + 1;                  // ease-out-back overshoot
                const sc = 1 + c3 * Math.pow(k - 1, 3) + c1 * Math.pow(k - 1, 2);
                const bob = Math.sin(T * 6.5 - ci * 0.5) * fs * 0.055 * Math.min(1, local);
                ctx.save();
                ctx.globalAlpha = fade;
                ctx.translate(px, y0 + bob);
                ctx.scale(sc, sc);
                // banner-style hard pixel shadow, then the yellow letter
                ctx.fillStyle = '#120d05';
                ctx.fillText(ch, shadow, shadow);
                ctx.fillStyle = '#ffd94a';
                ctx.fillText(ch, 0, 0);
                ctx.restore();
            });
        });
        ctx.restore();
    }

// =====================================================================
    // 16. STATIC WORLD
    // =====================================================================
    const PLAZA_STONE = ['#a8a49c', '#827e76', '#5f5c56'];
    const GRASS_COLS = ['#76c442', '#327320', '#1e4612'];
    const DIRT_COLS = ['#e5b26e', '#b87a3b', '#875122'];
    const WATER_COLS = ['#5ec7de', '#2e84a6', '#1d556b'];
    const BRICK_COLS = ['#b5533c', '#8f3a2a', '#6b271c'];

    const isRoad = (x, y) => (x >= 16 && x <= 18) || (y >= 16 && y <= 18) || (y >= 36 && y <= 38);
    const inPlaza = (x, y) => x >= PLAZA.x1 && x <= PLAZA.x2 && y >= PLAZA.y1 && y <= PLAZA.y2;
    const inPond = (x, y) => {
        const dx = (x - 9) / 3.3, dy = (y - 45) / 2.6;
        return dx * dx + dy * dy <= 1;
    };
    const roomAtTile = (x, y) => rooms.find(r => x >= r.x1 && x <= r.x2 && y >= r.y1 && y <= r.y2) || null;

    let globalTick = 0;
    let lastFrameTime = performance.now();

    function floorColors(room) {
        switch (room.id) {
            case 'study': return ['#d9a05b', '#a87538', '#7d5222', 'planks'];
            case 'todoboard': return ['#a8452f', '#8a3524', '#6b271c', 'brick'];
            case 'entertainment': return ['#a8452f', '#8a3524', '#6b271c', 'brick'];
            case 'calendar': return ['#8fa3b8', '#6b7f94', '#4a5a6b', 'stone'];
            case 'feast': return ['#8a5a2c', '#6b3e19', '#4a2a10', 'planks'];
            case 'quarters': return ['#c9a67a', '#9a7a54', '#6f5538', 'planks'];
            default: return ['#76c442', '#327320', '#1e4612', 'grass'];
        }
    }

    // =====================================================================
    // 16b. PLANTATIONS (tilled beds, crops, orchard, flowers)
    // =====================================================================
    function drawCrop(gx, gy, kind, seed, tileW, tileH, originX, originY) {
        const p = toScreen(gx, gy, tileW, tileH, originX, originY);
        const u = tileW;
        const v = ((seed * 37) % 11) / 11;               // deterministic variation
        const bx = p.x + (v - 0.5) * u * 0.16;
        const by = p.y + (v - 0.5) * u * 0.08;

        if (kind === 'wheat') {
            for (let i = 0; i < 4; i++) {
                const ox = (i - 1.5) * u * 0.09;
                const oy = ((i % 2) ? 1 : -1) * u * 0.04;
                const h = u * (0.42 + (i % 3) * 0.06);
                drawIsoCube(bx + ox, by + oy - h, u * 0.028, h, '#d9b44e', '#a8852f', '#7a5f1f');
                drawIsoCube(bx + ox, by + oy - h - u * 0.07, u * 0.05, u * 0.07, '#f0d071', '#c9a63c', '#8f7423');
            }
        } else if (kind === 'cabbage') {
            drawIsoCube(bx, by - u * 0.16, u * 0.15, u * 0.16, '#9fe07a', '#5aa63a', '#2f6a1c');
            drawIsoCube(bx, by - u * 0.2, u * 0.09, u * 0.09, '#c6f2a8', '#7cc457', '#3f8422');
        } else if (kind === 'corn') {
            drawIsoCube(bx, by - u * 0.62, u * 0.03, u * 0.62, '#5f9b34', '#3d6b21', '#254414');
            drawIsoCube(bx, by - u * 0.5, u * 0.07, u * 0.16, '#e8cf5a', '#b49a30', '#7d6817');
            drawIsoCube(bx, by - u * 0.36, u * 0.09, u * 0.05, '#7cc457', '#4f8b2e', '#2c561a');
            drawIsoCube(bx, by - u * 0.58, u * 0.09, u * 0.05, '#7cc457', '#4f8b2e', '#2c561a');
        } else if (kind === 'pumpkin') {
            drawIsoCube(bx, by - u * 0.2, u * 0.17, u * 0.2, '#e08a34', '#b3651f', '#7d4310');
            drawIsoCube(bx, by - u * 0.26, u * 0.04, u * 0.07, '#3d6b21', '#254414', '#162c0c');
        }
    }

    function drawTilledBed(x1, y1, x2, y2, kind, seed0, tileW, tileH, originX, originY) {
        for (let y = y1; y <= y2; y++) {
            for (let x = x1; x <= x2; x++) {
                drawBlock(x, y, tileW, tileH, originX, originY, 0,
                    '#6b4a2a', '#553a20', '#3d2916', 'dirt', tileW * 0.06);
                // furrow line
                drawBlock(x, y, tileW, tileH, originX, originY, tileW * 0.05,
                    '#4b3220', '#3a2517', '#281a0f', 'dirt', tileW * 0.03);
                drawCrop(x + 0.5, y + 0.5, kind, seed0 + x * 7 + y * 13, tileW, tileH, originX, originY);
                blockTile(x, y);
            }
        }
    }

    function drawOrchardTree(gx, gy, fruit, seed, tileW, tileH, originX, originY) {
        const p = toScreen(gx, gy, tileW, tileH, originX, originY);
        const u = tileW;
        drawShadowRect(gx - 0.55, gy - 0.55, gx + 0.55, gy + 0.55, tileW, tileH, originX, originY, 0.24);
        drawIsoCube(p.x, p.y - u * 0.62, u * 0.09, u * 0.62, '#8a5a2c', '#6b4220', '#4a2c13');
        drawIsoCube(p.x, p.y - u * 0.94, u * 0.34, u * 0.34, '#7cc457', '#3f9c32', '#255e1c');
        drawIsoCube(p.x, p.y - u * 1.2, u * 0.24, u * 0.28, '#9fe07a', '#5aa63a', '#2f6a1c');
        for (let i = 0; i < 5; i++) {
            const a = (seed + i * 1.7) % 6.283;
            const rr = u * 0.26;
            drawIsoCube(p.x + Math.cos(a) * rr, p.y - u * 1.0 + Math.sin(a) * rr * 0.5,
                u * 0.05, u * 0.05, fruit, fruit, fruit);
        }
        blockTile(Math.floor(gx), Math.floor(gy));
    }

    function drawFlowerRow(x0, y, len, seed, tileW, tileH, originX, originY) {
        const palette = ['#ff8fb1', '#ffd166', '#c084fc', '#f97316'];
        for (let i = 0; i < len; i++) {
            const gx = x0 + i, gy = y;
            drawBlock(gx, gy, tileW, tileH, originX, originY, tileW * 0.06,
                '#3f7a2a', '#2c5a1c', '#1c3c12', 'grass', tileW * 0.08);
            const p = toScreen(gx, gy, tileW, tileH, originX, originY);
            const u = tileW;
            drawIsoCube(p.x, p.y - u * 0.2, u * 0.03, u * 0.2, '#3f9c32', '#2c6f22', '#1c4a16');
            const c = palette[(seed + i) % palette.length];
            drawIsoCube(p.x, p.y - u * 0.3, u * 0.06, u * 0.09, c, c, c);
        }
    }

    // =====================================================================
    // 16c. WEATHER: falling snow (drawn over everything, in device pixels)
    // =====================================================================
    const snow = [];
    function initSnow() {
        snow.length = 0;
        const w = canvas.width, h = canvas.height;
        const n = Math.round(Math.min(520, Math.max(140, (w * h) / 4600)));
        const px = w / Math.max(1, window.innerWidth);
        for (let i = 0; i < n; i++) {
            const depth = Math.random();
            snow.push({
                x: Math.random() * w,
                y: Math.random() * h,
                r: Math.max(2, Math.round((1.5 + depth * 3.0) * px)),
                vy: (16 + depth * 54) * px,
                sway: (5 + depth * 16) * px,
                phase: 0.25 + Math.random() * 1.5,
                seed: Math.random() * Math.PI * 2,
                a: 0.45 + depth * 0.5
            });
        }
    }

    function updateSnow(dt) {
        const w = canvas.width, h = canvas.height;
        for (let i = 0; i < snow.length; i++) {
            const f = snow[i];
            f.y += f.vy * dt;
            if (f.y > h + f.r) {
                f.y = -f.r * 2;
                f.x = Math.random() * w;
            }
        }
    }

    function drawSnow(now) {
        ctx.save();
        for (let i = 0; i < snow.length; i++) {
            const f = snow[i];
            const sx = f.x + Math.sin(now * 0.0007 * f.phase + f.seed) * f.sway;
            ctx.globalAlpha = f.a;
            ctx.fillStyle = '#f2f8ff';
            ctx.fillRect(Math.round(sx), Math.round(f.y), f.r, f.r);
            ctx.globalAlpha = f.a * 0.45;
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(Math.round(sx + f.r), Math.round(f.y + f.r), Math.max(1, f.r - 1), Math.max(1, f.r - 1));
        }
        ctx.restore();
    }

    // =====================================================================
    // 16d. ROOM CORNER LAMPS (lit only for the room you are standing in)
    // =====================================================================
    function roomCornerPoints(r) {
        return [
            [r.x1 + 0.18, r.y1 + 0.18],
            [r.x2 + 0.82, r.y1 + 0.18],
            [r.x1 + 0.18, r.y2 + 0.82],
            [r.x2 + 0.82, r.y2 + 0.82]
        ];
    }

    // static post + dark lantern cage; the glow is layered on top per frame
    // Timing-board poles are uniformly very tall street lamps (~3x the TV height)
    const TALL_POLE_H = 10.2;
    function tallPoleHeight() {
        return TALL_POLE_H;
    }

    function drawCornerPost(gx, gy, tileW, tileH, originX, originY, tall) {
        const p = toScreen(gx, gy, tileW, tileH, originX, originY);
        const u = tileW;
        drawShadowRect(gx - 0.3, gy - 0.3, gx + 0.3, gy + 0.3, tileW, tileH, originX, originY, 0.26);
        if (tall) {
            // dark contact patch so the footing reads as planted in the floor
            ctx.fillStyle = 'rgba(0,0,0,0.38)';
            ctx.beginPath();
            ctx.ellipse(p.x, p.y + u * 0.03, u * 0.4, u * 0.16, 0, 0, Math.PI * 2);
            ctx.fill();
        }
        if (tall) {
            // concrete pad sunk into the floor
            drawIsoCube(p.x, p.y - u * 0.06, u * 0.36, u * 0.1, '#7d838b', '#5d636b', '#41464d');
            // stone footing block
            drawIsoCube(p.x, p.y - u * 0.26, u * 0.24, u * 0.2, '#8b8f96', '#6b7078', '#4b5057');
            // iron anchor plate + sleeve where the shaft enters the footing
            drawIsoCube(p.x, p.y - u * 0.29, u * 0.15, u * 0.03, '#3a4048', '#23282e', '#171b20');
            drawIsoCube(p.x, p.y - u * 0.36, u * 0.1, u * 0.07, '#4a5058', '#2f353c', '#1e2328');
            ctx.fillStyle = '#14181c';
            [[-0.2, 0], [0.2, 0], [0, -0.2], [0, 0.2]].forEach(([dx, dy]) => {
                ctx.fillRect(p.x + dx * u - Math.max(1, u * 0.03), p.y - u * 0.365 + dy * u * 0.5 - Math.max(1, u * 0.03), Math.max(2, u * 0.06), Math.max(2, u * 0.06));
            });
        } else {
            drawIsoCube(p.x, p.y - u * 0.14, u * 0.17, u * 0.14, '#8b8f96', '#6b7078', '#4b5057'); // stone base
        }
        if (tall) {
            // street-lamp pole: slim shaft climbing high, lantern on top, board hangs from the arm below it
            const H = tallPoleHeight(p.y, u);
            drawIsoCube(p.x, p.y - u * (H - 0.44), u * 0.058, u * (H - 0.72), '#4a5058', '#31363d', '#20242a'); // tall shaft
            drawIsoCube(p.x, p.y - u * 1.2, u * 0.11, u * 0.1, '#5a616b', '#3d434c', '#2a2f36');   // collar ring
            if (H > 4.5) drawIsoCube(p.x, p.y - u * (H * 0.5), u * 0.09, u * 0.08, '#5a616b', '#3d434c', '#2a2f36');   // mid ring
            if (H > 7.5) drawIsoCube(p.x, p.y - u * (H * 0.75), u * 0.08, u * 0.07, '#5a616b', '#3d434c', '#2a2f36');  // upper ring
            drawIsoCube(p.x, p.y - u * (H - 0.34), u * 0.15, u * 0.1, '#5a616b', '#3d434c', '#2a2f36');   // lamp plinth
            drawIsoCube(p.x, p.y - u * H, u * 0.15, u * 0.34, '#262b33', '#1a1e24', '#11141a');   // cage
            drawIsoCube(p.x, p.y - u * (H + 0.02), u * 0.2, u * 0.05, '#6b7078', '#4b5057', '#33383e');    // cap rim
            return;
        }
        drawIsoCube(p.x, p.y - u * 0.66, u * 0.075, u * 0.52, '#4a5058', '#31363d', '#20242a'); // shaft
        drawIsoCube(p.x, p.y - u * 1.02, u * 0.15, u * 0.36, '#262b33', '#1a1e24', '#11141a'); // cage
        drawIsoCube(p.x, p.y - u * 1.04, u * 0.2, u * 0.05, '#6b7078', '#4b5057', '#33383e'); // cap rim
    }

    // lit lantern + halo + light pool for every corner of the entered room
    // (the halo is a cached sprite: 20 lanterns x 60fps would otherwise build 1200 gradients a second)
    function drawCornerLampGlow(gx, gy, accent, now, strength, tileW, tileH, originX, originY, tall) {
        const p = toScreen(gx, gy, tileW, tileH, originX, originY);
        const u = tileW;
        const flick = 0.86 + 0.14 * Math.sin(now * 0.006 + gx * 1.7 + gy * 0.9);
        const a = strength * flick;
        const lx = p.x, ly = p.y - u * (tall ? tallPoleHeight(p.y, u) - 0.17 : 0.8);
        const R = u * 0.78;                       // stays inside the room: ~1 tile of local light

        ctx.save();
        ctx.globalAlpha = Math.min(1, a);
        ctx.drawImage(glowSprite('255,226,160'), lx - R, ly - R, R * 2, R * 2);
        ctx.globalAlpha = Math.min(1, a * 0.75);
        ctx.drawImage(glowSprite('255,176,90'), lx - R * 1.5, ly - R * 1.5, R * 3, R * 3);

        // glowing pane inside the cage
        ctx.globalAlpha = a;
        ctx.fillStyle = '#ffe9b0';
        ctx.fillRect(lx - u * 0.09, ly - u * 0.1, u * 0.18, u * 0.2);
        ctx.fillStyle = '#fffdf2';
        ctx.fillRect(lx - u * 0.05, ly - u * 0.07, u * 0.1, u * 0.14);
        if (strength > 0.5) {
            ctx.globalAlpha = a * 0.9;
            ctx.fillStyle = '#fffdf2';
            ctx.fillRect(lx - u * 0.02, ly - u * 0.02, u * 0.04, u * 0.04);
        }

        // pool of warm light on the floor, hugging the post
        ctx.globalAlpha = 0.26 * a;
        ctx.drawImage(glowSprite('255,196,110'), p.x - u * 0.7, p.y - u * 0.28, u * 1.4, u * 0.7);
        ctx.restore();
    }

    // =====================================================================
    // 16e. ENTERTAINMENT CENTER (reacts while the TV routine runs)
    // =====================================================================
    const CINE_GEO = {
        rack: { x: 4.05, y0: 22, y1: 32 },
        spk: [[4.25, 20.6], [4.25, 33.4]]
    };

    function drawEntertainmentCenter(tileW, tileH, originX, originY) {
        const u = tileW;
        const { x, y0, y1 } = CINE_GEO.rack;
        // long low AV cabinet under the screen
        for (let y = y0; y <= y1; y++) {
            drawBlock(x, y, tileW, tileH, originX, originY, 0, '#4a3320', '#33220f', '#1e1408', 'planks', u * 0.46);
            drawBlock(x, y, tileW, tileH, originX, originY, u * 0.46, '#20262e', '#161a20', '#0d1014', 'stone', u * 0.1);
        }
        // gear faces + LED strips on the cabinet front
        for (let y = y0 + 1; y <= y1 - 1; y += 2) {
            drawBlock(x, y, tileW, tileH, originX, originY, u * 0.12, '#2c333d', '#1e242b', '#12161b', 'stone', u * 0.28, 0.86);
            for (let i = 0; i < 6; i++) {
                drawBlock(x, y, tileW, tileH, originX, originY, u * 0.2 + i * u * 0.05,
                    '#4be3a8', '#2fb37e', '#1c7a56', 'stone', u * 0.04, 0.2);
            }
        }
        blockRect(4, y0, 4, y1);
    }

function drawSpeakerTower(gx, gy, tileW, tileH, originX, originY) {
        const p = toScreen(gx, gy, tileW, tileH, originX, originY);
        const u = tileW;
        drawShadowRect(gx - 0.55, gy - 0.55, gx + 0.55, gy + 0.55, tileW, tileH, originX, originY, 0.26);
        drawIsoCube(p.x, p.y - u * 1.0, u * 0.3, u * 0.98, '#2b3038', '#1b1f25', '#101317'); // cabinet
        // drivers (cone + dust cap)
        [0.3, 0.62, 0.86].forEach(k => {
            drawIsoCube(p.x, p.y - u * k, u * (k > 0.8 ? 0.1 : 0.14), u * 0.05, '#3d444e', '#262c33', '#161a1f');
            drawIsoCube(p.x, p.y - u * k - u * 0.04, u * (k > 0.8 ? 0.05 : 0.07), u * 0.04, '#6b7078', '#4b5057', '#33383e');
        });
        blockTile(Math.floor(gx), Math.floor(gy));
    }

    // ---- feast-hall food + cooking -------------------------------------
    function drawFoodPlatter(gx, gy, kind, tileW, tileH, originX, originY) {
        const p = toScreen(gx, gy, tileW, tileH, originX, originY);
        const u = tileW;
        // pewter plate
        drawIsoCube(p.x, p.y - u * 0.1, u * 0.17, u * 0.045, '#e8eef2', '#b7c2c9', '#8b979e');
        if (kind === 'meat') {
            drawIsoCube(p.x, p.y - u * 0.24, u * 0.12, u * 0.12, '#a5442c', '#7d2f1c', '#54200f');
            drawIsoCube(p.x - u * 0.1, p.y - u * 0.22, u * 0.03, u * 0.05, '#f2e6cf', '#d8c8aa', '#b7a687'); // bone
            drawIsoCube(p.x + u * 0.06, p.y - u * 0.28, u * 0.04, u * 0.04, '#6b4a2a', '#4e3419', '#33200e'); // glaze
        } else if (kind === 'chicken') {
            for (let i = 0; i < 2; i++) {
                const ox = (i ? 1 : -1) * u * 0.075;
                drawIsoCube(p.x + ox, p.y - u * 0.2, u * 0.06, u * 0.1, '#d99a4e', '#b3762f', '#824f18');
                drawIsoCube(p.x + ox + u * 0.05, p.y - u * 0.12, u * 0.02, u * 0.06, '#f2e6cf', '#d8c8aa', '#b7a687');
            }
        } else if (kind === 'veg') {
            drawIsoCube(p.x - u * 0.07, p.y - u * 0.18, u * 0.06, u * 0.06, '#9fe07a', '#5aa63a', '#2f6a1c');
            drawIsoCube(p.x + u * 0.06, p.y - u * 0.18, u * 0.05, u * 0.09, '#e08a34', '#b3651f', '#7d4310');
            drawIsoCube(p.x, p.y - u * 0.24, u * 0.05, u * 0.05, '#c084fc', '#8f5ad1', '#5f3a8f');
        } else if (kind === 'bread') {
            drawIsoCube(p.x, p.y - u * 0.2, u * 0.14, u * 0.09, '#d9a86a', '#a87a3c', '#78531f');
            drawIsoCube(p.x, p.y - u * 0.24, u * 0.09, u * 0.03, '#f0c78a', '#c49a5a', '#8f6b32');
        } else if (kind === 'goblet') {
            drawIsoCube(p.x, p.y - u * 0.2, u * 0.05, u * 0.11, '#c9a24a', '#9a7830', '#6b501b');
            drawIsoCube(p.x, p.y - u * 0.25, u * 0.06, u * 0.05, '#8a1f2b', '#641320', '#3f0b14');
        }
    }

    function drawStove(gx, gy, tileW, tileH, originX, originY) {
        const p = toScreen(gx, gy, tileW, tileH, originX, originY);
        const u = tileW;
        drawShadowRect(gx - 0.8, gy - 0.8, gx + 0.8, gy + 0.8, tileW, tileH, originX, originY, 0.3);
        // brick hearth body
        drawIsoCube(p.x, p.y - u * 0.9, u * 0.55, u * 0.9, '#8f3a2a', '#6b271c', '#4a1a12');
        // fire mouth
        drawIsoCube(p.x, p.y - u * 0.34, u * 0.26, u * 0.34, '#1a0d08', '#140a06', '#0d0604');
        drawIsoCube(p.x, p.y - u * 0.24, u * 0.16, u * 0.2, '#ff8b3d', '#f9631a', '#c23f08');
        drawIsoCube(p.x, p.y - u * 0.2, u * 0.08, u * 0.12, '#ffe27a', '#ffbe3c', '#e08a16');
        // pot on the hob
        drawIsoCube(p.x, p.y - u * 1.0, u * 0.24, u * 0.18, '#2b3038', '#1b1f25', '#101317');
        drawIsoCube(p.x, p.y - u * 1.14, u * 0.2, u * 0.05, '#4a5058', '#31363d', '#20242a');
        drawIsoCube(p.x, p.y - u * 1.1, u * 0.07, u * 0.03, '#6b7078', '#4b5057', '#33383e');
        // chimney
        drawIsoCube(p.x - u * 0.3, p.y - u * 1.5, u * 0.14, u * 0.6, '#6b7078', '#4b5057', '#33383e');
        blockRect(Math.floor(gx) - 1, Math.floor(gy), Math.floor(gx) + 1, Math.floor(gy));
    }

    function drawFeastLongTable(gx, gy, len, tileW, tileH, originX, originY) {
        drawFeastTable(gx, gy, len, tileW, tileH, originX, originY);
        const kinds = ['meat', 'chicken', 'veg', 'bread', 'goblet', 'meat', 'veg'];
        for (let i = 0; i < len; i++) {
            const kind = kinds[(i + gx) % kinds.length];
            drawFoodPlatter(gx + 0.15 + i + 0.35, gy + 0.5, kind, tileW, tileH, originX, originY);
            if (i % 2 === 0) drawFoodPlatter(gx + 0.15 + i + 0.7, gy + 0.5, kinds[(i + 3) % kinds.length], tileW, tileH, originX, originY);
        }
        blockRect(gx, gy, gx + len - 1, gy);
    }

    // =====================================================================
    // 16f. STATIC WORLD RENDER
    // =====================================================================
    // Natural meadow: the office plate sits in the middle of an open grass field that rolls out to the hills
    function drawMountainBackdrop(tileW, tileH, originX, originY) {
        const u = tileW;
        const W = worldCanvas.width, H = worldCanvas.height;
        const oLeft = toScreen(0, MAP_H, tileW, tileH, originX, originY);      // west corner
        const oTop = toScreen(0, 0, tileW, tileH, originX, originY);           // north corner
        const oRight = toScreen(MAP_W, 0, tileW, tileH, originX, originY);     // east corner
        const oBottom = toScreen(MAP_W, MAP_H, tileW, tileH, originX, originY);// south corner

        // ---- dusk sky ----
        const sky = ctx.createLinearGradient(0, oTop.y - u * 12, 0, oTop.y + u * 26);
        sky.addColorStop(0, '#0e2038');
        sky.addColorStop(0.55, '#274c6b');
        sky.addColorStop(1, '#5a8c86');
        ctx.fillStyle = sky;
        ctx.fillRect(0, 0, W, H);

        // warm low sun glow on the horizon behind the eastern ridge
        const glow = ctx.createRadialGradient(oRight.x - u * 6, oTop.y - u * 1.5, u, oRight.x - u * 6, oTop.y - u * 1.5, u * 16);
        glow.addColorStop(0, 'rgba(255,196,120,0.42)');
        glow.addColorStop(0.45, 'rgba(255,160,110,0.16)');
        glow.addColorStop(1, 'rgba(255,160,110,0)');
        ctx.fillStyle = glow;
        ctx.fillRect(0, 0, W, H);
        // a scatter of faint stars high in the sky
        let sr0 = 4242;
        const srnd = () => (sr0 = (sr0 * 1103515245 + 12345) % 2147483648) / 2147483648;
        ctx.fillStyle = 'rgba(235,244,255,0.55)';
        for (let i = 0; i < 90; i++) {
            const sx = srnd() * W, sy = srnd() * Math.max(40, oTop.y - u * 3);
            const sz = srnd() > 0.8 ? 2 : 1;
            ctx.fillRect(Math.floor(sx), Math.floor(sy), sz, sz);
        }

        // ---- far mountain range on the horizon ----
        const drawPeak = (x, baseY, w, h, rock, snow) => {
            ctx.save();
            ctx.fillStyle = rock;
            ctx.beginPath();
            ctx.moveTo(x - w / 2, baseY);
            ctx.lineTo(x - w * 0.26, baseY - h * 0.5);
            ctx.lineTo(x - w * 0.12, baseY - h * 0.42);
            ctx.lineTo(x, baseY - h);
            ctx.lineTo(x + w * 0.14, baseY - h * 0.56);
            ctx.lineTo(x + w * 0.28, baseY - h * 0.64);
            ctx.lineTo(x + w / 2, baseY);
            ctx.closePath();
            ctx.fill();
            ctx.fillStyle = 'rgba(0,0,0,0.3)';
            ctx.beginPath();
            ctx.moveTo(x, baseY - h);
            ctx.lineTo(x + w * 0.14, baseY - h * 0.56);
            ctx.lineTo(x + w * 0.28, baseY - h * 0.64);
            ctx.lineTo(x + w / 2, baseY);
            ctx.lineTo(x, baseY);
            ctx.closePath();
            ctx.fill();
            if (snow) {
                ctx.fillStyle = snow;
                ctx.beginPath();
                ctx.moveTo(x, baseY - h);
                ctx.lineTo(x + w * 0.14, baseY - h * 0.56);
                ctx.lineTo(x + w * 0.08, baseY - h * 0.6);
                ctx.lineTo(x + w * 0.03, baseY - h * 0.5);
                ctx.lineTo(x - w * 0.03, baseY - h * 0.56);
                ctx.lineTo(x - w * 0.1, baseY - h * 0.48);
                ctx.lineTo(x - w * 0.26, baseY - h * 0.5);
                ctx.closePath();
                ctx.fill();
            }
            ctx.restore();
        };
        const ridge = (A, B, n, seed, hMax, rock, snow, jitter) => {
            jitter = jitter == null ? 0.7 : jitter;
            let r = seed;
            for (let i = 0; i < n; i++) {
                r = (r * 9301 + 49297) % 233280;
                const t = (i + 0.5 + (r / 233280 - 0.5) * jitter) / n;
                const x = A.x + (B.x - A.x) * t;
                const baseY = A.y + (B.y - A.y) * t + u * 0.4;
                r = (r * 9301 + 49297) % 233280;
                const h = hMax * (0.55 + 0.45 * (r / 233280));
                r = (r * 9301 + 49297) % 233280;
                drawPeak(x, baseY, u * (4.5 + 3.5 * (r / 233280)), h, rock, snow);
            }
        };
        ridge(oLeft, oTop, 9, 11, u * 7.4, '#1c3552', null);
        ridge(oTop, oRight, 9, 29, u * 8.2, '#1c3552', null);
        ridge(oLeft, oTop, 7, 47, u * 5.0, '#2c5270', '#d6e6f2');
        ridge(oTop, oRight, 7, 71, u * 5.4, '#2c5270', '#d6e6f2');

        // rolling green hill band where the field meets the sky
        ctx.save();
        const hillY = oLeft.y - u * 0.6;
        const hg = ctx.createLinearGradient(0, hillY - u * 2.4, 0, hillY + u * 2.4);
        hg.addColorStop(0, '#3d6f4a');
        hg.addColorStop(1, '#3f7d3c');
        ctx.fillStyle = hg;
        ctx.beginPath();
        ctx.moveTo(0, H);
        ctx.lineTo(0, hillY + u * 0.6);
        for (let x = 0; x <= W; x += u * 2.2) {
            ctx.lineTo(x, hillY + Math.sin(x * 0.006) * u * 0.5 + Math.sin(x * 0.013 + 1.7) * u * 0.28 + u * 0.4);
        }
        ctx.lineTo(W, H);
        ctx.closePath();
        ctx.fill();
        // a tree line of tiny blocky firs on the far hill
        let fr = 77;
        const frnd = () => (fr = (fr * 1103515245 + 12345) % 2147483648) / 2147483648;
        for (let i = 0; i < 120; i++) {
            const fx = frnd() * W;
            const fy = hillY + Math.sin(fx * 0.006) * u * 0.5 + Math.sin(fx * 0.013 + 1.7) * u * 0.28 + u * 0.2;
            const fh = u * (0.5 + frnd() * 0.9);
            ctx.fillStyle = frnd() > 0.5 ? '#2f5d33' : '#356a37';
            ctx.beginPath();
            ctx.moveTo(fx, fy);
            ctx.lineTo(fx - fh * 0.38, fy + fh * 0.2);
            ctx.lineTo(fx + fh * 0.38, fy + fh * 0.2);
            ctx.closePath();
            ctx.fill();
        }
        ctx.restore();

        // ---- the grass field itself: diamond tiles blitted from a small sprite set ----
        const makeGrassSprite = (top, left, seed) => {
            const cv = document.createElement('canvas');
            cv.width = Math.ceil(u) + 2;
            cv.height = Math.ceil(tileH) + 2;
            const c = cv.getContext('2d');
            const hw = u / 2;
            const path = () => {
                c.beginPath();
                c.moveTo(hw + 1, 0);
                c.lineTo(u + 1, tileH / 2);
                c.lineTo(hw + 1, tileH);
                c.lineTo(1, tileH / 2);
                c.closePath();
            };
            c.fillStyle = top;
            path(); c.fill();
            // sub-block speckle so it reads as voxel turf, not flat vector green
            let r = seed;
            const rnd = () => (r = (r * 1103515245 + 12345) % 2147483648) / 2147483648;
            const specks = Math.max(8, Math.round(u * tileH / 38));
            for (let i = 0; i < specks; i++) {
                const tx = rnd(), ty = rnd();
                // inside-diamond test in tile space
                if (Math.abs(tx - 0.5) / 0.5 + Math.abs(ty - 0.5) / 0.5 > 1) { rnd(); rnd(); continue; }
                c.fillStyle = rnd() > 0.55 ? 'rgba(255,255,255,0.045)' : 'rgba(0,0,0,0.06)';
                c.fillRect(1 + tx * u - 1.5, (tileH / 2) + (ty - 0.5) * tileH, Math.max(1.5, u * 0.06), Math.max(1.5, tileH * 0.11));
            }
            c.strokeStyle = 'rgba(20,48,22,0.06)';
            c.lineWidth = 1;
            c.beginPath();
            c.moveTo(hw + 1, tileH);
            c.lineTo(u + 1, tileH / 2);
            c.lineTo(u + 1, tileH / 2 + 1);
            c.lineTo(hw + 1, tileH + 1);
            c.closePath();
            c.fillStyle = left;
            c.globalAlpha = 0.25;                 // only a whisper of shading on the left edge, so the field reads flat
            c.fill();
            c.globalAlpha = 1;
            return cv;
        };
        // one soft green with only a whisper of variation, so the field reads as continuous meadow, not a checkerboard
        const FIELD_SPRITES = [
            makeGrassSprite('#4f9e41', '#4b973e', 11),
            makeGrassSprite('#4f9d40', '#4b963d', 23),
            makeGrassSprite('#509f42', '#4c983f', 37),
            makeGrassSprite('#4e9c40', '#4a953d', 53),
            makeGrassSprite('#4f9e42', '#4b973f', 71),
            makeGrassSprite('#509d41', '#4c963e', 89),
            makeGrassSprite('#4e9c41', '#4a963e', 97),
            makeGrassSprite('#4f9f43', '#4b983f', 113)
        ];
        const OUT = 64;                                   // wide open grass field all around the plate
        const halfW = u / 2;
        // flat grass wash under the whole field, so anti-aliased tile edges blend grass into grass (no seams)
        {
            const hillY2 = oLeft.y - u * 0.6;
            ctx.fillStyle = '#4f9e41';
            ctx.beginPath();
            ctx.moveTo(0, H);
            ctx.lineTo(0, hillY2 + u * 0.6);
            for (let x = 0; x <= W; x += u * 2.2) ctx.lineTo(x, hillY2 + Math.sin(x * 0.006) * u * 0.5 + Math.sin(x * 0.013 + 1.7) * u * 0.28 + u * 0.4);
            ctx.lineTo(W, H);
            ctx.closePath();
            ctx.fill();
        }
        // natural grass field: flat diamond tiles (no blocks, no dirt sides) laid out to the horizon
        for (let gy = -OUT; gy < MAP_H + OUT; gy++) {
            for (let gx = -OUT; gx < MAP_W + OUT; gx++) {
                if (gx >= 0 && gy >= 0 && gx < MAP_W && gy < MAP_H) continue;      // the office plate covers these
                const p = toScreen(gx, gy, tileW, tileH, originX, originY);
                if (p.y + tileH < -4 || p.y > H + 4 || p.x + u < -4 || p.x - u > W + 4) continue;
                const hsh = (((gx + 512) * 73856093) ^ ((gy + 512) * 19349663)) >>> 0;
                const sp = FIELD_SPRITES[hsh % FIELD_SPRITES.length];
                ctx.drawImage(sp, Math.round(p.x - tileW / 2), Math.round(p.y));
            }
        }

        // soft sunlit / shaded patches break up the tiling, plus wildflower and tuft details
        ctx.save();
        let dr = 2025;
        const drnd = () => (dr = (dr * 1103515245 + 12345) % 2147483648) / 2147483648;
        for (let i = 0; i < 26; i++) {
            const cx = drnd() * W, cy = (oTop.y + u * 2) + drnd() * (H - oTop.y);
            const rr = u * (3 + drnd() * 7);
            const g2 = ctx.createRadialGradient(cx, cy, 0, cx, cy, rr);
            const light = drnd() > 0.45;
            g2.addColorStop(0, light ? 'rgba(190,235,130,0.13)' : 'rgba(10,40,20,0.16)');
            g2.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = g2;
            ctx.beginPath();
            ctx.ellipse(cx, cy, rr, rr * tileH / u * 1.15, 0, 0, Math.PI * 2);
            ctx.fill();
        }
        // tufts and flowers scattered on the outer field
        for (let i = 0; i < 1500; i++) {
            const gx = -OUT + Math.floor(drnd() * (MAP_W + OUT * 2));
            const gy = -OUT + Math.floor(drnd() * (MAP_H + OUT * 2));
            if (gx >= 0 && gy >= 0 && gx < MAP_W && gy < MAP_H) continue;
            const p = toScreen(gx + drnd(), gy + drnd(), tileW, tileH, originX, originY);
            if (p.y < -10 || p.y > H + 10 || p.x < -10 || p.x > W + 10) continue;
            const kind = drnd();
            if (kind < 0.62) {
                ctx.strokeStyle = drnd() > 0.5 ? 'rgba(120,190,90,0.75)' : 'rgba(60,130,55,0.85)';
                ctx.lineWidth = Math.max(1, u * 0.03);
                for (let b = 0; b < 3; b++) {
                    ctx.beginPath();
                    ctx.moveTo(p.x + (b - 1) * u * 0.09, p.y + tileH * 0.5);
                    ctx.lineTo(p.x + (b - 1) * u * 0.14, p.y + tileH * 0.5 - u * (0.16 + 0.1 * ((i + b) % 3)));
                    ctx.stroke();
                }
            } else if (kind < 0.86) {
                ctx.fillStyle = drnd() > 0.55 ? '#ffe27a' : '#ff9fb5';
                const fs = Math.max(1.5, u * 0.07);
                ctx.fillRect(p.x - fs / 2, p.y + tileH * 0.42, fs, fs);
            } else {
                // little grey meadow rock
                ctx.fillStyle = drnd() > 0.5 ? '#8b9299' : '#6f7a84';
                const rw = u * (0.14 + drnd() * 0.12);
                ctx.beginPath();
                ctx.ellipse(p.x, p.y + tileH * 0.52, rw, rw * 0.55, 0, 0, Math.PI * 2);
                ctx.fill();
            }
        }
        ctx.restore();
    }

    // ---- static-ground sprite cache: each tile variant is painted with drawBlock ONCE per zoom level,
    //      then blitted as a bitmap. Cuts the per-zoom render from ~400 ms to ~40 ms. ----
    const groundSpriteCache = new Map();
    const forestSpriteCache = new Map();
    let spriteDimsKey = '';

    function groundSprite(variant, tileW, tileH, top, left, right, kind, blockH) {
        const key = variant + '|' + top + '|' + left + '|' + right + '|' + kind + '|' + blockH;
        let sp = groundSpriteCache.get(key);
        if (sp) return sp;
        const ox = Math.floor(tileW / 2) + 2, oy = Math.ceil(blockH) + 2;
        const cw = Math.floor(tileW) + 4, ch = oy + Math.ceil(tileH) + 4;
        const cv = document.createElement('canvas');
        cv.width = cw; cv.height = ch;
        const c = cv.getContext('2d');
        const prev = ctx; ctx = c;
        drawBlock(0, 0, tileW, tileH, ox, oy, 0, top, left, right, kind, blockH, 1, variant * 131 + 3);
        ctx = prev;
        sp = { cv, ox, oy };
        groundSpriteCache.set(key, sp);
        return sp;
    }

    function forestSprite(variant, tileW, tileH) {
        const key = variant + '|' + tileW + '|' + tileH;
        let sp = forestSpriteCache.get(key);
        if (sp) return sp;
        const ox = Math.ceil(tileW * 0.65) + 3;
        const oy = Math.ceil(tileW * 1.08) + 3;
        const cw = ox * 2, ch = oy + Math.ceil(tileH) + Math.ceil(tileW * 0.18) + 4;
        const cv = document.createElement('canvas');
        cv.width = cw; cv.height = ch;
        const c = cv.getContext('2d');
        const prev = ctx; ctx = c;
        drawTree(0, 0, tileW, tileH, ox, oy, variant);
        ctx = prev;
        sp = { cv, ox, oy };
        forestSpriteCache.set(key, sp);
        return sp;
    }

    function renderStaticWorld(tileW, tileH, originX, originY) {
        ctx.clearRect(0, 0, worldCanvas.width, worldCanvas.height);

        // ---- the office plate sits in an open meadow of natural grass ----
        let __t = performance.now();
        window.__rt = {};
        drawMountainBackdrop(tileW, tileH, originX, originY);
        window.__rt.backdrop = Math.round(performance.now() - __t); __t = performance.now();

        // ---- ground ----
        const dimsKey = Math.round(tileW) + 'x' + Math.round(tileH);
        if (dimsKey !== spriteDimsKey) { groundSpriteCache.clear(); forestSpriteCache.clear(); spriteDimsKey = dimsKey; }
        const groundH = tileW * 0.16;
        for (let y = 0; y < MAP_H; y++) {
            for (let x = 0; x < MAP_W; x++) {
                const room = roomAtTile(x, y);
                let cols = GRASS_COLS, kind = 'grass';
                if (room) {
                    const fc = floorColors(room);
                    cols = [fc[0], fc[1], fc[2]];
                    kind = fc[3];
                } else if (inPond(x, y)) {
                    cols = WATER_COLS;
                    kind = 'water';
                } else if (isRoad(x, y)) {
                    cols = DIRT_COLS;
                    kind = 'dirt';
                } else if (inPlaza(x, y)) {
                    cols = PLAZA_STONE;
                    kind = 'stone';
                }
                const j = ((x * 37 + y * 61) % 9) / 9;
                const top = j < 0.16 ? cols[1] : cols[0];
                const left = j < 0.3 ? cols[2] : cols[1];
                const sp = groundSprite((x * 131 + y * 17) & 3, tileW, tileH, top, left, cols[2], kind, groundH);
                const gp = toScreen(x, y, tileW, tileH, originX, originY);
                ctx.drawImage(sp.cv, Math.round(gp.x) - sp.ox, Math.round(gp.y) - sp.oy);
            }
        }

        // ---- trees on the open grass ----
        let seedT = 7;
        const rnd = () => (seedT = (seedT * 1103515245 + 12345) % 2147483648) / 2147483648;
        for (let i = 0; i < 90; i++) {
            const tx = 1 + Math.floor(rnd() * (MAP_W - 2));
            const ty = 1 + Math.floor(rnd() * (MAP_H - 2));
            if (roomAtTile(tx, ty) || inRoadPond(tx, ty) || inSite(tx, ty)) continue;
            if (Math.abs(tx - state.user.x) < 3 && Math.abs(ty - state.user.y) < 3) continue;
            const tsp = forestSprite((tx * 7 + ty * 13) & 3, tileW, tileH);
            const tp2 = toScreen(tx + 0.5, ty + 0.5, tileW, tileH, originX, originY);
            ctx.drawImage(tsp.cv, Math.round(tp2.x) - tsp.ox, Math.round(tp2.y) - tsp.oy);
            blockTile(tx, ty);
        }

        window.__rt.groundAndTrees = Math.round(performance.now() - __t); __t = performance.now();
        // ---- plantations ----
        drawTilledBed(5, 20, 7, 22, 'wheat', 3, tileW, tileH, originX, originY);
        drawTilledBed(5, 24, 7, 26, 'cabbage', 5, tileW, tileH, originX, originY);
        drawTilledBed(5, 28, 7, 30, 'corn', 9, tileW, tileH, originX, originY);
        drawTilledBed(9, 20, 10, 24, 'pumpkin', 11, tileW, tileH, originX, originY);
        drawTilledBed(21, 5, 23, 8, 'wheat', 13, tileW, tileH, originX, originY);
        drawTilledBed(26, 5, 28, 8, 'cabbage', 17, tileW, tileH, originX, originY);
        drawTilledBed(30, 5, 32, 8, 'corn', 19, tileW, tileH, originX, originY);
        drawFlowerRow(37, 16, 6, 3, tileW, tileH, originX, originY);
        drawFlowerRow(50, 22, 6, 5, tileW, tileH, originX, originY);
        drawOrchardTree(2.5, 19.5, '#ff5d73', 1, tileW, tileH, originX, originY);
        drawOrchardTree(2.5, 33.5, '#ffd166', 2, tileW, tileH, originX, originY);
        drawOrchardTree(2.5, 50.5, '#ff5d73', 3, tileW, tileH, originX, originY);
        drawOrchardTree(50.5, 16.5, '#c084fc', 4, tileW, tileH, originX, originY);
        drawOrchardTree(50.5, 44.5, '#ffd166', 5, tileW, tileH, originX, originY);

        // ---- props (depth sorted) ----
        const props = [];
        const addProp = (depth, fn) => props.push({ depth, fn });

        // corner lamps for every room
        rooms.forEach(r => {
            roomCornerPoints(r).forEach(([gx, gy], ci) => {
                addProp(gx + gy, () => { drawCornerPost(gx, gy, tileW, tileH, originX, originY, false); blockTile(Math.floor(gx), Math.floor(gy)); });
            });
        });

        // ---- study ----
        addProp(4.4, () => drawBookshelfWall(tileW, tileH, originX, originY));
        addProp(10.6, () => drawRug(6, 10, 12, 13, '#3a5a7a', '#2c4660', '#5a7fa0', tileW, tileH, originX, originY));
        [[5, 8], [9, 7], [12, 9]].forEach(([dx, dy]) => {
            addProp(dx + dy, () => { drawDesk(dx, dy, 3, tileW, tileH, originX, originY); blockRect(dx, dy, dx + 2, dy); });
            addProp(dx + dy + 1.5, () => { drawChair(dx + 1, dy + 1, tileW, tileH, originX, originY); blockTile(dx + 1, dy + 1); });
        });
        addProp(20.5, () => { drawDesk(6, 12, 5, tileW, tileH, originX, originY); blockRect(6, 12, 10, 12); });
        addProp(18.5, () => { drawStudyTable(7.0, 10.0, tileW, tileH, originX, originY); blockRect(7, 10, 8, 10); });
        [[7, 13], [9, 11]].forEach(([cx, cy]) => addProp(cx + cy + 0.2, () => { drawChair(cx, cy, tileW, tileH, originX, originY); blockTile(cx, cy); }));
        addProp(5.6, () => { drawLamp(12.6, 4.6, tileW, tileH, originX, originY); blockTile(12, 4); });
        addProp(19.2, () => { drawPottedPlant(14.2, 5.2, tileW, tileH, originX, originY); blockTile(14, 5); });
        addProp(18.4, () => { drawPottedPlant(4.2, 14.2, tileW, tileH, originX, originY); blockTile(4, 14); });
        addProp(27.2, () => { drawCrate(15.2, 12.2, tileW, tileH, originX, originY); blockTile(15, 12); });

        // ---- management / todo ----
        addProp(25.5 + 35, () => drawRug(6, 45, 14, 47.6, '#3d2c5a', '#2c2043', '#5c4a86', tileW, tileH, originX, originY));
        [[5, 43], [9, 43], [13, 43]].forEach(([dx, dy]) => {
            addProp(dx + dy, () => { drawDesk(dx, dy, 3, tileW, tileH, originX, originY); blockRect(dx, dy, dx + 2, dy); });
            addProp(dx + dy + 1.5, () => { drawChair(dx + 1, dy + 1, tileW, tileH, originX, originY); blockTile(dx + 1, dy + 1); });
        });
        for (let fy = 40; fy <= 42; fy++) addProp(16.2 + fy, () => { drawCrate(16.2, fy + 0.5, tileW, tileH, originX, originY); blockTile(16, fy); });
        addProp(21.4 + 35, () => { drawPottedPlant(4.2, 48.2, tileW, tileH, originX, originY); blockTile(4, 48); });
        addProp(34.2 + 35, () => { drawPottedPlant(16.4, 48.2, tileW, tileH, originX, originY); blockTile(16, 48); });
        addProp(21.8 + 35, () => { drawLamp(4.3, 40.3, tileW, tileH, originX, originY); blockTile(4, 40); });

        // ---- cinema: screen backdrop, entertainment center, speakers, seating ----
        addProp(4.0 + 21, () => drawTVStatic(tileW, tileH, originX, originY));
        addProp(4.1 + 22, () => drawEntertainmentCenter(tileW, tileH, originX, originY));
        CINE_GEO.spk.forEach(([sx, sy]) => addProp(sx + sy, () => drawSpeakerTower(sx, sy, tileW, tileH, originX, originY)));
        addProp(9 + 24, () => { drawSofa(8, 24, 5, 'x', tileW, tileH, originX, originY); blockRect(8, 24, 12, 24); });
        addProp(9 + 28, () => { drawSofa(8, 28, 6, 'x', tileW, tileH, originX, originY); blockRect(8, 28, 13, 28); });
        addProp(9 + 32, () => { drawSofa(8, 32, 5, 'x', tileW, tileH, originX, originY); blockRect(8, 32, 12, 32); });
        // coffee tables between the rows
        [[8.5, 26], [11, 26], [8.5, 30], [11.5, 30]].forEach(([tx, ty]) => {
            addProp(tx + ty, () => {
                const tp = toScreen(tx, ty, tileW, tileH, originX, originY);
                drawIsoCube(tp.x, tp.y - tileW * 0.3, tileW * 0.28, tileW * 0.3, '#8a5a2c', '#6b4220', '#4a2c13');
                drawFoodPlatter(tx + 0.1, ty + 0.1, 'goblet', tileW, tileH, originX, originY);
                blockTile(Math.floor(tx), Math.floor(ty));
            });
        });
        addProp(13.2 + 33.4, () => { drawMusicPlayer(13.2, 33.4, tileW, tileH, originX, originY); blockTile(13, 33); });
        addProp(4.4, () => { drawLamp(4.3, 19.6, tileW, tileH, originX, originY); blockTile(4, 19); });
        addProp(14.2 + 19.6, () => { drawPottedPlant(14.2, 19.6, tileW, tileH, originX, originY); blockTile(14, 19); });
        addProp(14.2 + 34.4, () => { drawPottedPlant(14.2, 34.4, tileW, tileH, originX, originY); blockTile(14, 34); });

        // ---- calendar room ----
        addProp(38 + 31, () => drawRug(38, 24, 46, 31, '#22405a', '#17303f', '#3f6f92', tileW, tileH, originX, originY));
        [[38, 26], [42, 26], [38, 30]].forEach(([dx, dy]) => {
            addProp(dx + dy, () => { drawDesk(dx, dy, 3, tileW, tileH, originX, originY); blockRect(dx, dy, dx + 2, dy); });
            addProp(dx + dy + 1.5, () => { drawChair(dx + 1, dy + 1, tileW, tileH, originX, originY); blockTile(dx + 1, dy + 1); });
        });
        addProp(44.5, () => { drawDesk(42, 33, 4, tileW, tileH, originX, originY); blockRect(42, 33, 45, 33); });
        addProp(46.5, () => { drawPottedPlant(47.2, 33.4, tileW, tileH, originX, originY); blockTile(47, 33); });
        addProp(48.4, () => { drawPottedPlant(47.2, 20.4, tileW, tileH, originX, originY); blockTile(47, 20); });
        addProp(38.4, () => { drawLamp(37.3, 20.4, tileW, tileH, originX, originY); blockTile(37, 20); });

        // ---- feast hall ----
        addProp(21 + 41, () => {
            for (let x = 21; x <= 33; x++) for (let y = 40; y <= 41; y++) {
                drawBlock(x, y, tileW, tileH, originX, originY, tileW * 0.1,
                    '#6b3e19', '#54300f', '#3a2008', 'planks', tileW * 0.12);
            }
            blockRect(21, 40, 33, 41);
        });
        addProp(25 + 40.5, () => { drawFeastTable(25, 40, 5, tileW, tileH, originX, originY); blockRect(25, 40, 29, 40); });
        addProp(27 + 41.9, () => { drawChair(27, 42, tileW, tileH, originX, originY); blockTile(27, 42); });
        addProp(24 + 44.5, () => drawFeastLongTable(24, 44, 8, tileW, tileH, originX, originY));
        addProp(24 + 47.5, () => drawFeastLongTable(24, 47, 8, tileW, tileH, originX, originY));
        addProp(23 + 46, () => { drawBench(23, 46, 10, tileW, tileH, originX, originY); blockRect(23, 46, 32, 46); });
        addProp(23 + 45.4, () => { drawBench(23, 45, 10, tileW, tileH, originX, originY); blockRect(23, 45, 32, 45); });
        addProp(23 + 48.4, () => { drawBench(23, 48, 10, tileW, tileH, originX, originY); blockRect(23, 48, 32, 48); });
        addProp(20.6 + 39.6, () => { drawStove(20.6, 39.6, tileW, tileH, originX, originY); });
        addProp(21 + 42, () => { drawStove(33.4, 41.2, tileW, tileH, originX, originY); });
        [[20.6, 45.5], [34.4, 45.5], [20.6, 50.4], [34.4, 50.4]].forEach(([bx, by]) => {
            addProp(bx + by, () => { drawBrazier(bx, by, tileW, tileH, originX, originY); blockTile(Math.floor(bx), Math.floor(by)); });
        });
        [[33.6, 43.5], [33.6, 44.5], [33.6, 49.4], [33.6, 50.4], [19.6, 43.4]].forEach(([bx, by]) => {
            addProp(bx + by, () => { drawBarrel(bx, by, tileW, tileH, originX, originY); blockTile(Math.floor(bx), Math.floor(by)); });
        });
        addProp(21.4, () => { drawPottedPlant(20.4, 50.4, tileW, tileH, originX, originY); blockTile(20, 50); });

        // ---- quarters: one bed per account ----
        addProp(45.5 + 35, () => drawRug(37, 41, 46, 48, '#4a3f66', '#3a3052', '#6a5a8e', tileW, tileH, originX, originY));
        BEDS.forEach((b, i) => {
            addProp(b.x + b.y, () => drawBed(b.x, b.y, tileW, tileH, originX, originY, '#8b7fc7'));
        });
        // a small nightstand lamp between beds
        addProp(39.5 + 39.6, () => drawLamp(39.3, 39.6, tileW, tileH, originX, originY));
        addProp(45.2 + 39.6, () => drawLamp(45.0, 39.6, tileW, tileH, originX, originY));

        // ---- construction lots: fenced-off plots, pit, soil heaps, tower crane masts ----
        SITES.forEach(site => {
            addProp(site.x1 + site.y1, () => drawSiteProps(site, tileW, tileH, originX, originY));
            blockRect(site.x1, site.y1, site.x2, site.y2);
        });

        // ---- outer meadow trees: a loose belt of blocky trees around the field ----
        let otSeed = 9001;
        const otRnd = () => (otSeed = (otSeed * 1103515245 + 12345) % 2147483648) / 2147483648;
        for (let i = 0; i < 52; i++) {
            const ogx = -18 + otRnd() * (MAP_W + 36);
            const ogy = -18 + otRnd() * (MAP_H + 36);
            if (ogx > -2 && ogy > -2 && ogx < MAP_W + 2 && ogy < MAP_H + 2) continue;
            addProp(ogx + ogy, () => drawTree(ogx, ogy, tileW, tileH, originX, originY));
        }

        window.__rt.setupProps = Math.round(performance.now() - __t); __t = performance.now();
        props.sort((a, b) => a.depth - b.depth);
        props.forEach(p => p.fn());
        window.__rt.drawProps = Math.round(performance.now() - __t);
    }

    function inRoadPond(x, y) {
        return isRoad(x, y) || inPlaza(x, y) || inPond(x, y);
    }

    // =====================================================================
    // 16g. SKY LIFE: birds crossing the meadow, bats at dusk
    // =====================================================================
    const skyLife = { birds: [], bats: [], tBird: 1.5, tBat: 4 };
    function spawnBirdFlock() {
        const dir = Math.random() < 0.5 ? 1 : -1;
        const n = 3 + Math.floor(Math.random() * 4);
        const baseY = 40 + Math.random() * 240;
        const speed = 78 + Math.random() * 70;
        const x0 = dir > 0 ? -50 : canvas.width + 50;
        for (let i = 0; i < n; i++) {
            skyLife.birds.push({
                x: x0 - dir * i * (22 + Math.random() * 26),
                y: baseY + (i % 2 ? 1 : -1) * (8 + Math.random() * 26),
                vx: dir * speed * (0.9 + Math.random() * 0.2),
                bob: Math.random() * 6.28,
                flap: Math.random() * 6.28,
                size: 6 + Math.random() * 5
            });
        }
    }
    function spawnBat() {
        const dir = Math.random() < 0.5 ? 1 : -1;
        skyLife.bats.push({
            x: dir > 0 ? -40 : canvas.width + 40,
            y: 60 + Math.random() * 300,
            vx: dir * (120 + Math.random() * 90),
            ph: Math.random() * 6.28,
            size: 7 + Math.random() * 5
        });
    }
    function updateSkyLife(dt) {
        skyLife.tBird -= dt;
        if (skyLife.tBird <= 0) { spawnBirdFlock(); skyLife.tBird = 6 + Math.random() * 9; }
        skyLife.tBat -= dt;
        if (skyLife.tBat <= 0) { spawnBat(); skyLife.tBat = 5 + Math.random() * 8; }
        for (let i = skyLife.birds.length - 1; i >= 0; i--) {
            const b = skyLife.birds[i];
            b.x += b.vx * dt;
            b.y += Math.sin(b.bob + b.x * 0.004) * 6 * dt;
            b.flap += dt * 9;
            if (b.x < -90 || b.x > canvas.width + 90) skyLife.birds.splice(i, 1);
        }
        for (let i = skyLife.bats.length - 1; i >= 0; i--) {
            const b = skyLife.bats[i];
            b.x += b.vx * dt;
            b.y += Math.sin(b.ph + b.x * 0.012) * 40 * dt + Math.cos(b.ph * 2 + b.x * 0.021) * 18 * dt;
            if (b.x < -70 || b.x > canvas.width + 70) skyLife.bats.splice(i, 1);
        }
    }
    function drawSkyLife(now) {
        ctx.save();
        for (let i = 0; i < skyLife.birds.length; i++) {
            const b = skyLife.birds[i];
            const f = Math.sin(b.flap);
            const s = b.size;
            ctx.save();
            ctx.translate(b.x, b.y);
            ctx.fillStyle = '#1b2430';
            ctx.beginPath();
            ctx.ellipse(0, 0, s * 0.55, s * 0.24, 0, 0, Math.PI * 2);
            ctx.fill();
            const wy = -f * s * 0.85;
            ctx.beginPath();
            ctx.moveTo(-s * 0.1, 0);
            ctx.lineTo(-s * 1.5, wy - s * 0.22);
            ctx.lineTo(-s * 0.45, s * 0.12);
            ctx.closePath();
            ctx.fill();
            ctx.beginPath();
            ctx.moveTo(s * 0.1, 0);
            ctx.lineTo(s * 1.5, wy - s * 0.22);
            ctx.lineTo(s * 0.45, s * 0.12);
            ctx.closePath();
            ctx.fill();
            ctx.fillStyle = '#c98a2e';
            ctx.fillRect((b.vx > 0 ? 1 : -1) * s * 0.5 - (b.vx > 0 ? 0 : s * 0.28), -s * 0.06, s * 0.3, s * 0.12);
            ctx.restore();
        }
        for (let i = 0; i < skyLife.bats.length; i++) {
            const b = skyLife.bats[i];
            const f = Math.sin(now * 0.014 + b.ph);
            const s = b.size;
            ctx.save();
            ctx.translate(b.x, b.y);
            ctx.fillStyle = '#14101c';
            ctx.beginPath();
            ctx.ellipse(0, 0, s * 0.42, s * 0.3, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.beginPath();
            ctx.moveTo(-s * 0.28, -s * 0.24); ctx.lineTo(-s * 0.34, -s * 0.62); ctx.lineTo(-s * 0.08, -s * 0.3); ctx.closePath(); ctx.fill();
            ctx.beginPath();
            ctx.moveTo(s * 0.28, -s * 0.24); ctx.lineTo(s * 0.34, -s * 0.62); ctx.lineTo(s * 0.08, -s * 0.3); ctx.closePath(); ctx.fill();
            const wy = -s * (0.15 + f * 0.75);
            for (let side = -1; side <= 1; side += 2) {
                ctx.beginPath();
                ctx.moveTo(side * s * 0.2, 0);
                ctx.quadraticCurveTo(side * s * 1.0, wy - s * 0.5, side * s * 1.9, wy);
                ctx.quadraticCurveTo(side * s * 1.45, wy + s * 0.4, side * s * 1.15, wy + s * 0.28);
                ctx.quadraticCurveTo(side * s * 0.9, wy + s * 0.62, side * s * 0.65, wy + s * 0.42);
                ctx.quadraticCurveTo(side * s * 0.45, wy + s * 0.7, side * s * 0.2, s * 0.12);
                ctx.closePath();
                ctx.fill();
            }
            ctx.fillStyle = '#ff5a4a';
            ctx.fillRect(-s * 0.2, -s * 0.12, Math.max(1, s * 0.12), Math.max(1, s * 0.1));
            ctx.fillRect(s * 0.1, -s * 0.12, Math.max(1, s * 0.12), Math.max(1, s * 0.1));
            ctx.restore();
        }
        ctx.restore();
    }

    // =====================================================================
    // 16h. CONSTRUCTION LOTS: empty plots being dug out by cranes and soil trucks
    // =====================================================================

    const SITES = [
        { id: 'lotA', x1: 37, y1: 4, x2: 47, y2: 14, crane: { x: 40.2, y: 6.6, h: 6.2, jib: 4.8, base: 0.25 }, lane: { x1: 38.6, y1: 11.4, x2: 46.2, y2: 11.4 }, heaps: [[39.6, 12.8], [45.4, 5.2], [41.0, 5.0]], pit: [40, 8, 45, 10] },
        { id: 'lotB', x1: 21, y1: 10, x2: 32, y2: 16, crane: { x: 25.4, y: 11.9, h: 5.4, jib: 4.2, base: -0.1 }, lane: { x1: 27.6, y1: 14.5, x2: 31.2, y2: 14.5 }, heaps: [[22.6, 15.0], [31.4, 10.8], [29.4, 12.4]], pit: [23, 12, 28, 13] }
    ];
    function inSite(x, y) {
        for (let i = 0; i < SITES.length; i++) {
            const s = SITES[i];
            if (x >= s.x1 && x <= s.x2 && y >= s.y1 && y <= s.y2) return true;
        }
        return false;
    }
    function drawCraneTower(site, tileW, tileH, originX, originY) {
        const u = tileW, c = site.crane;
        const p = toScreen(c.x, c.y, tileW, tileH, originX, originY);
        const baseY = p.y + tileH * 0.5;
        // concrete pad
        drawIsoCube(p.x, baseY - u * 0.06, u * 0.62, u * 0.12, '#9aa1a8', '#7a8188', '#5c636a');
        // lattice mast in alternating yellow segments
        const segH = 0.5;
        const segs = Math.round(c.h / segH);
        for (let i = 0; i < segs; i++) {
            const y = baseY - u * 0.12 - i * u * segH;
            drawIsoCube(p.x, y, u * 0.17, u * segH, i % 2 ? '#f0c23a' : '#e2b32a', '#b58a14', '#8a660c');
            // dark cross brace
            ctx.strokeStyle = 'rgba(30,24,8,0.55)';
            ctx.lineWidth = Math.max(1, u * 0.03);
            ctx.beginPath();
            ctx.moveTo(p.x - u * 0.13, y + u * 0.06);
            ctx.lineTo(p.x + u * 0.13, y + u * segH * 0.8);
            ctx.stroke();
        }
        // warning stripe near the top
        drawIsoCube(p.x, baseY - u * 0.12 - (segs - 1) * u * segH, u * 0.2, u * 0.18, '#d63a2f', '#a82a22', '#7d1f19');
    }
    function drawSiteProps(site, tileW, tileH, originX, originY) {
        const u = tileW;
        // excavated pit: churned dirt tiles
        const pit = site.pit;
        for (let y = pit[1]; y <= pit[3]; y++) {
            for (let x = pit[0]; x <= pit[2]; x++) {
                drawBlock(x, y, tileW, tileH, originX, originY, 0, '#7a5230', '#5c3c22', '#422a17', 'dirt', u * 0.06);
            }
        }
        // soil heaps
        site.heaps.forEach(([hx, hy], hi) => {
            const p = toScreen(hx, hy, tileW, tileH, originX, originY);
            const baseY = p.y + tileH * 0.5;
            const cols = [['#8a5a34', '#6b4224', '#4a2c16'], ['#96643c', '#75502c', '#52381e'], ['#7d5230', '#5f3e22', '#422a16']];
            for (let k = 0; k < 3; k++) {
                const c = cols[(k + hi) % 3];
                drawIsoCube(p.x + (k - 1) * u * 0.26, baseY - u * 0.08 - k * u * 0.02, u * 0.3, u * 0.26 - k * u * 0.05, c[0], c[1], c[2]);
            }
            drawIsoCube(p.x, baseY - u * 0.3, u * 0.24, u * 0.2, cols[0][0], cols[0][1], cols[0][2]);
        });
        // striped safety barriers around the pit corners
        const pitPts = [[pit[0] - 0.4, pit[1] - 0.4], [pit[2] + 0.9, pit[1] - 0.4], [pit[0] - 0.4, pit[3] + 0.9], [pit[2] + 0.9, pit[3] + 0.9]];
        pitPts.forEach(([bx, by]) => {
            const p = toScreen(bx, by, tileW, tileH, originX, originY);
            const baseY = p.y + tileH * 0.5;
            drawIsoCube(p.x, baseY - u * 0.12, u * 0.2, u * 0.24, '#f4f4f4', '#e0651c', '#b84e12');
            ctx.fillStyle = '#f08a1c';
            ctx.fillRect(p.x - u * 0.14, baseY - u * 0.2, u * 0.28, Math.max(2, u * 0.07));
        });
        // a few traffic cones along the lane
        const lane = site.lane;
        for (let i = 0; i < 4; i++) {
            const t = (i + 0.5) / 4;
            const cx = lane.x1 + (lane.x2 - lane.x1) * t;
            const cy = lane.y1 + 0.75;
            const p = toScreen(cx, cy, tileW, tileH, originX, originY);
            const baseY = p.y + tileH * 0.5;
            drawIsoCube(p.x, baseY - u * 0.1, u * 0.1, u * 0.18, '#ff8a1f', '#e06a10', '#b04c08');
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(p.x - u * 0.09, baseY - u * 0.16, u * 0.18, Math.max(1.5, u * 0.045));
        }
        drawCraneTower(site, tileW, tileH, originX, originY);
    }
    function drawDumpTruck(gx, gy, dir, tileW, tileH, originX, originY) {
        const u = tileW;
        const p = toScreen(gx, gy, tileW, tileH, originX, originY);
        const cx = p.x, cy = p.y + tileH * 0.42;
        ctx.fillStyle = 'rgba(0,0,0,0.3)';
        ctx.beginPath();
        ctx.ellipse(cx, cy + u * 0.16, u * 0.9, u * 0.28, 0, 0, Math.PI * 2);
        ctx.fill();
        // wheels
        drawIsoCube(cx - u * 0.46, cy + u * 0.1, u * 0.16, u * 0.16, '#22262b', '#15181c', '#0b0d10');
        drawIsoCube(cx + u * 0.4, cy + u * 0.1, u * 0.16, u * 0.16, '#22262b', '#15181c', '#0b0d10');
        // chassis
        drawIsoCube(cx, cy - u * 0.02, u * 0.66, u * 0.18, '#3a3f45', '#2a2e33', '#1c1f23');
        // dump bed full of soil
        drawIsoCube(cx - dir * u * 0.14, cy - u * 0.26, u * 0.44, u * 0.28, '#e0a01c', '#b47a10', '#8a5a0a');
        drawIsoCube(cx - dir * u * 0.14, cy - u * 0.46, u * 0.33, u * 0.1, '#8a5a34', '#6b4224', '#4a2c16');
        // cab + glass
        drawIsoCube(cx + dir * u * 0.48, cy - u * 0.24, u * 0.3, u * 0.28, '#f2b722', '#c48f14', '#94690c');
        drawIsoCube(cx + dir * u * 0.5, cy - u * 0.42, u * 0.2, u * 0.08, '#9fd6f0', '#6aa9c9', '#4a80a0');
        // headlight
        ctx.fillStyle = '#fff3b0';
        ctx.fillRect(cx + dir * u * 0.72, cy - u * 0.12, Math.max(2, u * 0.07), Math.max(2, u * 0.05));
    }
    // banner texture for unused lots, painted once
    const _ucBanner = { cv: null };
    function ucBannerSprite() {
        if (_ucBanner.cv) return _ucBanner.cv;
        const W = 1024, H = 300;
        const cv = document.createElement('canvas');
        cv.width = W; cv.height = H;
        const c = cv.getContext('2d');
        // dark canvas board
        c.fillStyle = '#1c1409';
        c.fillRect(0, 0, W, H);
        // hazard stripes along the top and bottom edges
        const stripe = (y0, y1) => {
            c.save();
            c.beginPath(); c.rect(0, y0, W, y1 - y0); c.clip();
            c.fillStyle = '#f2c53d';
            c.fillRect(0, y0, W, y1 - y0);
            c.fillStyle = '#1b1b1f';
            for (let x = -H; x < W + H; x += 56) {
                c.beginPath();
                c.moveTo(x, y0); c.lineTo(x + 28, y0); c.lineTo(x + 28 + (y1 - y0), y1); c.lineTo(x + (y1 - y0), y1);
                c.closePath(); c.fill();
            }
            c.restore();
        };
        stripe(0, 26); stripe(H - 26, H);
        // two centred lines: UNDER / CONSTRUCTION (large, inside a safe margin away from the lamps)
        c.textAlign = 'center'; c.textBaseline = 'middle';
        const line = (txt, y, fs) => {
            c.font = fs + 'px "Press Start 2P", monospace';
            c.fillStyle = '#120d05'; c.fillText(txt, W / 2 + 5, y + 5);
            c.fillStyle = '#ffd94a'; c.fillText(txt, W / 2, y);
        };
        line('UNDER', 106, 112);
        let fs = 104;
        do { c.font = fs + 'px "Press Start 2P", monospace'; fs -= 2; } while (c.measureText('CONSTRUCTION').width > W * 0.76 && fs > 16);
        line('CONSTRUCTION', 222, fs + 2);
        // small warning lamps tucked into the free margins
        [52, W - 52].forEach(lx => {
            c.fillStyle = '#f2a51e';
            c.beginPath(); c.moveTo(lx, 128); c.lineTo(lx + 26, 172); c.lineTo(lx - 26, 172); c.closePath(); c.fill();
            c.fillStyle = '#1b1b1f'; c.fillRect(lx - 3, 142, 6, 17); c.fillRect(lx - 3, 163, 6, 5);
        });
        // only keep the cache once the pixel font is really available (otherwise text would fall back)
        if (!document.fonts || document.fonts.check('24px "Press Start 2P"')) _ucBanner.cv = cv;
        return cv;
    }

    function drawLotBanner(site, now, tileW, tileH, originX, originY) {
        const u = tileW;
        const A = toScreen(site.x1 + 0.15, site.y1 + 0.1, tileW, tileH, originX, originY);
        const B = toScreen(site.x2 + 0.85, site.y1 + 0.1, tileW, tileH, originX, originY);
        const bH = u * 1.55;                              // banner height on screen
        const lift = u * 0.55;                           // gap between ground and the banner's bottom edge
        const sag = Math.sin(now * 0.0012) * u * 0.035;  // gentle flutter
        const board = ucBannerSprite();
        // timber posts at both ends
        ctx.fillStyle = '#6b4224';
        ctx.fillRect(A.x - u * 0.08, A.y - lift - bH - u * 0.16, u * 0.16, lift + bH + u * 0.16);
        ctx.fillRect(B.x - u * 0.08, B.y - lift - bH - u * 0.16, u * 0.16, lift + bH + u * 0.16);
        ctx.fillStyle = '#8a5a2c';
        ctx.fillRect(A.x - u * 0.08, A.y - lift - bH - u * 0.16, u * 0.05, lift + bH + u * 0.16);
        ctx.fillRect(B.x - u * 0.08, B.y - lift - bH - u * 0.16, u * 0.05, lift + bH + u * 0.16);
        // the banner itself, mapped along the lot's top edge (slight dip in the middle for a slung cloth)
        ctx.save();
        ctx.translate(A.x, A.y - lift - bH + sag);
        ctx.transform((B.x - A.x) / board.width, (B.y - A.y) / board.width, 0, bH / board.height, 0, 0);
        ctx.drawImage(board, 0, 0);
        ctx.restore();
        // two small pennant flags on the post tops
        [A, B].forEach((P, pi) => {
            const topY = P.y - lift - bH - u * 0.16;
            ctx.fillStyle = pi === 0 ? '#e0523a' : '#f2c53d';
            ctx.beginPath();
            ctx.moveTo(P.x, topY);
            ctx.lineTo(P.x + u * 0.42 + Math.sin(now * 0.004 + pi) * u * 0.03, topY + u * 0.12);
            ctx.lineTo(P.x, topY + u * 0.24);
            ctx.closePath();
            ctx.fill();
        });
    }

    function drawConstruction(now, tileW, tileH, originX, originY) {
        const u = tileW;
        SITES.forEach((site, si) => {
            // ---- tower crane jib: slews slowly around the mast top ----
            const c = site.crane;
            const p = toScreen(c.x, c.y, tileW, tileH, originX, originY);
            const baseY = p.y + tileH * 0.5;
            const tx = p.x, ty = baseY - u * 0.12 - u * c.h;
            const ang = (c.base || 0) + Math.sin(now * 0.00021 + si * 1.7) * 0.62;   // slew only sweeps its own lot
            const ca = Math.cos(ang), sa = Math.sin(ang);
            const jib = c.jib;
            ctx.save();
            ctx.translate(tx, ty);
            ctx.scale(1, 0.5);
            ctx.rotate(ang);
            // counter-jib with counterweight
            ctx.fillStyle = '#c99a1c';
            ctx.fillRect(-u * 2.3, -u * 0.13, u * 2.3, u * 0.26);
            ctx.fillStyle = '#565c63';
            ctx.fillRect(-u * 2.35, -u * 0.22, u * 0.55, u * 0.44);
            // main jib
            ctx.fillStyle = '#f2c53d';
            ctx.fillRect(0, -u * 0.14, u * jib, u * 0.28);
            ctx.fillStyle = 'rgba(0,0,0,0.22)';
            ctx.fillRect(0, u * 0.05, u * jib, u * 0.09);
            // lattice web
            ctx.strokeStyle = 'rgba(80,58,10,0.6)';
            ctx.lineWidth = Math.max(1, u * 0.025);
            ctx.beginPath();
            for (let x = 0; x < jib; x += 0.55) {
                ctx.moveTo(u * x, -u * 0.13);
                ctx.lineTo(u * (x + 0.55), u * 0.13);
            }
            ctx.stroke();
            // operator cab
            ctx.fillStyle = '#d9a51f';
            ctx.fillRect(u * 0.35, u * 0.12, u * 0.5, u * 0.42);
            ctx.fillStyle = '#8fd0ea';
            ctx.fillRect(u * 0.42, u * 0.18, u * 0.34, u * 0.22);
            ctx.restore();
            // tie cables from the apex to the jib tip and the counter-jib
            const apexY = ty - u * 1.15;
            const tipX = tx + ca * u * jib, tipY = ty + sa * u * jib * 0.5;
            const backX = tx - ca * u * 2.2, backY = ty - sa * u * 2.2 * 0.5;
            ctx.strokeStyle = 'rgba(30,30,34,0.75)';
            ctx.lineWidth = Math.max(1, u * 0.022);
            ctx.beginPath();
            ctx.moveTo(tx, apexY); ctx.lineTo(tipX, tipY);
            ctx.moveTo(tx, apexY); ctx.lineTo(backX, backY);
            ctx.moveTo(tx, ty); ctx.lineTo(tx, apexY);
            ctx.stroke();
            // mast apex block
            drawIsoCube(tx, apexY, u * 0.11, u * 0.16, '#f2c53d', '#b58a14', '#8a660c');
            // ---- hoist: trolley, cable and a soil bucket swinging down to the ground ----
            const lower = 0.5 + 0.5 * Math.sin(now * 0.00055 + si * 2.1);
            const cable = u * (1.1 + lower * (c.h * 0.62));
            drawIsoCube(tipX, tipY + u * 0.05, u * 0.12, u * 0.12, '#3c4148', '#2a2e33', '#1c2024');
            ctx.strokeStyle = '#22252a';
            ctx.lineWidth = Math.max(1, u * 0.02);
            ctx.beginPath();
            ctx.moveTo(tipX, tipY + u * 0.1);
            ctx.lineTo(tipX, tipY + cable);
            ctx.stroke();
            drawIsoCube(tipX, tipY + cable, u * 0.24, u * 0.22, '#6b4224', '#4a2c16', '#33200f');
            drawIsoCube(tipX, tipY + cable - u * 0.1, u * 0.18, u * 0.12, '#8a5a34', '#6b4224', '#4a2c16');
            // ---- soil truck shuttling along the lane ----
            const lane = site.lane;
            const sPos = ((now * 0.000085 + si * 0.37) % 1 + 1) % 1;
            const tri = sPos < 0.5 ? sPos * 2 : 2 - sPos * 2;
            const dir = sPos < 0.5 ? 1 : -1;
            const gx = lane.x1 + (lane.x2 - lane.x1) * tri;
            drawDumpTruck(gx, lane.y1, dir, tileW, tileH, originX, originY);

            // ---- UNDER CONSTRUCTION banner across the top side of this unused lot ----
            drawLotBanner(site, now, tileW, tileH, originX, originY);
        });
    }

    // White walkable-path overlay: dashed route to the clicked tile, hover diamond, plus-shaped steps
    function drawWalkPath(tileW, tileH, originX, originY) {
        const u = tileW;
        ctx.save();
        // the four tile-axis neighbours you can step to from the avatar (the '+')
        const ax = Math.round(state.user.renderX), ay = Math.round(state.user.renderY);
        [[-1, 0], [1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => {
            const tx = ax + dx, ty = ay + dy;
            if (isBlocked(tx, ty)) return;
            const p = toScreen(tx + 0.5, ty + 0.5, tileW, tileH, originX, originY);
            ctx.strokeStyle = 'rgba(255,255,255,0.5)';
            ctx.lineWidth = Math.max(1.2, u * 0.028);
            ctx.beginPath();
            ctx.moveTo(p.x, p.y - u * 0.16);
            ctx.lineTo(p.x + u * 0.32, p.y);
            ctx.lineTo(p.x, p.y + u * 0.16);
            ctx.lineTo(p.x - u * 0.32, p.y);
            ctx.closePath();
            ctx.stroke();
        });

        if (state.path && state.path.length) {
            // soft white glow under the route
            ctx.save();
            ctx.shadowColor = 'rgba(255,255,255,0.85)';
            ctx.shadowBlur = u * 0.35;
            ctx.strokeStyle = 'rgba(255,255,255,0.98)';
            ctx.lineWidth = Math.max(2.2, u * 0.055);
            ctx.setLineDash([u * 0.2, u * 0.12]);
            ctx.beginPath();
            const s0 = toScreen(state.user.renderX, state.user.renderY, tileW, tileH, originX, originY);
            ctx.moveTo(s0.x, s0.y);
            state.path.forEach(t => {
                const p = toScreen(t.x + 0.5, t.y + 0.5, tileW, tileH, originX, originY);
                ctx.lineTo(p.x, p.y);
            });
            ctx.stroke();
            ctx.restore();
            ctx.setLineDash([]);
            state.path.forEach((t, i) => {
                const p = toScreen(t.x + 0.5, t.y + 0.5, tileW, tileH, originX, originY);
                const last = i === state.path.length - 1;
                // white tile footprint so the walkable route reads at a glance
                ctx.save();
                ctx.shadowColor = 'rgba(255,255,255,0.7)';
                ctx.shadowBlur = u * 0.2;
                ctx.fillStyle = last ? 'rgba(255,255,255,0.55)' : 'rgba(255,255,255,0.22)';
                ctx.strokeStyle = last ? 'rgba(255,255,255,1)' : 'rgba(255,255,255,0.6)';
                ctx.lineWidth = Math.max(1, u * 0.025);
                ctx.beginPath();
                ctx.moveTo(p.x, p.y - u * 0.25);
                ctx.lineTo(p.x + u * 0.5, p.y);
                ctx.lineTo(p.x, p.y + u * 0.25);
                ctx.lineTo(p.x - u * 0.5, p.y);
                ctx.closePath();
                ctx.fill();
                ctx.stroke();
                ctx.restore();
            });
        }

        // hovered destination
        const h = state.hover;
        if (h && !isBlocked(h.x, h.y)) {
            const p = toScreen(h.x + 0.5, h.y + 0.5, tileW, tileH, originX, originY);
            ctx.strokeStyle = 'rgba(255,255,255,0.85)';
            ctx.lineWidth = Math.max(1.2, u * 0.028);
            ctx.beginPath();
            ctx.moveTo(p.x, p.y - u * 0.25);
            ctx.lineTo(p.x + u * 0.5, p.y);
            ctx.lineTo(p.x, p.y + u * 0.25);
            ctx.lineTo(p.x - u * 0.5, p.y);
            ctx.closePath();
            ctx.stroke();
        }
        ctx.restore();
    }

    // =====================================================================
    // 16g. DYNAMIC WEATHER / LIGHT FX
    // =====================================================================
    // entertainment center + speaker reaction while the film is playing
    function drawCinemaFX(now, tileW, tileH, originX, originY) {
        const act = state.activity;
        const playing = !!(act && act.spec && act.spec.kind === 'tv');
        const u = tileW;
        const beat = 0.5 + 0.5 * Math.sin(now * (playing ? 0.014 : 0.003));
        const amp = playing ? 1 : 0.32;

        // speaker shock rings
        CINE_GEO.spk.forEach(([sx, sy], si) => {
            const p = toScreen(sx, sy, tileW, tileH, originX, originY);
            for (let k = 0; k < 2; k++) {
                const ph = playing ? ((now * 0.0016 + k * 0.5 + si * 0.25) % 1) : 0;
                if (!playing && k > 0) continue;
                const r = u * (0.18 + ph * 0.5);
                ctx.save();
                ctx.globalAlpha = (1 - ph) * 0.5 * amp;
                ctx.strokeStyle = '#7fe3ff';
                ctx.lineWidth = Math.max(1, u * 0.03);
                ctx.beginPath();
                ctx.arc(p.x, p.y - u * 0.62, r, 0, Math.PI * 2);
                ctx.stroke();
                ctx.restore();
            }
            // cone glow
            ctx.save();
            ctx.globalAlpha = (playing ? 0.25 + 0.45 * beat : 0.12);
            ctx.fillStyle = '#5ad1ff';
            ctx.beginPath();
            ctx.ellipse(p.x, p.y - u * 0.62, u * 0.16, u * 0.09, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
        });

        // AV rack LED bar chasing while active
        if (playing) {
            const { x, y0, y1 } = CINE_GEO.rack;
            for (let y = y0 + 1; y <= y1 - 1; y += 2) {
                const p = toScreen(x + 0.3, y + 0.5, tileW, tileH, originX, originY);
                for (let i = 0; i < 6; i++) {
                    const on = (Math.floor(now * 0.008) + i + y) % 6 < 2;
                    ctx.save();
                    ctx.globalAlpha = on ? 0.95 : 0.25;
                    ctx.fillStyle = on ? '#8bf7c4' : '#2f6b52';
                    ctx.fillRect(p.x - u * 0.2 + i * u * 0.07, p.y - u * 0.2, u * 0.045, u * 0.045);
                    ctx.restore();
                }
            }
        }

        // stove fire flicker in the feast hall
        [[20.6, 39.6], [33.4, 41.2]].forEach(([sx, sy]) => {
            const p = toScreen(sx, sy, tileW, tileH, originX, originY);
            const fl = 0.5 + 0.5 * Math.sin(now * 0.009 + sx);
            ctx.save();
            ctx.globalAlpha = 0.2 + 0.22 * fl;
            ctx.drawImage(glowSprite('255,170,80'), p.x - u * 0.9, p.y - u * 1.4, u * 1.8, u * 1.8);
            ctx.restore();
        });
    }

    // ---- cinema lighting rig: two spotlights from the screen's top corners ----
    function drawTVSpotlights(now, tileW, tileH, originX, originY) {
        const k = state.tvLight;
        if (k <= 0.01) return;
        const u = tileW;
        const P = makeWallPlane(TVGEO.plane, TVGEO.at, tileW, tileH, originX, originY);
        const zTop = (TVGEO.zBase + TVGEO.height) * u;
        const A = P(TVGEO.u0 + 0.55, zTop);
        const B = P(TVGEO.u1 - 0.55, zTop);
        const tp = toScreen(state.user.renderX, state.user.renderY, tileW, tileH, originX, originY);
        const T = { x: tp.x, y: tp.y - u * 0.85 };
        const dx = T.x - A.x, dy = T.y - A.y;
        const len = Math.hypot(dx, dy) || 1;
        const nx = -dy / len, ny = dx / len;

        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        [A, B].forEach((C, ci) => {
            const g = ctx.createLinearGradient(C.x, C.y, T.x, T.y);
            g.addColorStop(0, 'rgba(255,247,216,' + (0.5 * k).toFixed(3) + ')');
            g.addColorStop(0.55, 'rgba(255,232,170,' + (0.17 * k).toFixed(3) + ')');
            g.addColorStop(1, 'rgba(255,220,140,0)');
            ctx.fillStyle = g;
            const w0 = u * 0.05, w1 = u * 0.55;
            ctx.beginPath();
            ctx.moveTo(C.x + nx * w0, C.y + ny * w0);
            ctx.lineTo(T.x + nx * w1, T.y + ny * w1);
            ctx.lineTo(T.x - nx * w1, T.y - ny * w1);
            ctx.lineTo(C.x - nx * w0, C.y - ny * w0);
            ctx.closePath();
            ctx.fill();
            // lamp head + flare at the corner
            ctx.globalAlpha = k;
            ctx.drawImage(glowSprite('255,246,206'), C.x - u * 0.42, C.y - u * 0.42, u * 0.84, u * 0.84);
            ctx.globalAlpha = 1;
            ctx.fillStyle = '#fff9e0';
            ctx.fillRect(C.x - u * 0.05, C.y - u * 0.05, u * 0.1, u * 0.1);
        });
        // pool of light on the avatar
        ctx.globalAlpha = 0.5 * k;
        ctx.drawImage(glowSprite('255,240,196'), T.x - u * 0.9, T.y - u * 0.7, u * 1.8, u * 1.5);
        ctx.restore();
    }

    // ---- disco rig: rotating colour spots + a mirror ball, only while watching ----
    function drawDisco(now, tileW, tileH, originX, originY) {
        const k = state.tvLight;
        if (k <= 0.01) return;
        const u = tileW;
        const c = toScreen(9.2, 27.0, tileW, tileH, originX, originY);
        const COLS = ['255,64,150', '64,200,255', '150,255,110', '255,214,90', '170,110,255'];
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (let i = 0; i < 6; i++) {
            const a = now * 0.0009 * (i % 2 ? 1 : -1) + i * 1.05;
            const R = u * (2.1 + 0.8 * Math.sin(now * 0.0017 + i));
            const sx = c.x + Math.cos(a) * R;
            const sy = c.y + Math.sin(a) * R * 0.5;
            const rr = u * (0.9 + 0.2 * Math.sin(now * 0.003 + i * 2));
            ctx.globalAlpha = k * (0.3 + 0.2 * Math.sin(now * 0.005 + i));
            ctx.drawImage(glowSprite(COLS[i % COLS.length]), sx - rr, sy - rr * 0.55, rr * 2, rr * 1.1);
        }
        ctx.restore();

        // mirror ball hanging over the seating
        const bp = { x: c.x, y: c.y - u * 3.0 + Math.sin(now * 0.0012) * u * 0.06 };
        ctx.save();
        ctx.globalAlpha = k * 0.9;
        ctx.drawImage(glowSprite('210,235,255'), bp.x - u * 0.75, bp.y - u * 0.75, u * 1.5, u * 1.5);
        ctx.globalAlpha = 1;
        drawIsoCube(bp.x, bp.y - u * 0.22, u * 0.2, u * 0.22, '#e6eef8', '#9fb0c4', '#5c6b7d');
        ctx.fillStyle = '#ffffff';
        for (let i = 0; i < 8; i++) {
            const a = now * 0.0016 + i * 0.785;
            ctx.globalAlpha = k * (0.4 + 0.6 * Math.abs(Math.sin(now * 0.007 + i * 1.7)));
            ctx.fillRect(bp.x + Math.cos(a) * u * 0.46, bp.y - u * 0.12 + Math.sin(a) * u * 0.22, 2, 2);
        }
        ctx.restore();
    }

    // ---- CD / case covers in front of the screen: one per library entry ----
    function drawTVCovers(now, tileW, tileH, originX, originY) {
        const u = tileW;
        const n = Math.min(state.media.length, 24);
        const COLS = ['#5ec7de', '#ff4fa3', '#9dff5c', '#ffd166', '#b06fe0', '#ff8a5c'];
        for (let i = 0; i < n; i++) {
            const m = state.media[i];
            const row = Math.floor(i / 12);
            const col = i % 12;
            const gy = 22.35 + col * 0.78;
            const gx = 4.32 + row * 0.42;
            const p = toScreen(gx, gy, tileW, tileH, originX, originY);
            const playing = i === state.tv.dvd;
            const lift = playing ? u * 0.1 + Math.sin(now * 0.004) * u * 0.02 : 0;
            const baseY = p.y - u * 0.6 - lift;
            const h = u * 0.5;
            const w = u * 0.16;

            // shadow on the console top
            ctx.save();
            ctx.globalAlpha = 0.3;
            ctx.fillStyle = '#000';
            ctx.beginPath();
            ctx.ellipse(p.x, p.y - u * 0.02, w * 1.1, w * 0.5, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();

            let c0 = COLS[i % COLS.length], c1 = '#0b1016';
            if (m.kind === 'image' && m.el && m.el.src) {
                // keep the uploaded picture's own colours: paint its blurred average is overkill, use a tinted case
                c0 = '#e8eef2';
            } else if (m.kind === 'title') {
                c0 = COLS[hashStr(m.title) % COLS.length];
            }
            if (playing) {
                ctx.save();
                ctx.globalAlpha = 0.55 + 0.25 * Math.sin(now * 0.006);
                ctx.drawImage(glowSprite('120,230,255'), p.x - u * 0.4, baseY - u * 0.3, u * 0.8, u * 0.8);
                ctx.restore();
            }
            drawIsoCube(p.x, baseY, w, h, c0, c1, '#05080c');
            // spine label + little cover art square
            ctx.save();
            ctx.fillStyle = 'rgba(255,255,255,0.75)';
            ctx.fillRect(p.x - w * 0.55, baseY + h * 0.18, w * 1.1, Math.max(1, h * 0.09));
            ctx.fillStyle = 'rgba(0,0,0,0.45)';
            ctx.fillRect(p.x - w * 0.4, baseY + h * 0.36, w * 0.8, Math.max(1, h * 0.2));
            ctx.restore();
        }
    }

    // ---- time-spent plaques: one per room, live ----
    function fmtDuration(sec) {
        sec = Math.max(0, Math.floor(sec));
        const hh = Math.floor(sec / 3600);
        const mm = Math.floor((sec % 3600) / 60);
        const ss = sec % 60;
        const p2 = (v) => String(v).padStart(2, '0');
        return hh > 0 ? hh + 'h ' + p2(mm) + 'm ' + p2(ss) + 's' : p2(mm) + 'm ' + p2(ss) + 's';
    }

    const PLAQUE_AT = {
        study: [9.0, 14.15],
        todoboard: [10.0, 48.15],
        entertainment: [9.2, 34.15],
        calendar: [42.0, 34.15],
        feast: [27.0, 40.3],
        quarters: [42.0, 48.15]
    };

    function drawRoomPlaques(now, tileW, tileH, originX, originY) {
        const u = tileW;
        rooms.forEach((r, idx) => {
            if (!r.x2 || !r.y2) return;
            // corner placement per room (default bottom-right)
            const CORNER = { todoboard: 3, study: 1 };       // calendar uses the default bottom-right corner
            const ci = CORNER[r.id] != null ? CORNER[r.id] : 3;
            const cp = roomCornerPoints(r)[ci];
            const halfW = 1.35;
            const gx = cp[0];
            const gy = (ci === 0 || ci === 1) ? cp[1] + 0.36 + halfW : cp[1] - 0.36 - halfW;
            const active = state.activeRoom && state.activeRoom.id === r.id;

            // everyone's time in this room, biggest first
            const rows = [];
            if (state.me) rows.push({ name: state.user.name, secs: state.roomTime[r.id] || 0, me: true });
            (state.users || []).forEach(u2 => {
                if (state.me && u2.id === state.me.id) return;
                rows.push({ name: u2.name, secs: (u2.roomTime && u2.roomTime[r.id]) || 0, asleep: u2.status !== 'active' });
            });
            if (!rows.length) rows.push({ name: state.user.name, secs: state.roomTime[r.id] || 0, me: true });
            rows.sort((a2, b2) => b2.secs - a2.secs);
            const shown = rows.slice(0, rows.length > 4 ? 3 : 4);
            const extra = rows.length - shown.length;

            // The card is a real iso board on the x-plane, same alignment as the TV wall.
            const P = makeWallPlane('x', gx, tileW, tileH, originX, originY);
            const y0 = gy - halfW, y1 = gy + halfW;
            const baseHead = u * 0.68, baseRow = u * 0.52;
            const cardH = baseHead + baseRow * shown.length + u * 0.2 + (extra > 0 ? u * 0.3 : 0);
            const z0 = u * 0.62;                           // card stands on short legs, clear of the floor
            const z1 = z0 + cardH;
            const fit = 1;
            const headH = baseHead, rowH = baseRow;

            // contact shadow on the floor under the board
            const shA = P(y0, 0), shB = P(y1, 0);
            ctx.fillStyle = 'rgba(0,0,0,0.26)';
            ctx.beginPath();
            ctx.ellipse((shA.x + shB.x) / 2, (shA.y + shB.y) / 2 + u * 0.08, u * 0.85, u * 0.2, 0.46, 0, Math.PI * 2);
            ctx.fill();


            // frame + plank face — the card glass is semi-transparent so the room shows through
            if (active) {
                ctx.save();
                ctx.shadowColor = r.accent;
                ctx.shadowBlur = Math.max(8, u * 0.3);
                blockQuad(P, y0 - 0.1, y1 + 0.1, z0 - 0.1, z1 + 0.1, '#3d2711', null, null);
                ctx.restore();
            }
            ctx.save();
            ctx.globalAlpha = 0.58;
            blockQuad(P, y0 - 0.1, y1 + 0.1, z0 - 0.1, z1 + 0.1, '#3d2711', 'rgba(0,0,0,0.6)', null);
            // individual planks with alternating tone and dark seams
            const planks = Math.max(3, Math.round(cardH / (u * 0.44)));
            for (let i = 0; i < planks; i++) {
                const pa = z0 + (cardH * i) / planks;
                const pb = z0 + (cardH * (i + 1)) / planks;
                blockQuad(P, y0, y1, pa, pb, i % 2 ? '#8a5a2c' : '#825428', null, null);
                if (i > 0) blockQuad(P, y0, y1, pa, pa + Math.max(1, u * 0.035), 'rgba(50,30,12,0.55)', null, null);
            }
            // top light edge and side shading
            blockQuad(P, y0, y1, z1 - u * 0.05, z1, 'rgba(255,225,170,0.16)', null, null);
            blockQuad(P, y0, y0 + 0.12, z0, z1, 'rgba(0,0,0,0.22)', null, null);
            // header plate
            blockQuad(P, y0, y1, z1 - headH, z1, active ? r.accent : '#5c3a1c', 'rgba(0,0,0,0.45)', null);
            blockQuad(P, y0, y1, z1 - headH, z1 - headH + u * 0.06, 'rgba(0,0,0,0.3)', null, null);
            ctx.restore();

            // room name in big letters
            boardText('x', gx, gy, z1 - headH * 0.5, r.label, u * 0.35 * fit,
                active ? '#1a1408' : '#ffe9b8', tileW, tileH, originX, originY,
                { align: 'center', maxW: halfW * 1.86 * u });

            // per-user time in big letters
            shown.forEach((row, i) => {
                const z = z1 - headH - rowH * (i + 0.55);
                const nm = row.name.substring(0, 8) + (row.asleep ? ' zZ' : '');
                const txt = nm + '  ' + fmtDuration(row.secs);
                boardText('x', gx, gy, z, txt, u * 0.215 * fit,
                    row.me ? '#ffe066' : '#f6e7c4', tileW, tileH, originX, originY,
                    { align: 'center', maxW: halfW * 1.86 * u });
            });
            if (extra > 0) {
                boardText('x', gx, gy, z0 + u * 0.2 * fit, '+' + extra + ' more', u * 0.17 * fit, 'rgba(230,205,160,0.85)',
                    tileW, tileH, originX, originY, { align: 'center', maxW: halfW * 1.8 * u });
            }

            // two timber legs planted on the floor hold the card up
            [y0 + 0.24, y1 - 0.24].forEach(ly => {
                blockQuad(P, ly - 0.07, ly + 0.07, 0, z0 + u * 0.04, '#5a3a1a', 'rgba(0,0,0,0.55)', 'rgba(255,220,160,0.14)');
                blockQuad(P, ly - 0.18, ly + 0.18, 0, u * 0.08, '#3d2711', 'rgba(0,0,0,0.6)', null);
            });

            // iron nails pinning the card to its frame
            [[y0 + 0.05, z0 + u * 0.06], [y1 - 0.05, z0 + u * 0.06], [y0 + 0.05, z1 - u * 0.08], [y1 - 0.05, z1 - u * 0.08]].forEach(([ny, nz]) => {
                blockQuad(P, ny - 0.035, ny + 0.035, nz - u * 0.035, nz + u * 0.035, '#2a1c10', 'rgba(0,0,0,0.6)', null);
            });
        });
    }

    function drawEmergencyMarker(now, tileW, tileH, originX, originY) {
        if (!state.emergency) return;
        const p = toScreen(PLAZA_CX + 0.5, PLAZA_CY + 0.5, tileW, tileH, originX, originY);
        // levitates up and down, and blinks while it is live
        const bob = Math.sin(now * 0.0026) * 7;
        const blink = 0.62 + 0.38 * (0.5 + 0.5 * Math.sin(now * 0.0075));
        const x = p.x;
        const y = p.y - tileW * 2.35 + bob;

        const text = String(state.emergency.text || '');
        ctx.save();
        ctx.globalAlpha = blink;
        const mFs = Math.max(8, Math.round(tileW * 0.28));           // same pixel font as the construction banners
        const msgFont = mFs + 'px "Press Start 2P", monospace';
        ctx.font = msgFont;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        const maxTextW = tileW * 7.4;
        const words = text.split(/\s+/);
        const lines = [];
        let cur = '';
        words.forEach(w => {
            const t = cur ? cur + ' ' + w : w;
            if (ctx.measureText(t).width > maxTextW && cur) { lines.push(cur); cur = w; } else cur = t;
        });
        if (cur) lines.push(cur);
        const shown = lines.slice(0, 3);
        const lineH = mFs + Math.max(5, Math.round(mFs * 0.55));
        let widest = tileW * 2.2;
        shown.forEach(l => { widest = Math.max(widest, ctx.measureText(l).width); });
        const w = Math.min(maxTextW + 40, widest + 36);
        const assignee = '→ ' + (state.emergency.assignee || '');
        ctx.font = 'bold 9px "Courier New", monospace';
        const aw = Math.min(w - 26, ctx.measureText(assignee).width);
        const h = 12 + shown.length * lineH + 22;

        // soft halo so the levitating card reads as a live signal
        const hy = y - h / 2;
        ctx.globalAlpha = blink * 0.5;
        ctx.drawImage(glowSprite('255,60,96'), x - w * 0.62, hy - h * 1.1, w * 1.24, h * 2.4);

        // the message itself on a pixel-art panel
        drawPixelPanel(x, y - h / 2, w, h, '#ff3366', blink * 0.95);
        ctx.globalAlpha = blink;
        ctx.fillStyle = '#ffd94a';
        ctx.font = msgFont;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        shown.forEach((ln, i) => {
            ctx.fillText(ln, x - w / 2 + 16, y - h + 15 + i * lineH);
        });
        ctx.fillStyle = '#ffd166';
        ctx.font = 'bold 9px "Courier New", monospace';
        let at = assignee;
        while (at.length > 1 && ctx.measureText(at).width > w - 32) at = at.slice(0, -1);
        ctx.fillText(at, x - w / 2 + 16, y - 10);

        // pointer
        ctx.beginPath();
        ctx.moveTo(x - 5, y);
        ctx.lineTo(x + 5, y);
        ctx.lineTo(x, y + 7);
        ctx.closePath();
        ctx.fillStyle = '#ff3366';
        ctx.fill();
        ctx.restore();
    }

    // =====================================================================
    // 17b. WANDERING CHARACTERS: Lucifer, Damon, Dr. House, the Professor
    // =====================================================================
    const NPCS = [
        {
            // Lucifer Morningstar (LUCIFER): charcoal three-piece suit, open white shirt,
            // burgundy pocket square, slicked hair, devil-red eyes, feathered wings, always drinking
            id: 'lucifer', name: 'Lucifer', x: 26, y: 30, skin: '#e3b69c', hair: '#14100d',
            suit: ['#26272f', '#191a20', '#0d0e12'], shirt: '#f4f4f7', trouser: '#15161b',
            eye: '#3a2a20', accent: '#b03a2e', devilEyes: true, pocket: true, style: 'suit3',
            wings: true, drink: true,
            lines: [
                'What is it you truly desire?', "I'm the Devil. I punish the guilty.", 'Bloody hell.',
                'Do you know who I am?', 'Tell me. What do you desire?', "I'm the Devil. I don't lie.",
                'The Devil always keeps his word.', 'Detective!', 'I never lie. It is my one rule.',
                'Sin is my specialty.', 'Oh, for Dad\'s sake.', 'Well, aren\'t you a clever one.',
                'Pleasure is my business.', 'I am not the villain of this story.', 'Mazikeen!',
                'Amenadiel.', 'I am a devil of my word.', 'You are the only one who sees the real me.',
                'Nothing is more dangerous than a man with nothing to lose.', 'The truth is all that matters.',
                'I am not afraid of you.', 'That is just rude.', 'Shall we make a deal?',
                'I do love a good punishment.'
            ]
        },
        {
            // Damon Salvatore (The Vampire Diaries): black leather jacket, dark tee,
            // ice-blue eyes that flash vampire red, daylight ring, pet crow on his shoulder
            id: 'damon', name: 'Damon', x: 10, y: 31, skin: '#ecd2c0', hair: '#1b1512',
            suit: ['#2c2624', '#1c1715', '#100d0c'], shirt: '#3b4150', trouser: '#1c1f26',
            eye: '#6ec2ef', accent: '#2f79b8', redEyes: true, ring: true, style: 'leather', crow: true,
            lines: [
                'Hello, brother.', "I'm a vampire. I'm not the good guy.", "You're welcome.",
                'It is called charm. Look it up.', 'I always get what I want.', 'I do bad things. It is kind of my thing.',
                'Elena.', 'Stefan.', 'You are a terrible liar.', 'Nobody is perfect. Except me.',
                'I am not the hero. I am the guy who gets things done.', 'Vampire hearing. It is a gift.',
                'I do not do apologies.', 'I am a lot of things. Bored is not one of them.',
                'Trust me. I am a vampire.', 'This town is full of secrets.', 'I am not going to hurt you. Probably.',
                'Careful. I bite.', 'Katherine.', 'Forever is a long time. I plan to enjoy it.',
                'I am the fun one.', 'You should be afraid of me.', 'Well, that escalated quickly.'
            ]
        },
        {
            // Dr. Gregory House (House M.D.): grey blazer over a blue tee, jeans,
            // stubble, pill bottle in one hand, cane in the other
            id: 'house', name: 'Dr. House', x: 9, y: 44, skin: '#e2b8a2', hair: '#8a7a63',
            suit: ['#6b727b', '#4f555e', '#34383e'], shirt: '#5a86b8', trouser: '#3b4a63',
            eye: '#4a86b8', accent: '#e0a13c', cane: true, pills: true, stubble: true, style: 'blazer',
            lines: [
                'Everybody lies.', 'It is never lupus.', 'You are an idiot.', 'Run the differential.',
                'I am right. You are wrong. Next.', 'The patient is lying.', 'Treat the patient, not the numbers.',
                'I do not care.', 'People do not change.', 'Humanity is overrated.',
                'I diagnose. That is what I do.', 'Wilson!', 'Cuddy.', 'There is no such thing as coincidence.',
                'Everyone lies. Especially patients.', 'I am an ass. I am also right.',
                'The answer is always simpler than you think.', 'Medicine is the science of uncertainty.',
                'If you are not breaking rules, you are not trying.', 'Pain is not a symptom. It is a fact.',
                'I do not need friends. I need answers.', 'It is not a tumor.'
            ]
        },
        {
            // The Professor (Money Heist / La Casa de Papel): red jumpsuit, thick glasses,
            // black harness and a Dalí mask held at his side
            id: 'professor', name: 'Professor', x: 42, y: 26, skin: '#d8ab8e', hair: '#241a14',
            suit: ['#b3392f', '#8e2b23', '#6b1f19'], shirt: '#f0ece2', trouser: '#8e2b23',
            eye: '#3a2e22', accent: '#ddd6c6', glasses: true, jumpsuit: true, mask: true, style: 'jumpsuit',
            lines: [
                'Bella ciao.', 'I am the Professor. I plan; you execute.', 'There are no coincidences.',
                'Everything is calculated.', 'Patience. The plan is perfect.', 'The plan is the plan.',
                'The best thief is the one who never steals.', 'Fear is the enemy of the plan.',
                'We are not criminals. We are professionals.', 'Trust the plan.', 'Everyone has a weakness.',
                'Time is on our side.', 'The police are predictable.', 'Preparation is everything.',
                'We do not improvise. We execute.', 'This is not a robbery. This is a statement.',
                'If you follow the plan, we all go home.', 'There is always a way out.',
                'I have been planning this for years.', 'The biggest risk is not taking one.',
                'In the end, the plan always wins.', 'Bella ciao, my friends.', 'Do not improvise. Ever.'
            ]
        },
        {
            // Doctor Doom: green hooded cloak, steel faceplate mask, green tunic, metal gauntlets, leather belt
            id: 'doom', name: 'Doctor Doom', x: 11, y: 13, skin: '#9aa4ad', hair: '#1f6b34',
            suit: ['#1f6b34', '#155027', '#0c3a1b'], shirt: '#6f7a82', trouser: '#2c4a2f',
            eye: '#d33a2c', accent: '#c9b26a', style: 'cloak',
            lines: [
                "Doom does not kneel.",
                "Bow before Doom!",
                "Doom is pleased.",
                "RICHARDS!",
                "No one defeats Doom.",
                "Doom's will is absolute.",
                "I am Doom, sovereign of Latveria.",
                "Silence! Doom speaks.",
                "Doom does not explain himself.",
                "Your pathetic mind cannot comprehend Doom.",
                "Doom tolerates no failure.",
                "Kneel before your master!",
                "Doom's armor is impervious.",
                "Doom is eternal.",
                "I will not be denied!",
                "Doom commands it.",
                "You dare challenge Doom?",
                "Latveria bows to no one.",
                "Doom has no equals.",
                "Fools! Doom sees all.",
                "Doom shall return.",
                "My mask hides a face you cannot bear.",
                "Doom's word is law.",
                "Science obeys Doom.",
                "Doom is never late.",
                "Doom does not make mistakes.",
                "Even Richards fears Doom.",
                "Doom's patience is finite."
            ]
        },
        {
            // Jerry Seinfeld: 90s navy blazer, white tee, jeans, white sneakers, puffy hair
            id: 'jerry', name: 'Jerry', x: 30, y: 24, skin: '#e8c3a4', hair: '#3b2a1c',
            suit: ['#2c3e66', '#1f2c4a', '#141d33'], shirt: '#f2f2f2', trouser: '#4a6a9a',
            eye: '#3a2a1c', accent: '#c9d3e6', style: 'blazer90',
            lines: [
                "What is the deal with airplane peanuts? That is not a snack, that is a warning.",
                "You know how they say 'it is not you, it is me'? It is you.",
                "Why do we park in a driveway and drive on a parkway? Nobody knows. We just do it.",
                "Men do not care what is on TV. They only care what else is on TV.",
                "Dogs are the leaders of the planet. If you see two dogs, one is the boss.",
                "A bookstore is one of the only pieces of evidence we have that people are still thinking.",
                "People who read the tabloids are easier to lie to.",
                "To me, if life boils down to one thing, it is movement.",
                "Where lipstick is concerned, the important thing is not color, it is accepting that your lips are no longer your own.",
                "When you are single, you are a threat. When you are married, you are just a guy.",
                "I do not think I have ever eaten anything that was not improved by cheese.",
                "The worst thing about the gym is that you have to go.",
                "What is the deal with airline food? It comes in a box with a tiny fork and a big lie.",
                "Nothing in life is fun for the whole family. There has to be a whole family, and they have to have fun.",
                "You know you are getting old when your back goes out more than you do.",
                "I am not a morning person. I am barely an afternoon person.",
                "I have a theory that the only thing that separates us from the animals is our ability to accessorize.",
                "A jacket is not a coat. It is a lie with sleeves.",
                "Socks are the only clothing that can disappear in a machine that never moves.",
                "Why does the laundromat have one broken machine? Because it knows you need it.",
                "The dry cleaner is not cleaning your clothes. He is holding them hostage.",
                "I will never understand people who say 'I am a people person'. What do they mean? They like people? Who does?",
                "You cannot have a conversation with someone who says 'anyway' every four seconds.",
                "What is the deal with the phrase 'it is what it is'? What else could it be? It is that.",
                "Coffee is the only thing that lets me tolerate the people who ask me if I have had my coffee.",
                "Why do they call it a restroom? Resting is the last thing that happens in there.",
                "The parking lot at the mall is a test of the human spirit. Most of us fail.",
                "I have never once been happy to see a voicemail.",
                "There is no such thing as a good time to call a cable company.",
                "You know what the worst part of a vacation is? The pictures. You come back and look at them with other people.",
                "What is the deal with 'sorry I am late, I hit traffic'? Everyone hits traffic. That is not a reason, that is a fact of life.",
                "If you cannot find your keys, they are in the last place you left them. If you cannot find your glasses, you are wearing them. There is no mystery.",
                "The express lane is not express. It is a place where you stand behind a man with forty items and a smile.",
                "Nobody ever admits they are bad at parallel parking. They just drive around the block until the street is empty.",
                "A gym membership is a tax on guilt.",
                "I do not have a gym membership. I have a bag of good intentions with a membership card in it.",
                "Why do we say 'sleep on it'? I have never once woken up smarter.",
                "You can tell a lot about a person by how they react to a broken escalator.",
                "If the elevator is taking too long, we push the button again. As if it forgot.",
                "What is the deal with people who clap when the plane lands? They did not fly the plane.",
                "The best thing about a hotel is the tiny shampoo. The worst thing is the tiny everything else.",
                "You never know how much you love your own bed until you sleep in a bed that smells like a stranger's shampoo.",
                "We are all just people waiting for the microwave to beep.",
                "A refrigerator is a museum of leftovers.",
                "What is the deal with the word pamphlet? It sounds like a medicine.",
                "Nobody ever says 'I am going to take a nap' and then takes one. They say it, then they look at their phone for an hour.",
                "The phone charger is the new umbrella. You never have it when you need it.",
                "What is the deal with 'let us circle back'? Circle back where? We never left the circle.",
                "I once went to the post office. It was like visiting a country with no laws.",
                "The only thing worse than a meeting is a meeting about a meeting.",
                "If you say 'quick question', it is never quick and it is barely a question.",
                "The worst invention of all time is the group photo. Someone always closes their eyes and it is always you.",
                "A calendar is a reminder of everything you did not want to do this week.",
                "Why do people say 'I could care less' when they mean 'I could not care less'? You can hear the brain give up.",
                "You know you are in trouble when the printer makes a noise you have never heard before.",
                "A computer does not hate you. It just does not care about you. That is worse.",
                "The password is not for the computer. It is for you. So you remember that you are not to be trusted.",
                "We spend one third of our lives asleep and the other two thirds talking about how tired we are.",
                "What is the deal with reply all? Who decided everyone needs to hear about my lunch?",
                "The person who invented the reply all button has never been invited to anything since.",
                "There is no such thing as a free lunch. There is a lunch someone else pays for, and it is never free.",
                "Why do we call it fast food? It is not fast. You wait in a line, then you wait in another line.",
                "A menu is a list of promises the kitchen will break.",
                "The waiter says 'enjoy your meal'. You say 'you too'. And now you both have to live with that.",
                "If you eat alone at a restaurant, you are not lonely. You are efficient.",
                "Why is the first chip in the bag always crushed? It is a message from the factory: we do not respect you.",
                "You know what has no calories? The food you eat standing up. That is a fact I just made up.",
                "A salad is not a meal. A salad is a punishment with lettuce.",
                "I do not trust a bakery with no line. What are they hiding?",
                "The best way to find a good pizza place is to find the guy who has been going there for twenty years and has never tried anything else.",
                "What is the deal with decaf coffee? It is coffee for people who want to be disappointed.",
                "Nobody drinks water at a party. We drink it at home, in secret, when no one is judging us.",
                "The ice cream truck plays one song for its entire life. That is a commitment I cannot make.",
                "We say break a leg for luck. If someone is having a bad day, we say 'how are you'. The system is broken.",
                "A sports team loses and we say they choked. They did not choke. They just stopped being good at the exact right time.",
                "You can always tell who won a game by who is still watching after the whistle.",
                "I have never watched a game where I felt I was not wasting my life. And I have watched many.",
                "What is the deal with golf? You chase a ball for four hours and then you thank your friend for the day.",
                "Bowling is the only sport where a machine in the ceiling picks up your failures and sets them up again.",
                "A tie is a ribbon for a man who cannot decide.",
                "The suit is the last uniform we have. Put on a suit and everyone assumes you know where the meeting is.",
                "Nobody knows what a briefcase is for. They carry it so people assume they know where the meeting is.",
                "Why is the umbrella the only thing you never need when you bring it? Because the sky has a sense of humor.",
                "There is no such thing as bad weather. There is only bad preparation and wet socks.",
                "I never trust the weatherman. He has one job and he looks surprised every time.",
                "Summer is a season we wait for all year, then spend complaining about the heat.",
                "You know what the worst thing about winter is? You have to wear a coat indoors to prove you have a coat.",
                "A snowball is a gift you throw at someone. That is the only gift you throw.",
                "New Year is the only holiday where the celebration is just the clock. We watch a clock and we are impressed.",
                "Birthdays are a reminder that you are still here. Some people take that as good news.",
                "What is the deal with gift cards? I give you money, but it has to be spent at one store and it expires. That is a trap with a bow.",
                "The receipt is the most honest thing in the bag. Everything else is marketing.",
                "Nobody ever returns anything because they do not like it. They return it because someone else likes it.",
                "One size fits all is the greatest lie ever told by clothing.",
                "A tie rack is a place where decisions go to die.",
                "If you have a vacuum cleaner that has never been used, you have a rug that has never been honest.",
                "The broom is the only tool that makes you feel like you are making progress and still leaves the dust in the air.",
                "You know what I have learned in my life? Nothing. But I have learned it very fast.",
                "Why do we say back in the day? The day never went anywhere. We went.",
                "And what is the deal with these seats? Five seats, everyone takes one, nobody says a word. That is society, right there."
            ]
        },
        {
            // Ryuk, the shinigami (Death Note): tall and lanky, grey-blue skin, spiky black hair,
            // huge yellow-red eyes, jagged grin, black leather vest and straps, always eating an apple
            id: 'ryuk', name: 'Ryuk', x: 24, y: 31, skin: '#8b99ad', hair: '#141418', wings: true,
            suit: ['#23242b', '#17181d', '#0d0e12'], shirt: '#8b99ad', trouser: '#1c1d24',
            eye: '#f0cf3a', accent: '#b02a2a', style: 'shinigami', tall: 1.22,
            lines: [
                "Apples. I want apples.",
                "Humans are so interesting.",
                "Heh heh heh.",
                "I am Ryuk. Shinigami.",
                "Got any apples?",
                "You cannot see me. Only those who touched the Note can.",
                "This world is rotten. I am here to watch it rot.",
                "Light... you are amusing.",
                "Death is boring. Apples are better.",
                "I have been watching you for a while.",
                "Shinigami do not sleep. We get bored.",
                "The human world smells like apples and lies.",
                "Give me an apple and I will tell you a secret.",
                "I dropped my notebook. It was an accident. Mostly.",
                "You would be surprised what a bored god of death will do.",
                "Heh. Humans are funny little things.",
                "Do not ask me to help. I am only here for the show.",
                "The Shinigami realm is dull. No apples there.",
                "Shinigami eyes see your name and lifespan.",
                "I like this world. It has fruit.",
                "One more apple. Then I will talk.",
                "Death Note rules are simple. Humans make them complicated.",
                "I am not on your side. I am on the apple's side.",
                "Boredom is the deadliest thing a shinigami can feel.",
                "You are fun to watch, human.",
                "Heh heh. This should be entertaining."
            ]
        },
        {
            // Joey Tribbiani (Friends): black leather jacket, dark tee, jeans, a sandwich in his hand
            id: 'joey', name: 'Joey', x: 20, y: 28, skin: '#e6bb9a', hair: '#1d1712',
            suit: ['#26262b', '#1a1a1e', '#0f0f12'], shirt: '#e9e9ea', trouser: '#2f3f63',
            eye: '#3a2a1c', accent: '#c0392b', style: 'leather90', sandwich: true,
            lines: [
                "How you doin'?",
                "Joey doesn't share food!",
                "Hey, I'm Joey. I'm an actor.",
                "Joey Tribbiani, actor.",
                "Smell that? That's the smell of a sandwich.",
                "I'm not just a pretty face. I'm also an actor.",
                "So... how you doin'?",
                "Could I BE any more hungry?",
                "I'm Joey. I eat.",
                "Pizza! Pizza! Pizza!",
                "It's a moo point. It's like a cow's opinion. It doesn't matter.",
                "Joey doesn't share food! Not even a little.",
                "I'm an actor. I pretend for a living.",
                "I'm not dumb. I just don't know things.",
                "Sandwich? What sandwich?",
                "I'm a doctor on TV. That counts.",
                "Let's grab some food. I know a place.",
                "Mmm, meatball sub.",
                "I'm not good with math. I'm good with food.",
                "How YOU doin'?",
                "I'm Joey Tribbiani. I'm a professional.",
                "I once ate a whole pizza. It was a Tuesday.",
                "I don't share food, and I don't share secrets. Unless there's food.",
                "This is not a diet. This is a lifestyle.",
                "Hey, that's my sandwich!"
            ]
        }
    ];


    window.__npcs = NPCS;
    function initNPCs() {
        NPCS.forEach((n, i) => {
            n.renderX = n.x; n.renderY = n.y;
            n.path = []; n.stepCd = 0; n.wait = 1.5 + i * 1.5;
            n.line = ''; n.lineT = 0;
            if (n.crow) {
                n.crowState = { x: n.x + 1.1, y: n.y + 0.6, mode: 'ground', t: 3, ox: 1.1, oy: 0.6, flap: 0 };
            }
            n.talkT = 6 + i * 3.2; n.lineIdx = 0; n.moving = false;
        });
    }

    // emergency ring: one walkable slot per NPC, evenly spaced on a circle around the chest
    function emgSlotFor(i, total) {
        // single line along the bottom border of the emergency room (plaza), facing the chest
        const t = total <= 1 ? 0.5 : i / (total - 1);
        const baseX = 26 + t * 8;
        const tx0 = Math.round(baseX);
        for (const ds of [0, -1, 1, -2, 2]) {
            const tx = Math.max(20, Math.min(35, tx0));
            const ty = Math.max(20, Math.min(35, 60 + ds - tx));
            if (!isBlocked(tx, ty)) return { x: tx, y: ty };
        }
        return { x: tx0, y: 60 - tx0 };
    }

    function updateNPCs(dt) {
        const emgOn = !!state.emergency;
        NPCS.forEach((n, idx) => {
            // dialogue timing: every so often a random line floats above their head
            if (emgOn) {
                // emergency: everyone goes quiet and walks to a ring around the chest
                n.line = ''; n.lineT = 0;
                const slot = emgSlotFor(idx, NPCS.length);
                if (!n.emgMode) { n.emgMode = true; n.emgStuck = 0; n.path = []; n.stepCd = 0; }
                // turn toward the chest: lean + mirror by which side of it they stand on
                const dsx = ((PLAZA_CX + 0.5) - n.renderX) - ((PLAZA_CY + 0.5) - n.renderY);   // chest vs npc, screen-x
                n.faceLean = Math.max(-1, Math.min(1, dsx / 7)) * 0.15;
                n.faceSign = dsx < 0 ? 1 : 0;
                const atSlot = Math.abs(slot.x - n.x) < 0.6 && Math.abs(slot.y - n.y) < 0.6;
                if (!atSlot) {
                    n.emgStuck += dt;
                    if (!n.path.length && n.emgStuck > 0.3) {
                        const p = findPath(Math.round(n.x), Math.round(n.y), slot.x, slot.y);
                        if (p.length) { n.path = p; n.stepCd = 0.25; }
                        n.emgStuck = 0;
                    }
                } else if (n.path.length) n.path.length = 0;
            } else {
                // alert cleared: back to wandering and talking
                if (n.emgMode) { n.emgMode = false; n.faceLean = 0; n.faceSign = 0; n.path.length = 0; n.wait = 0.6 + Math.random() * 2.5; n.stepCd = 0.2; }
                if (n.lineT > 0) {
                    n.lineT -= dt;
                    if (n.lineT <= 0) n.line = '';
                }
                n.talkT -= dt;
                if (n.talkT <= 0) {
                    n.lineIdx = (n.lineIdx + Math.floor(Math.random() * (n.lines.length - 1)) + 1) % n.lines.length;
                    n.line = n.lines[n.lineIdx];
                    n.lineT = 6;
                    n.talkT = 14 + Math.random() * 16;
                }
            }

            // easing between tiles
            const dx = n.x - n.renderX, dy = n.y - n.renderY;
            const d = Math.hypot(dx, dy);
            if (d < 0.04) { n.renderX = n.x; n.renderY = n.y; }
            else { const k = 1 - Math.exp(-9 * dt); n.renderX += dx * k; n.renderY += dy * k; }

            n.stepCd -= dt;
            if (emgOn) {
                if (n.path.length && d < 0.3 && n.stepCd <= 0) {
                    const nx = n.path.shift();
                    n.x = nx.x; n.y = nx.y; n.stepCd = 0.3;
                }
            } else if (n.path.length) {
                if (d < 0.3 && n.stepCd <= 0) {
                    const nx = n.path.shift();
                    n.x = nx.x; n.y = nx.y; n.stepCd = 0.3;
                    if (!n.path.length) n.wait = 2 + Math.random() * 5;
                }
            } else {
                n.wait -= dt;
                if (n.wait <= 0) {
                    for (let tries = 0; tries < 6 && !n.path.length; tries++) {
                        const tx = 3 + Math.floor(Math.random() * (MAP_W - 6));
                        const ty = 3 + Math.floor(Math.random() * (MAP_H - 6));
                        if (isBlocked(tx, ty)) continue;
                        const p = findPath(Math.round(n.x), Math.round(n.y), tx, ty);
                        if (p.length) { n.path = p; n.stepCd = 0.3; }
                    }
                    if (!n.path.length) n.wait = 1 + Math.random() * 2;
                }
            }
            n.moving = n.path.length > 0 || d > 0.15;

            // Damon's crow: hops beside him or perches on his shoulder
            if (n.crowState) {
                const c = n.crowState;
                c.t -= dt;
                if (c.t <= 0) {
                    if (c.mode === 'shoulder') { c.mode = 'ground'; c.ox = (Math.random() < 0.5 ? -1 : 1) * (0.9 + Math.random() * 0.8); c.oy = -0.4 + Math.random() * 0.9; c.t = 4 + Math.random() * 5; }
                    else { c.mode = 'shoulder'; c.ox = 0; c.oy = 0; c.t = 3 + Math.random() * 4; }
                }
                const tx = n.x + c.ox, ty = n.y + c.oy;
                const k = 1 - Math.exp(-3.2 * dt);
                c.x += (tx - c.x) * k;
                c.y += (ty - c.y) * k;
                c.flap = Math.hypot(tx - c.x, ty - c.y) > 0.08 ? Math.min(1, c.flap + dt * 3) : Math.max(0, c.flap - dt * 2);
            }
        });
    }

    function drawWing(bx, by, hw, u, side, now, moving) {
        ctx.save();
        ctx.translate(bx + side * hw * 0.5, by);
        ctx.scale(side, 1);                      // mirror for the left wing
        const lift = (moving ? 0.1 : 0) + Math.sin(now * 0.0021) * 0.05;
        const palette = ['#2b2b36', '#23232d', '#1c1c25', '#262631', '#1e1e27', '#191921'];
        for (let f = 0; f < 6; f++) {
            const ang = 1.04 + lift - f * 0.16;             // top feather points up, lower ones fan out
            const len = u * (1.34 - f * 0.095);
            const wdt = u * 0.15;
            ctx.save();
            ctx.rotate(-ang);
            ctx.fillStyle = palette[f];
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.lineTo(len * 0.42, -wdt * 1.1);
            ctx.lineTo(len * 0.8, -wdt * 0.85);
            ctx.lineTo(len, -wdt * 0.05);
            ctx.lineTo(len * 0.84, wdt * 0.5);
            ctx.lineTo(len * 0.38, wdt * 0.52);
            ctx.closePath();
            ctx.fill();
            ctx.strokeStyle = 'rgba(0,0,0,0.55)';
            ctx.lineWidth = 1;
            ctx.stroke();
            // quill line and a pale feather tip
            ctx.strokeStyle = 'rgba(255,255,255,0.13)';
            ctx.beginPath();
            ctx.moveTo(len * 0.05, 0);
            ctx.lineTo(len * 0.86, -wdt * 0.15);
            ctx.stroke();
            ctx.fillStyle = 'rgba(226,232,240,0.5)';
            ctx.beginPath();
            ctx.moveTo(len * 0.86, -wdt * 0.5);
            ctx.lineTo(len, -wdt * 0.05);
            ctx.lineTo(len * 0.88, wdt * 0.3);
            ctx.closePath();
            ctx.fill();
            ctx.restore();
        }
        // shoulder joint where the wing meets his back
        ctx.fillStyle = '#1a1a22';
        ctx.beginPath();
        ctx.ellipse(u * 0.04, 0, u * 0.13, u * 0.1, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
    }

    function drawCrow(px, py, u, flap, perched) {
        const bob = perched ? 0 : Math.abs(Math.sin(flap * 6)) * u * 0.04;
        const bodyY = py - u * (perched ? 0.46 : 0.1) - bob;
        // shadow on the floor when standing
        if (!perched) {
            ctx.fillStyle = 'rgba(0,0,0,0.3)';
            ctx.beginPath();
            ctx.ellipse(px, py + u * 0.04, u * 0.11, u * 0.05, 0, 0, Math.PI * 2);
            ctx.fill();
        }
        // tail
        ctx.fillStyle = '#0e0e12';
        ctx.beginPath();
        ctx.moveTo(px - u * 0.02, bodyY + u * 0.06);
        ctx.lineTo(px - u * 0.22, bodyY + u * 0.02);
        ctx.lineTo(px - u * 0.03, bodyY + u * 0.02);
        ctx.closePath();
        ctx.fill();
        // body with a pale rim so the black bird reads over dark suits
        drawIsoCube(px, bodyY, u * 0.13, u * 0.13, '#24242c', '#17171c', '#0d0d11');
        ctx.strokeStyle = 'rgba(190,198,212,0.45)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(px - u * 0.11, bodyY + u * 0.03);
        ctx.lineTo(px, bodyY - u * 0.09);
        ctx.lineTo(px + u * 0.12, bodyY + u * 0.03);
        ctx.stroke();
        // head
        drawIsoCube(px + u * 0.1, bodyY - u * 0.06, u * 0.085, u * 0.08, '#202027', '#151519', '#0c0c10');
        // beak
        ctx.fillStyle = '#d9a13c';
        ctx.beginPath();
        ctx.moveTo(px + u * 0.18, bodyY - u * 0.09);
        ctx.lineTo(px + u * 0.27, bodyY - u * 0.075);
        ctx.lineTo(px + u * 0.18, bodyY - u * 0.055);
        ctx.closePath();
        ctx.fill();
        // eye
        ctx.fillStyle = '#e8e2c8';
        ctx.fillRect(px + u * 0.14, bodyY - u * 0.09, Math.max(1, u * 0.022), Math.max(1, u * 0.022));
        // wings
        const lift = Math.sin(flap * 14) * u * 0.06;
        ctx.fillStyle = '#16161b';
        ctx.beginPath();
        ctx.moveTo(px - u * 0.01, bodyY);
        ctx.lineTo(px - u * 0.13, bodyY - u * 0.12 - lift);
        ctx.lineTo(px + u * 0.02, bodyY + u * 0.06);
        ctx.closePath();
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(px + u * 0.05, bodyY);
        ctx.lineTo(px + u * 0.16, bodyY - u * 0.12 - lift);
        ctx.lineTo(px + u * 0.08, bodyY + u * 0.06);
        ctx.closePath();
        ctx.fill();
    }

    function drawNPC(n, tileW, tileH, originX, originY, now) {
        const u = tileW;
        const pt = toScreen(n.renderX, n.renderY, tileW, tileH, originX, originY);
        const bx = pt.x, by = pt.y;
        n.sx = bx; n.sy = by;
        const hw = u * 0.2;
        const phase = now * 0.011;
        const moving = n.moving;
        const legSwing = moving ? Math.sin(phase) * u * 0.09 : 0;
        const armSwing = moving ? Math.cos(phase) * u * 0.08 : 0;
        const bob = moving ? Math.abs(Math.sin(phase)) * u * 0.03 : 0;
        // Ryuk hovers on his wings: lifted off the path, wings beating, feet never touching the floor
        const flying = n.id === 'ryuk';
        const lift = flying ? u * (0.66 + 0.09 * Math.sin(now * 0.0028)) : 0;
        const baseY = by + tileH * 0.2 - bob - lift;

        // shadow (smaller and softer when he is airborne)
        ctx.fillStyle = flying ? 'rgba(0,0,0,0.2)' : 'rgba(0,0,0,0.36)';
        ctx.beginPath();
        ctx.ellipse(bx + u * 0.03, by + tileH * 0.5 + 1, flying ? u * 0.38 : u * 0.32, flying ? tileH * 0.16 : tileH * 0.19, 0, 0, Math.PI * 2);
        ctx.fill();

        // tall characters (Ryuk) are stretched from the feet up
        const tallK = n.tall || 1;
        const faceLean = n.faceLean || 0;
        const faceMirror = n.faceSign === 1;
        if (faceLean !== 0) {
            ctx.save();
            ctx.translate(bx, by + tileH * 0.5);
            ctx.rotate(faceLean);
            ctx.translate(-bx, -(by + tileH * 0.5));
        }
        if (tallK !== 1) {
            ctx.save();
            ctx.translate(bx, by + tileH * 0.5);
            ctx.scale(tallK, tallK);
            ctx.translate(-bx, -(by + tileH * 0.5));
        }
        if (faceMirror) {
            ctx.save();
            ctx.translate(bx, 0);
            ctx.scale(-1, 1);
            ctx.translate(-bx, 0);
        }

        // legs
        drawIsoCube(bx - hw * 0.78, baseY - legSwing, hw * 0.8, u * 0.3, n.trouser, n.trouser, '#0a0b0e');
        drawIsoCube(bx + hw * 0.78, baseY + legSwing, hw * 0.8, u * 0.3, n.trouser, n.trouser, '#0a0b0e');

        const torsoY = baseY - u * 0.34;

        // Lucifer's feathered wings, folded behind the shoulders
        if (n.wings) {
            drawWing(bx, torsoY - u * 0.02, hw, u, -1, now, moving || flying);
            drawWing(bx, torsoY - u * 0.02, hw, u, 1, now, moving || flying);
        }

        // torso (suit / jacket) with a shirt front and accent
        drawIsoCube(bx, torsoY, hw * 1.32, u * 0.36, n.suit[0], n.suit[1], n.suit[2]);
        ctx.fillStyle = n.shirt;
        ctx.fillRect(bx - hw * 0.12, torsoY + u * 0.03, Math.max(2, hw * 0.3), u * 0.24);
        if (n.pocket) {
            ctx.fillStyle = n.accent;
            ctx.fillRect(bx - hw * 0.95, torsoY + u * 0.06, Math.max(2, hw * 0.34), Math.max(2, hw * 0.2));
        }
        // lapel lines
        ctx.strokeStyle = 'rgba(0,0,0,0.45)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(bx - hw * 0.3, torsoY - hw * 0.15);
        ctx.lineTo(bx - hw * 0.08, torsoY + u * 0.22);
        ctx.moveTo(bx + hw * 0.3, torsoY - hw * 0.15);
        ctx.lineTo(bx + hw * 0.08, torsoY + u * 0.22);
        ctx.stroke();

        // arms + hands
        drawIsoCube(bx - hw * 1.92, torsoY + armSwing, hw * 0.58, u * 0.3, n.suit[0], n.suit[1], n.suit[2]);
        drawIsoCube(bx - hw * 1.92, torsoY + armSwing + u * 0.3, hw * 0.42, u * 0.08, n.skin, '#c49a80', '#96755f');

        // Lucifer never stops drinking: the glass is always in his hand, raised for a sip now and then
        let sip = 0;
        if (n.drink) {
            const cycle = (Math.sin(now * 0.0013) + 1) / 2;
            sip = cycle > 0.62 ? (cycle - 0.62) / 0.38 : 0;
        }
        const rArmY = torsoY - armSwing - sip * u * 0.3;
        drawIsoCube(bx + hw * 1.92, rArmY, hw * 0.58, u * 0.3, n.suit[0], n.suit[1], n.suit[2]);
        drawIsoCube(bx + hw * 1.92, rArmY + u * 0.3, hw * 0.42, u * 0.08, n.skin, '#c49a80', '#96755f');

        if (n.drink) {
            const gx = bx + hw * 1.92, gy = rArmY + u * 0.36;
            // crystal tumbler
            ctx.fillStyle = 'rgba(214,236,244,0.55)';
            ctx.fillRect(gx - hw * 0.28, gy - u * 0.14, hw * 0.56, u * 0.16);
            ctx.strokeStyle = 'rgba(255,255,255,0.75)';
            ctx.lineWidth = 1;
            ctx.strokeRect(gx - hw * 0.28, gy - u * 0.14, hw * 0.56, u * 0.16);
            // amber whisky
            ctx.fillStyle = '#b9761f';
            ctx.fillRect(gx - hw * 0.23, gy - u * 0.07, hw * 0.46, u * 0.08);
            ctx.fillStyle = 'rgba(255,220,150,0.75)';
            ctx.fillRect(gx - hw * 0.23, gy - u * 0.07, hw * 0.46, Math.max(1, u * 0.018));
            // ice cube
            ctx.fillStyle = 'rgba(255,255,255,0.6)';
            ctx.fillRect(gx - hw * 0.1, gy - u * 0.05, hw * 0.16, u * 0.04);
        }

        // head + hair
        const headY = torsoY - u * 0.44;
        drawIsoCube(bx, headY, hw * 1.14, u * 0.28, n.skin, '#c49a80', '#96755f');
        drawIsoCube(bx, headY - hw * 0.5, hw * 1.18, u * 0.1, n.hair, n.hair, '#0b0907');
        // hair sides
        ctx.fillStyle = n.hair;
        ctx.fillRect(bx - hw * 1.1, headY - hw * 0.3, Math.max(2, hw * 0.26), hw * 0.8);
        ctx.fillRect(bx + hw * 0.84, headY - hw * 0.3, Math.max(2, hw * 0.26), hw * 0.8);

        // eyes (Damon's flicker red now and then)
        let eyeCol = n.eye;
        if (n.redEyes && (Math.floor(now / 2600) % 3 === 0)) eyeCol = '#c62828';
        ctx.fillStyle = eyeCol;
        ctx.fillRect(bx - hw * 0.56, headY + hw * 0.2, Math.max(2, hw * 0.24), Math.max(2, hw * 0.2));
        ctx.fillRect(bx + hw * 0.26, headY + hw * 0.2, Math.max(2, hw * 0.24), Math.max(2, hw * 0.2));

        if (n.glasses) {
            // chunky wire frames with a faint lens tint, unmistakably the Professor
            const gx0 = bx - hw * 0.82, gy0 = headY + hw * 0.08, gw = hw * 0.66, gh = hw * 0.5;
            ctx.fillStyle = 'rgba(198,228,240,0.24)';
            ctx.fillRect(gx0, gy0, gw, gh);
            ctx.fillRect(gx0 + hw * 0.96, gy0, gw, gh);
            ctx.strokeStyle = '#f2eee2';
            ctx.lineWidth = Math.max(1.6, u * 0.028);
            ctx.strokeRect(gx0, gy0, gw, gh);
            ctx.strokeRect(gx0 + hw * 0.96, gy0, gw, gh);
            ctx.beginPath();
            ctx.moveTo(gx0 + gw, gy0 + gh * 0.42);
            ctx.lineTo(gx0 + hw * 0.96, gy0 + gh * 0.42);
            // temple arms
            ctx.moveTo(gx0, gy0 + gh * 0.3);
            ctx.lineTo(gx0 - hw * 0.22, gy0 + gh * 0.2);
            ctx.moveTo(gx0 + hw * 0.96 + gw, gy0 + gh * 0.3);
            ctx.lineTo(gx0 + hw * 0.96 + gw + hw * 0.22, gy0 + gh * 0.2);
            ctx.stroke();
            // glare
            ctx.fillStyle = 'rgba(255,255,255,0.4)';
            ctx.fillRect(gx0 + gw * 0.14, gy0 + gh * 0.16, gw * 0.26, Math.max(1, gh * 0.16));
        }

        if (n.id === 'lucifer') {
            // open-collar white shirt, red pocket square, slicked side-part and devil-red eye flash
            ctx.fillStyle = '#f4f4f7';
            ctx.beginPath();
            ctx.moveTo(bx - hw * 0.34, torsoY + u * 0.02);
            ctx.lineTo(bx, torsoY + u * 0.2);
            ctx.lineTo(bx + hw * 0.34, torsoY + u * 0.02);
            ctx.closePath();
            ctx.fill();
            ctx.fillStyle = '#b03a2e';
            ctx.fillRect(bx + hw * 0.55, torsoY + u * 0.08, hw * 0.32, hw * 0.22);
            ctx.fillStyle = '#0f0c0a';
            ctx.fillRect(bx - hw * 0.07, torsoY + u * 0.24, hw * 0.14, u * 0.1); // button
            // slicked side-part highlight
            ctx.fillStyle = 'rgba(255,255,255,0.14)';
            ctx.fillRect(bx - hw * 0.9, headY - hw * 0.46, hw * 1.0, Math.max(1, hw * 0.1));
            // red eyes flare every few seconds
            if (Math.floor(now / 3200) % 4 === 0) {
                ctx.fillStyle = '#d3302a';
                ctx.fillRect(bx - hw * 0.56, headY + hw * 0.2, Math.max(2, hw * 0.24), Math.max(2, hw * 0.2));
                ctx.fillRect(bx + hw * 0.26, headY + hw * 0.2, Math.max(2, hw * 0.24), Math.max(2, hw * 0.2));
            }
        }

        if (n.id === 'damon') {
            // leather jacket: wide lapels with a sheen, ring on the hand
            ctx.fillStyle = '#1a1514';
            ctx.beginPath();
            ctx.moveTo(bx - hw * 1.2, torsoY + u * 0.02);
            ctx.lineTo(bx - hw * 0.28, torsoY + u * 0.02);
            ctx.lineTo(bx - hw * 0.5, torsoY + u * 0.3);
            ctx.lineTo(bx - hw * 1.2, torsoY + u * 0.24);
            ctx.closePath();
            ctx.fill();
            ctx.beginPath();
            ctx.moveTo(bx + hw * 1.2, torsoY + u * 0.02);
            ctx.lineTo(bx + hw * 0.28, torsoY + u * 0.02);
            ctx.lineTo(bx + hw * 0.5, torsoY + u * 0.3);
            ctx.lineTo(bx + hw * 1.2, torsoY + u * 0.24);
            ctx.closePath();
            ctx.fill();
            ctx.strokeStyle = 'rgba(255,255,255,0.16)';
            ctx.lineWidth = Math.max(1, u * 0.018);
            ctx.beginPath();
            ctx.moveTo(bx - hw * 1.15, torsoY + u * 0.045);
            ctx.lineTo(bx - hw * 0.3, torsoY + u * 0.045);
            ctx.moveTo(bx + hw * 1.15, torsoY + u * 0.045);
            ctx.lineTo(bx + hw * 0.3, torsoY + u * 0.045);
            ctx.stroke();
            // daylight ring (blue stone) on his right hand
            ctx.fillStyle = '#2f79b8';
            ctx.fillRect(bx + hw * 1.86, torsoY + u * 0.31, hw * 0.28, Math.max(2, hw * 0.14));
            // fangs when he speaks
            if (n.line) {
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(bx - hw * 0.2, headY + hw * 0.72, Math.max(1, hw * 0.08), Math.max(2, hw * 0.2));
                ctx.fillRect(bx + hw * 0.12, headY + hw * 0.72, Math.max(1, hw * 0.08), Math.max(2, hw * 0.2));
            }
        }

        if (n.id === 'house') {
            // blazer lapels over a blue tee, stubble, pill bottle, cane
            ctx.strokeStyle = 'rgba(20,22,26,0.55)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(bx - hw * 0.55, torsoY + u * 0.02);
            ctx.lineTo(bx - hw * 0.22, torsoY + u * 0.3);
            ctx.moveTo(bx + hw * 0.55, torsoY + u * 0.02);
            ctx.lineTo(bx + hw * 0.22, torsoY + u * 0.3);
            ctx.stroke();
            ctx.fillStyle = 'rgba(96,80,66,0.5)';
            ctx.fillRect(bx - hw * 0.42, headY + hw * 0.7, hw * 0.9, Math.max(2, hw * 0.22));
            // pill bottle in his off hand
            ctx.fillStyle = '#e0a13c';
            ctx.fillRect(bx - hw * 2.02, torsoY + u * 0.24, hw * 0.34, u * 0.14);
            ctx.fillStyle = '#f4efe2';
            ctx.fillRect(bx - hw * 2.02, torsoY + u * 0.24, hw * 0.34, Math.max(1, u * 0.035));
            // cane
            ctx.strokeStyle = '#8a6a3a';
            ctx.lineWidth = Math.max(1.5, u * 0.035);
            ctx.beginPath();
            ctx.moveTo(bx + hw * 2.0, torsoY + u * 0.12);
            ctx.lineTo(bx + hw * 2.35, baseY + u * 0.12);
            ctx.stroke();
            ctx.fillStyle = '#3a2a1a';
            ctx.fillRect(bx + hw * 1.72, torsoY + u * 0.05, hw * 0.62, Math.max(2, hw * 0.18));
            // messy hair tuft
            ctx.fillStyle = n.hair;
            ctx.fillRect(bx - hw * 0.3, headY - hw * 0.62, hw * 0.5, Math.max(2, hw * 0.16));
        }

        if (n.id === 'professor') {
            // red jumpsuit: zipper, black harness strap, and the Dalí mask in his hand
            ctx.strokeStyle = '#5c1813';
            ctx.lineWidth = Math.max(1, u * 0.02);
            ctx.beginPath();
            ctx.moveTo(bx, torsoY + u * 0.02);
            ctx.lineTo(bx, torsoY + u * 0.36);
            ctx.stroke();
            ctx.strokeStyle = '#191512';
            ctx.lineWidth = Math.max(2, hw * 0.16);
            ctx.beginPath();
            ctx.moveTo(bx - hw * 0.95, torsoY + u * 0.04);
            ctx.lineTo(bx + hw * 0.95, torsoY + u * 0.26);
            ctx.stroke();
            // Dalí mask held at his side: pale face, wide eyes, signature moustache
            const mx = bx - hw * 2.05, my = torsoY + u * 0.34;
            ctx.fillStyle = '#ddd6c6';
            ctx.fillRect(mx, my, hw * 0.9, u * 0.26);
            ctx.fillStyle = '#1a1512';
            ctx.fillRect(mx + hw * 0.14, my + u * 0.06, Math.max(1, hw * 0.16), Math.max(2, u * 0.05));
            ctx.fillRect(mx + hw * 0.56, my + u * 0.06, Math.max(1, hw * 0.16), Math.max(2, u * 0.05));
            ctx.fillRect(mx + hw * 0.42, my + u * 0.12, Math.max(1, hw * 0.08), u * 0.12);
            ctx.strokeStyle = '#1a1512';
            ctx.lineWidth = Math.max(1, u * 0.02);
            ctx.beginPath();
            ctx.moveTo(mx + hw * 0.4, my + u * 0.18);
            ctx.quadraticCurveTo(mx - hw * 0.05, my + u * 0.2, mx - hw * 0.1, my + u * 0.12);
            ctx.moveTo(mx + hw * 0.46, my + u * 0.18);
            ctx.quadraticCurveTo(mx + hw * 0.95, my + u * 0.2, mx + hw * 1.0, my + u * 0.12);
            ctx.stroke();
        }


        if (n.id === 'doom') {
            // green hood framing the steel mask
            ctx.fillStyle = '#1f6b34';
            ctx.beginPath();
            ctx.moveTo(bx - hw * 1.35, headY + hw * 0.6);
            ctx.lineTo(bx - hw * 1.15, headY - hw * 0.6);
            ctx.lineTo(bx, headY - hw * 0.98);
            ctx.lineTo(bx + hw * 1.15, headY - hw * 0.6);
            ctx.lineTo(bx + hw * 1.35, headY + hw * 0.6);
            ctx.closePath();
            ctx.fill();
            // steel faceplate with a lit top edge
            ctx.fillStyle = '#9aa4ad';
            ctx.fillRect(bx - hw * 0.8, headY - hw * 0.36, hw * 1.6, hw * 1.15);
            ctx.fillStyle = 'rgba(255,255,255,0.22)';
            ctx.fillRect(bx - hw * 0.8, headY - hw * 0.36, hw * 1.6, hw * 0.16);
            ctx.strokeStyle = '#3a4249';
            ctx.lineWidth = Math.max(1, u * 0.02);
            ctx.strokeRect(bx - hw * 0.8, headY - hw * 0.36, hw * 1.6, hw * 1.15);
            // eye slits with a red glint behind them
            ctx.fillStyle = '#14181c';
            ctx.fillRect(bx - hw * 0.58, headY + hw * 0.06, hw * 0.44, Math.max(2, hw * 0.17));
            ctx.fillRect(bx + hw * 0.14, headY + hw * 0.06, hw * 0.44, Math.max(2, hw * 0.17));
            if (Math.floor(now / 2600) % 3 !== 0) {
                ctx.fillStyle = '#d33a2c';
                ctx.fillRect(bx - hw * 0.5, headY + hw * 0.1, Math.max(1, hw * 0.2), Math.max(1, hw * 0.07));
                ctx.fillRect(bx + hw * 0.2, headY + hw * 0.1, Math.max(1, hw * 0.2), Math.max(1, hw * 0.07));
            }
            // rivets and the breathing grille
            ctx.fillStyle = '#5a646d';
            [[-0.66, -0.2], [0.66, -0.2], [-0.66, 0.5], [0.66, 0.5]].forEach(([rx, ry]) =>
                ctx.fillRect(bx + hw * rx - 1, headY + hw * ry, Math.max(1.5, hw * 0.1), Math.max(1.5, hw * 0.1)));
            ctx.fillStyle = '#2a3036';
            for (let g = 0; g < 4; g++) ctx.fillRect(bx - hw * 0.34, headY + hw * 0.42 + g * hw * 0.14, hw * 0.68, Math.max(1, hw * 0.07));
            // hood peak
            ctx.fillStyle = '#1f6b34';
            ctx.beginPath();
            ctx.moveTo(bx - hw * 1.2, headY - hw * 0.5);
            ctx.lineTo(bx, headY - hw * 1.18);
            ctx.lineTo(bx + hw * 1.2, headY - hw * 0.5);
            ctx.closePath();
            ctx.fill();
            // Doomsday-style flowing cape: a wide cloak billowing out behind both shoulders
            const capeSway = Math.sin(now * 0.0026 + bx * 0.01) * hw * 0.34;
            const capeSway2 = Math.sin(now * 0.0026 + 1.6 + bx * 0.01) * hw * 0.26;
            const capeTop = torsoY - hw * 0.35;
            const capeBot = baseY + u * 0.36;
            const drawCapeLobe = (sgn, fill) => {
                ctx.fillStyle = fill;
                ctx.beginPath();
                ctx.moveTo(bx + sgn * hw * 1.15, capeTop);
                ctx.quadraticCurveTo(bx + sgn * (hw * 2.55 + capeSway * 0.9), capeTop + (capeBot - capeTop) * 0.38,
                    bx + sgn * (hw * 3.05 + capeSway), capeBot + capeSway2 * 0.35);
                ctx.quadraticCurveTo(bx + sgn * hw * 2.5, capeBot + hw * 0.2, bx + sgn * hw * 2.12, capeBot - hw * 0.06);
                ctx.quadraticCurveTo(bx + sgn * hw * 1.75, capeBot + hw * 0.18, bx + sgn * hw * 1.4, capeBot - hw * 0.12);
                ctx.quadraticCurveTo(bx + sgn * hw * 1.1, capeBot + hw * 0.1, bx + sgn * hw * 0.85, torsoY + u * 0.2);
                ctx.closePath();
                ctx.fill();
                // hem highlight so the cloth edge reads
                ctx.strokeStyle = 'rgba(120, 230, 150, 0.4)';
                ctx.lineWidth = Math.max(1, u * 0.028);
                ctx.beginPath();
                ctx.moveTo(bx + sgn * (hw * 3.05 + capeSway), capeBot + capeSway2 * 0.35);
                ctx.quadraticCurveTo(bx + sgn * hw * 2.5, capeBot + hw * 0.2, bx + sgn * hw * 2.12, capeBot - hw * 0.06);
                ctx.stroke();
            };
            drawCapeLobe(-1, '#17542a');
            drawCapeLobe(1, '#1f6b34');

            // cloak panels down the back
            ctx.fillStyle = '#17542a';
            ctx.beginPath();
            ctx.moveTo(bx - hw * 1.5, torsoY - hw * 0.2);
            ctx.lineTo(bx - hw * 2.0, baseY + u * 0.3);
            ctx.lineTo(bx - hw * 0.6, baseY + u * 0.28);
            ctx.closePath();
            ctx.fill();
            ctx.beginPath();
            ctx.moveTo(bx + hw * 1.5, torsoY - hw * 0.2);
            ctx.lineTo(bx + hw * 2.0, baseY + u * 0.3);
            ctx.lineTo(bx + hw * 0.6, baseY + u * 0.28);
            ctx.closePath();
            ctx.fill();
            // armour band, leather belt with a gold buckle, steel gauntlets, cloak clasps
            ctx.fillStyle = '#8d979f';
            ctx.fillRect(bx - hw * 0.9, torsoY + u * 0.03, hw * 1.8, u * 0.12);
            ctx.fillStyle = '#6b4a24';
            ctx.fillRect(bx - hw * 1.3, torsoY + u * 0.26, hw * 2.6, u * 0.08);
            ctx.fillStyle = '#c9b26a';
            ctx.fillRect(bx - hw * 0.22, torsoY + u * 0.24, hw * 0.44, u * 0.12);
            ctx.fillStyle = '#aab4bc';
            ctx.fillRect(bx - hw * 2.25, torsoY + u * 0.28, hw * 0.7, u * 0.12);
            ctx.fillRect(bx + hw * 1.55, torsoY + u * 0.28, hw * 0.7, u * 0.12);
            ctx.fillStyle = '#c9b26a';
            ctx.fillRect(bx - hw * 1.25, torsoY - hw * 0.05, hw * 0.3, hw * 0.3);
            ctx.fillRect(bx + hw * 0.95, torsoY - hw * 0.05, hw * 0.3, hw * 0.3);

            // ---- sorcery: every few seconds Doom raises a gauntlet and weaves a green spell ----
            const mPhase = ((now * 0.001 + bx * 0.043) % 8 + 8) % 8;
            if (mPhase < 2.4) {
                const rise = mPhase < 0.45 ? mPhase / 0.45 : mPhase > 1.95 ? Math.max(0, (2.4 - mPhase) / 0.45) : 1;
                const orbX = bx + hw * 2.15;
                const orbY = torsoY - hw * 0.45 - rise * hw * 0.85 + Math.sin(now * 0.006) * hw * 0.12;
                // armoured arm lifted toward the spell
                const shX = bx + hw * 1.15, shY = torsoY + hw * 0.1;
                const aLen = Math.hypot(orbX - shX, orbY - shY), aAng = Math.atan2(orbY - shY, orbX - shX);
                ctx.save();
                ctx.translate(shX, shY);
                ctx.rotate(aAng + (1 - rise) * 0.9);
                ctx.fillStyle = '#7d8790';
                ctx.fillRect(0, -hw * 0.2, aLen, hw * 0.4);
                ctx.fillStyle = '#aab4bc';
                ctx.fillRect(0, -hw * 0.2, aLen, hw * 0.14);
                ctx.fillStyle = '#5b656e';
                ctx.fillRect(aLen * 0.72, -hw * 0.26, aLen * 0.28, hw * 0.52);
                ctx.restore();
                // magic glow behind the orb
                ctx.save();
                ctx.globalCompositeOperation = 'lighter';
                ctx.globalAlpha = 0.8 * rise;
                ctx.drawImage(glowSprite('80,255,150'), orbX - hw * 2.2, orbY - hw * 2.2, hw * 4.4, hw * 4.4);
                ctx.restore();
                const orbR = hw * (0.34 + 0.06 * Math.sin(now * 0.012));
                ctx.fillStyle = 'rgba(150, 255, 190,' + (0.9 * rise).toFixed(3) + ')';
                ctx.beginPath(); ctx.arc(orbX, orbY, orbR, 0, Math.PI * 2); ctx.fill();
                ctx.fillStyle = 'rgba(240, 255, 245,' + (0.95 * rise).toFixed(3) + ')';
                ctx.beginPath(); ctx.arc(orbX, orbY, orbR * 0.45, 0, Math.PI * 2); ctx.fill();
                // spinning rune arcs around the orb
                ctx.strokeStyle = 'rgba(120, 255, 170,' + (0.85 * rise).toFixed(3) + ')';
                ctx.lineWidth = Math.max(1.2, hw * 0.07);
                for (let k = 0; k < 3; k++) {
                    const a0 = now * 0.005 + k * 2.094;
                    ctx.beginPath(); ctx.arc(orbX, orbY, orbR * 1.9, a0, a0 + 1.1); ctx.stroke();
                }
                // rising sparks
                ctx.fillStyle = 'rgba(180, 255, 200,' + (0.85 * rise).toFixed(3) + ')';
                for (let k = 0; k < 6; k++) {
                    const sp = ((now * 0.0011 + k * 0.17) % 1);
                    const sxp = orbX + Math.sin(k * 2.1 + now * 0.003) * hw * 0.9;
                    const syp = orbY + hw * 0.4 - sp * hw * 2.2;
                    ctx.fillRect(sxp - hw * 0.055, syp - hw * 0.055, hw * 0.11, hw * 0.11);
                }
            }
        }

        if (n.id === 'jerry') {
            // white tee under the navy blazer, jeans, white sneakers, puffy 90s hair
            ctx.fillStyle = '#f4f4f4';
            ctx.beginPath();
            ctx.moveTo(bx - hw * 0.5, torsoY + u * 0.02);
            ctx.lineTo(bx, torsoY + u * 0.2);
            ctx.lineTo(bx + hw * 0.5, torsoY + u * 0.02);
            ctx.closePath();
            ctx.fill();
            ctx.fillStyle = '#243358';
            ctx.fillRect(bx - hw * 1.3, torsoY - hw * 0.2, hw * 0.55, u * 0.4);
            ctx.fillRect(bx + hw * 0.75, torsoY - hw * 0.2, hw * 0.55, u * 0.4);
            ctx.fillStyle = '#f4f4f4';
            ctx.fillRect(bx - hw * 1.6, baseY + u * 0.28, hw * 1.15, u * 0.09);
            ctx.fillRect(bx + hw * 0.45, baseY + u * 0.28, hw * 1.15, u * 0.09);
            ctx.fillStyle = '#d0d4da';
            ctx.fillRect(bx - hw * 1.6, baseY + u * 0.34, hw * 1.15, Math.max(1, u * 0.035));
            ctx.fillRect(bx + hw * 0.45, baseY + u * 0.34, hw * 1.15, Math.max(1, u * 0.035));
            // puffy hair
            ctx.fillStyle = n.hair;
            ctx.beginPath();
            ctx.ellipse(bx, headY - hw * 0.5, hw * 1.24, hw * 0.5, 0, Math.PI, Math.PI * 2);
            ctx.fill();
            ctx.fillRect(bx - hw * 1.24, headY - hw * 0.56, hw * 2.48, hw * 0.3);
            // smirk
            ctx.strokeStyle = 'rgba(90,50,35,0.85)';
            ctx.lineWidth = Math.max(1, u * 0.022);
            ctx.beginPath();
            ctx.moveTo(bx - hw * 0.3, headY + hw * 0.62);
            ctx.quadraticCurveTo(bx, headY + hw * 0.78, bx + hw * 0.32, headY + hw * 0.58);
            ctx.stroke();
        }

        if (n.id === 'joey') {
            // leather jacket lapels, jeans, big grin, and a sandwich he is definitely not sharing
            ctx.fillStyle = '#16161a';
            ctx.beginPath();
            ctx.moveTo(bx - hw * 1.2, torsoY + u * 0.02);
            ctx.lineTo(bx - hw * 0.28, torsoY + u * 0.02);
            ctx.lineTo(bx - hw * 0.5, torsoY + u * 0.3);
            ctx.lineTo(bx - hw * 1.2, torsoY + u * 0.24);
            ctx.closePath();
            ctx.fill();
            ctx.beginPath();
            ctx.moveTo(bx + hw * 1.2, torsoY + u * 0.02);
            ctx.lineTo(bx + hw * 0.28, torsoY + u * 0.02);
            ctx.lineTo(bx + hw * 0.5, torsoY + u * 0.3);
            ctx.lineTo(bx + hw * 1.2, torsoY + u * 0.24);
            ctx.closePath();
            ctx.fill();
            ctx.strokeStyle = 'rgba(255,255,255,0.15)';
            ctx.lineWidth = Math.max(1, u * 0.018);
            ctx.beginPath();
            ctx.moveTo(bx - hw * 1.15, torsoY + u * 0.045);
            ctx.lineTo(bx - hw * 0.3, torsoY + u * 0.045);
            ctx.moveTo(bx + hw * 1.15, torsoY + u * 0.045);
            ctx.lineTo(bx + hw * 0.3, torsoY + u * 0.045);
            ctx.stroke();
            // grin
            ctx.fillStyle = '#f6f2ea';
            ctx.beginPath();
            ctx.moveTo(bx - hw * 0.36, headY + hw * 0.58);
            ctx.quadraticCurveTo(bx, headY + hw * 0.86, bx + hw * 0.36, headY + hw * 0.58);
            ctx.closePath();
            ctx.fill();
            // sandwich in his off hand
            const sx = bx - hw * 2.5, sy = torsoY + u * 0.22;
            ctx.fillStyle = '#e2b06a';
            ctx.fillRect(sx, sy, hw * 1.0, u * 0.075);
            ctx.fillStyle = '#5aa84a';
            ctx.fillRect(sx, sy + u * 0.075, hw * 1.0, Math.max(2, u * 0.045));
            ctx.fillStyle = '#b8433a';
            ctx.fillRect(sx, sy + u * 0.12, hw * 1.0, Math.max(2, u * 0.05));
            ctx.fillStyle = '#f2d488';
            ctx.fillRect(sx, sy + u * 0.17, hw * 1.0, u * 0.075);
            ctx.strokeStyle = 'rgba(60,30,15,0.5)';
            ctx.lineWidth = 1;
            ctx.strokeRect(sx, sy, hw * 1.0, u * 0.245);
        }

        if (n.id === 'ryuk') {
            // spiky black hair
            ctx.fillStyle = n.hair;
            for (let k = -2; k <= 2; k++) {
                ctx.beginPath();
                ctx.moveTo(bx + k * hw * 0.42 - hw * 0.24, headY - hw * 0.42);
                ctx.lineTo(bx + k * hw * 0.46, headY - hw * (1.12 + ((k + 4) % 2 ? 0.22 : 0)));
                ctx.lineTo(bx + k * hw * 0.42 + hw * 0.24, headY - hw * 0.42);
                ctx.closePath();
                ctx.fill();
            }
            // huge yellow eyes with red rings and slit pupils
            ctx.fillStyle = '#f0cf3a';
            ctx.fillRect(bx - hw * 0.78, headY + hw * 0.0, hw * 0.6, Math.max(3, hw * 0.34));
            ctx.fillRect(bx + hw * 0.18, headY + hw * 0.0, hw * 0.6, Math.max(3, hw * 0.34));
            ctx.fillStyle = '#b02a2a';
            ctx.fillRect(bx - hw * 0.56, headY + hw * 0.06, Math.max(2, hw * 0.2), Math.max(3, hw * 0.24));
            ctx.fillRect(bx + hw * 0.36, headY + hw * 0.06, Math.max(2, hw * 0.2), Math.max(3, hw * 0.24));
            ctx.fillStyle = '#141418';
            ctx.fillRect(bx - hw * 0.48, headY + hw * 0.08, Math.max(1, hw * 0.08), Math.max(3, hw * 0.2));
            ctx.fillRect(bx + hw * 0.42, headY + hw * 0.08, Math.max(1, hw * 0.08), Math.max(3, hw * 0.2));
            // wide jagged grin
            ctx.fillStyle = '#f2efe2';
            ctx.beginPath();
            ctx.moveTo(bx - hw * 0.92, headY + hw * 0.58);
            ctx.quadraticCurveTo(bx, headY + hw * 1.02, bx + hw * 0.92, headY + hw * 0.58);
            ctx.quadraticCurveTo(bx, headY + hw * 0.76, bx - hw * 0.92, headY + hw * 0.58);
            ctx.fill();
            ctx.fillStyle = '#141418';
            for (let k = -3; k <= 3; k++) {
                ctx.beginPath();
                ctx.moveTo(bx + k * hw * 0.22 - hw * 0.06, headY + hw * 0.68);
                ctx.lineTo(bx + k * hw * 0.22, headY + hw * 0.88);
                ctx.lineTo(bx + k * hw * 0.22 + hw * 0.06, headY + hw * 0.68);
                ctx.closePath();
                ctx.fill();
            }
            // black leather vest, chest straps, feathered cuffs
            ctx.fillStyle = '#1b1c22';
            ctx.fillRect(bx - hw * 1.3, torsoY - hw * 0.12, hw * 0.6, u * 0.44);
            ctx.fillRect(bx + hw * 0.7, torsoY - hw * 0.12, hw * 0.6, u * 0.44);
            ctx.fillStyle = '#8b99ad';
            ctx.fillRect(bx - hw * 0.5, torsoY + u * 0.02, hw * 1.0, u * 0.3);
            ctx.strokeStyle = '#0e0f13';
            ctx.lineWidth = Math.max(2, hw * 0.16);
            ctx.beginPath();
            ctx.moveTo(bx - hw * 1.0, torsoY + u * 0.12);
            ctx.lineTo(bx + hw * 1.0, torsoY + u * 0.22);
            ctx.stroke();
            ctx.fillStyle = '#22232b';
            for (let k = 0; k < 4; k++) ctx.fillRect(bx - hw * 1.25 + k * hw * 0.2, baseY + u * 0.22, hw * 0.14, u * 0.14);
            for (let k = 0; k < 4; k++) ctx.fillRect(bx + hw * 0.3 + k * hw * 0.2, baseY + u * 0.22, hw * 0.14, u * 0.14);
            // the apple, always half eaten
            const ax = bx + hw * 2.15, ay = torsoY + u * 0.22;
            ctx.fillStyle = '#d33a2c';
            ctx.beginPath();
            ctx.arc(ax, ay + u * 0.05, Math.max(3, hw * 0.44), 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = '#f4e9c8';
            ctx.beginPath();
            ctx.arc(ax + hw * 0.16, ay + u * 0.02, Math.max(2, hw * 0.22), 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = '#5a3a1c';
            ctx.lineWidth = Math.max(1, u * 0.025);
            ctx.beginPath();
            ctx.moveTo(ax, ay - hw * 0.3);
            ctx.lineTo(ax + hw * 0.18, ay - hw * 0.6);
            ctx.stroke();
        }

        if (n.stubble && n.id !== 'house') {
            ctx.fillStyle = 'rgba(60,45,35,0.32)';
            ctx.fillRect(bx - hw * 0.36, headY + hw * 0.7, hw * 0.82, Math.max(2, hw * 0.18));
        }

        if (n.crowState) {
            const c = n.crowState;
            const cp = toScreen(c.x, c.y, tileW, tileH, originX, originY);
            const perched = c.mode === 'shoulder';
            if (perched) {
                // sits on his shoulder, clear of the dark jacket
                drawCrow(bx + hw * 1.62, headY + u * 0.16, u, c.flap + 0.35, true);
            } else {
                drawCrow(cp.x, cp.y + tileH * 0.2, u, c.flap, false);
            }
        }

        if (faceMirror) ctx.restore();
        if (tallK !== 1) ctx.restore();
        if (faceLean !== 0) ctx.restore();
        const topY = tallK !== 1
            ? (by + tileH * 0.5) - ((by + tileH * 0.5) - (headY - u * 0.72)) * tallK
            : headY - u * 0.72;

        // name plate
        const tagW = Math.max(44, Math.min(110, n.name.length * 5.2 + 12));
        ctx.fillStyle = 'rgba(16,12,10,0.88)';
        ctx.fillRect(bx - tagW / 2, topY - 14, tagW, 13);
        ctx.strokeStyle = 'rgba(0,0,0,0.8)';
        ctx.strokeRect(bx - tagW / 2, topY - 14, tagW, 13);
        ctx.fillStyle = n.accent === '#b03a2e' && n.pocket ? '#ff8f80' : '#f2e2c2';
        ctx.font = '7px "Press Start 2P"';
        ctx.textAlign = 'center';
        ctx.fillText(n.name.toUpperCase().substring(0, 12), bx, topY - 5);
        ctx.textAlign = 'left';

        // iconic line bubble
        if (n.line) {
            ctx.save();
            ctx.globalAlpha = Math.min(1, n.lineT / 0.6);
            ctx.font = 'bold 11px "Space Grotesk", sans-serif';
            const tw = Math.min(250, ctx.measureText(n.line).width + 18);
            const lines = [];
            const maxChars = 38;
            let rest = n.line;
            while (rest.length > maxChars) {
                // break on the nearest space before the limit
                let cut = rest.lastIndexOf(' ', maxChars);
                if (cut < 10) cut = maxChars;
                lines.push(rest.slice(0, cut));
                rest = rest.slice(cut).trim();
            }
            lines.push(rest);
            const bh = 14 + lines.length * 13;
            const byy = topY - 22 - bh;
            ctx.fillStyle = 'rgba(18,14,10,0.94)';
            ctx.fillRect(bx - tw / 2, byy, tw, bh);
            ctx.strokeStyle = n.accent;
            ctx.lineWidth = 1.5;
            ctx.strokeRect(bx - tw / 2, byy, tw, bh);
            ctx.beginPath();
            ctx.moveTo(bx - 5, byy + bh);
            ctx.lineTo(bx + 5, byy + bh);
            ctx.lineTo(bx, byy + bh + 6);
            ctx.closePath();
            ctx.fillStyle = 'rgba(18,14,10,0.94)';
            ctx.fill();
            ctx.fillStyle = '#fff3d6';
            ctx.textAlign = 'center';
            lines.forEach((ln, i) => ctx.fillText(ln, bx, byy + 14 + i * 13));
            ctx.textAlign = 'left';
            ctx.restore();
        }
    }

    // ---- beds: helpers for the logged-in user ----
    function bedSpot() {
        const b = bedForUser(state.me || { bed: 0 });
        return { x: b.x + 0.55, y: b.y + 0.5 };
    }
    function updateSleepBtn() {
        const b = document.getElementById('sleep-btn');
        if (!b) return;
        const inBed = state.asleep || state.pendingSleep;
        b.textContent = inBed ? '☀️ Wake up' : '🛏 Sleep';
        b.classList.toggle('active', inBed);
    }

    function goToBed() {
        if (state.asleep || state.pendingSleep) return;
        if (!state.me) return;
        stopActivity();
        releaseKeys();
        const bed = bedSpot();
        const spot = nearestFreeTile(bed.x + 0.6, bed.y + 1.6) || { x: Math.round(bed.x), y: Math.round(bed.y) + 2 };
        const from = { x: Math.round(state.user.x), y: Math.round(state.user.y) };
        const p = findPath(from.x, from.y, spot.x, spot.y);
        state.path = p.length ? p : [{ x: spot.x, y: spot.y }];
        state.pendingSleep = true;
        state.user.isMoving = true;
        updateSleepBtn();
    }
    function wakeUp() {
        state.lastInput = Date.now();
        if (!state.asleep && !state.pendingSleep) return;
        const wasAsleep = state.asleep;
        state.asleep = false;
        state.pendingSleep = false;
        if (state.activity && state.activity.spec && state.activity.spec.kind === 'sleep') state.activity = null;
        if (wasAsleep) {
            const bed = bedSpot();
            const spot = nearestFreeTile(bed.x + 0.6, bed.y + 1.6) || { x: Math.round(bed.x), y: Math.round(bed.y) + 2 };
            // get out of bed where it stands, then take a step onto free floor
            state.user.x = bed.x; state.user.y = bed.y;
            state.user.renderX = bed.x; state.user.renderY = bed.y;
            state.path.length = 0;
            if (Math.round(spot.x) !== Math.round(bed.x) || Math.round(spot.y) !== Math.round(bed.y)) {
                state.path.push({ x: spot.x, y: spot.y });
            }
            updateZone();
            updateInteractButton();
        }
        updateSleepBtn();
        updateInteractButton();
    }

    // =====================================================================
    // 18. GAME LOOP
    // =====================================================================
    function initGame() {
        initNPCs();
        // one tile axis per step: tiles are followed like a '+', never cut diagonally
        const dirMap = {
            KeyW: [-1, 0], ArrowUp: [-1, 0],
            KeyS: [1, 0], ArrowDown: [1, 0],
            KeyA: [0, 1], ArrowLeft: [0, 1],
            KeyD: [0, -1], ArrowRight: [0, -1]
        };

        function rebuildHits(tileW, tileH, originX, originY) {
            hitTargets.length = 0;
            addHit('x', 3.97, 5.1, 13.5, 0, 3.3 * tileW, 'study-modal', tileW, tileH, originX, originY);
            addHit('x', 3.03, 40.0, 48.2, 0, 6.4 * tileW, 'todo-modal', tileW, tileH, originX, originY);
            addHit('y', 19.97, 36.5, 47.6, 0, 6.0 * tileW, 'calendar-modal', tileW, tileH, originX, originY);
            addHit(TVGEO.plane, TVGEO.at, TVGEO.u0, TVGEO.u1, 0, (TVGEO.zBase + TVGEO.height + 0.3) * tileW, 'tv-modal', tileW, tileH, originX, originY);
            // emergency mystery box (small, levitating — screen-space quad)
            const pc = toScreen(PLAZA_CX + 0.5, PLAZA_CY + 0.5, tileW, tileH, originX, originY);
            hitTargets.push({
                corners: [
                    { x: pc.x - 0.42 * tileW, y: pc.y - 1.45 * tileW },
                    { x: pc.x + 0.42 * tileW, y: pc.y - 1.45 * tileW },
                    { x: pc.x + 0.42 * tileW, y: pc.y + 0.25 * tileH },
                    { x: pc.x - 0.42 * tileW, y: pc.y + 0.25 * tileH }
                ],
                modal: 'emergency-modal'
            });
        }

        function loopBody(now) {
            const dt = Math.min(0.05, (now - lastFrameTime) / 1000 || 0.016);
            lastFrameTime = now;

            // zoom settles: once the wheel/keys stop, re-render the world crisply at the new scale
            if (state.zoom !== renderedZoom && Date.now() - lastZoomChange > ZOOM_SETTLE_MS) {
                renderedZoom = state.zoom;
                worldDirty = true;
            }
            const zoomK = state.zoom / renderedZoom;
            // pan settles: once the drag stops, re-bake the static world at the new offset
            if ((state.panX !== bakedPanX || state.panY !== bakedPanY) && panLastMove && Date.now() - panLastMove > 120) {
                bakedPanX = state.panX; bakedPanY = state.panY;
                worldDirty = true;
            }

            const tileW = getTileSize();
            const tileH = tileW / 2;
            const baseOriginX = Math.round(canvas.width / 2);
            const baseOriginY = Math.round(canvas.height / 2 - (MAP_W + MAP_H) * tileH / 4);
            const originX = baseOriginX + Math.round(state.panX);
            const originY = baseOriginY + Math.round(state.panY);

            if (!state.gameSpeedPaused) globalTick++;

            // ---- animation clocks ----
            state.tv.t += dt;
            if (state.tv.fade > 0) state.tv.fade = Math.max(0, state.tv.fade - dt * 1.5);
            if (state.tv.osd > 0) state.tv.osd = Math.max(0, state.tv.osd - dt);

            // ---- idle for a while: head to your own bed and sleep ----
            if (state.me && !state.asleep && !state.pendingSleep && Date.now() - state.lastInput > 45000) {
                goToBed();
            }

            // ---- movement ----
            let heldDir = null;
            if (!state.asleep && !state.pendingSleep) {
                for (const code in dirMap) {
                    if (keysDown[code]) { heldDir = dirMap[code]; break; }
                }
            }

            const dist = Math.hypot(state.user.x - state.user.renderX, state.user.y - state.user.renderY);

            state.pathTimer -= dt;
            if (state.asleep) {
                // asleep: the bed owns the avatar until it wakes
            } else if (state.activity) {
                // a routine is running: WASD is handled on keydown (it leaves the routine)
            } else if (heldDir) {
                state.path.length = 0;
                // one tile per cooldown keeps the pace even and the easing smooth
                if (dist < 0.45 && state.pathTimer <= 0) {
                    if (tryStep(heldDir[0], heldDir[1])) state.pathTimer = 0.15;
                }
            } else if (state.path.length) {
                if (dist < 0.34 && state.pathTimer <= 0) {
                    const next = state.path[0];
                    if (isBlocked(next.x, next.y)) {
                        state.path.length = 0;
                    } else {
                        state.path.shift();
                        state.user.x = next.x;
                        state.user.y = next.y;
                        updateZone();
                        state.pathTimer = 0.15;
                    }
                }
            }
            state.user.isMoving = !state.asleep && !state.activity && (!!heldDir || state.path.length > 0);

            // arrived at the bed: lie down
            if (state.pendingSleep && !state.path.length) {
                const bed = bedSpot();
                state.pendingSleep = false;
                state.asleep = true;
                state.user.x = bed.x;
                state.user.y = bed.y;
                state.activity = { roomId: 'quarters', spec: { kind: 'sleep', label: 'Sleeping in bed' }, t: 0, seat: { x: bed.x, y: bed.y } };
                updateZone();
                updateInteractButton();
                updateSleepBtn();
            }

            // Frame-rate independent easing; during a routine the avatar slides onto its seat
            const ease = 1 - Math.exp(-16 * dt);
            const tx = state.activity ? state.activity.seat.x : state.user.x;
            const ty = state.activity ? state.activity.seat.y : state.user.y;
            state.user.renderX += (tx - state.user.renderX) * ease;
            state.user.renderY += (ty - state.user.renderY) * ease;
            if (Math.abs(tx - state.user.renderX) < 0.002) state.user.renderX = tx;
            if (Math.abs(ty - state.user.renderY) < 0.002) state.user.renderY = ty;

            // ---- room routine: walk to the spot, settle onto the seat, animate ----
            if (state.pendingAct && !state.path.length && !state.activity) {
                const pa = state.pendingAct;
                state.user.x = pa.spot.x;
                state.user.y = pa.spot.y;
                updateZone();
                state.activity = { roomId: pa.roomId, spec: pa.spec, t: 0,
                    seat: pa.spec.seats[pa.seatIdx] || pa.spec.seats[0], seatIdx: pa.seatIdx };
                state.pendingAct = null;
                state.user.isMoving = false;
                if (presenceBeatFn) presenceBeatFn();
                updateInteractButton();
            }
            if (state.activity) state.activity.t += dt;

            // ---- NPCs wander and talk ----
            updateNPCs(dt);

            // ---- proximity prompt ----
            const near = currentInteractable();
            const nearId = near ? near.id : null;
            if (nearId !== state.nearby) {
                state.nearby = nearId;
                if (near) {
                    promptLabel.textContent = near.label;
                    interactionPrompt.classList.remove('hidden');
                } else {
                    interactionPrompt.classList.add('hidden');
                }
            }
            updateInteractButton();

            // ---- static cache ----
            if (worldDirty) {
                ctx = worldCtx;
                const t0 = performance.now();
                renderStaticWorld(tileW, tileH, baseOriginX + Math.round(bakedPanX), baseOriginY + Math.round(bakedPanY));
                window.__renderMs = performance.now() - t0;
                ctx = mainCtx;
                worldDirty = false;
                window.__staticRenders = (window.__staticRenders || 0) + 1;
            }

            // while zooming, scale the whole frame about the centre on the GPU
            const zooming = Math.abs(zoomK - 1) > 0.0005;
            if (zooming) {
                mainCtx.setTransform(zoomK, 0, 0, zoomK, canvas.width / 2 * (1 - zoomK), canvas.height / 2 * (1 - zoomK));
            }
            ctx = mainCtx;
            const shiftX = Math.round(state.panX - bakedPanX), shiftY = Math.round(state.panY - bakedPanY);
            if (shiftX === 0 && shiftY === 0) ctx.clearRect(-canvas.width, -canvas.height, canvas.width * 3, canvas.height * 3);
            ctx.drawImage(worldCanvas, shiftX, shiftY);

            // ---- room timers (own user, authoritative sync comes from the server) ----
            if (!state.gameSpeedPaused && !state.asleep && state.activeRoom && state.me) {
                const rid = state.activeRoom.id;
                state.roomTime[rid] = (state.roomTime[rid] || 0) + dt;
            }
            const tvOn = !!(state.activity && state.activity.spec && state.activity.spec.kind === 'tv');
            state.tvLight += ((tvOn ? 1 : 0) - state.tvLight) * (1 - Math.exp(-5 * dt));

            // ---- dynamic layer ----
            rebuildHits(tileW, tileH, originX, originY);
            drawRoomHighlight(state.activeRoom, tileW, tileH, originX, originY);
            drawRoomPlaques(now, tileW, tileH, originX, originY);
            drawCinemaFX(now, tileW, tileH, originX, originY);
            drawTVCovers(now, tileW, tileH, originX, originY);
            drawTVScreen(tileW, tileH, originX, originY, now);
            drawTVSpotlights(now, tileW, tileH, originX, originY);
            drawDisco(now, tileW, tileH, originX, originY);
            drawCachedBoard('todo', state.todosRev, () => drawTodoBoard(tileW, tileH, baseOriginX, baseOriginY));
            drawCachedBoard('cal', state.calRev, () => drawCalendarBoard(tileW, tileH, baseOriginX, baseOriginY));
            drawEmergencyBox(now, tileW, tileH, originX, originY);
            drawEmergencyMarker(now, tileW, tileH, originX, originY);
            drawWalkPath(tileW, tileH, originX, originY);
            drawConstruction(now, tileW, tileH, originX, originY);

            // NPCs wander the office
            NPCS.forEach(n => drawNPC(n, tileW, tileH, originX, originY, now));

            // every other account: standing where they are, or asleep in their bed
            (state.users || []).forEach(u => {
                if (state.me && u.id === state.me.id) return;
                const av = avatarById(u.avatar);
                if (u.status === 'active') {
                    const actSpec = (u.act && ACTIVITIES[u.act.room]) ? ACTIVITIES[u.act.room] : null;
                    if (actSpec && u.act.seat >= 0 && u.act.seat < actSpec.seats.length) {
                        const seat = actSpec.seats[u.act.seat];
                        const who = { renderX: seat.x, renderY: seat.y, avatarId: av, name: u.name, color: av.body[0] };
                        drawActivityRobot({ roomId: u.act.room, spec: actSpec, t: 1.5 + (now / 1000 % 30), seat: seat, seatIdx: u.act.seat },
                            tileW, tileH, originX, originY, now, who);
                    } else {
                        drawRobot(u.x, u.y, tileW, tileH, originX, originY, av, false, null, u.name, mentionBubbleFrom(u.id));
                    }
                } else {
                    const bed = bedForUser(u);
                    drawSleepingRobot(bed.x + 0.55, bed.y + 0.5, tileW, tileH, originX, originY,
                        av, u.name, now, u.status === 'offline');
                }
            });

            // own avatar (asleep in bed, in a room routine, or walking)
            if (state.asleep) {
                const bed = bedSpot();
                drawSleepingRobot(bed.x, bed.y, tileW, tileH, originX, originY,
                    state.user.avatarId, state.user.name, now, false);
            } else if (state.activity) {
                drawActivityRobot(state.activity, tileW, tileH, originX, originY, now);
            } else {
                drawRobot(state.user.renderX, state.user.renderY, tileW, tileH, originX, originY,
                    state.user.avatarId, state.user.isMoving, state.user.isMoving ? '🏃' : '💼', state.user.name, state.user.bubbleText);
            }

            // ---- weather: snow drifting over the whole scene ----
            updateSkyLife(dt);
            updateSnow(dt);
            drawSkyLife(now);
            drawSnow(now);
            if (state.emgPop) state.emgPop += dt;
            drawEmergencyBanner(now);
            if (zooming) mainCtx.setTransform(1, 0, 0, 1, 0, 0);
        }

        function loop(now) {
            try {
                const __c0 = performance.now();
                loopBody(now);
                window.__frameCost = performance.now() - __c0;
                window.__frameCostSum = (window.__frameCostSum || 0) + window.__frameCost;
                window.__frameCount = (window.__frameCount || 0) + 1;
            } catch (err) {
                window.__gameError = String(err && err.stack || err);
            }
            requestAnimationFrame(loop);
        }
        requestAnimationFrame(loop);
    }

    // =====================================================================
    // 19. MODALS
    // =====================================================================
    function openModal(id) {
        const el = document.getElementById(id);
        if (!el) return;
        releaseKeys();
        state.path.length = 0;
        el.classList.remove('hidden');
    }

    document.querySelectorAll('.close-modal-btn').forEach(btn => {
        btn.addEventListener('click', (e) => e.target.closest('.modal-overlay').classList.add('hidden'));
    });

    document.querySelectorAll('.tool-btn[data-zone]').forEach(btn => {
        btn.addEventListener('click', () => {
            const map = {
                study: 'study-modal',
                todo: 'todo-modal',
                cinema: 'tv-modal',
                calendar: 'calendar-modal',
                emergency: 'emergency-modal',
                profile: 'profile-modal'
            };
            if (btn.dataset.zone === 'profile') renderProfile();
            openModal(map[btn.dataset.zone]);
        });
    });

    // ---- Study timer + notes ----
    let timerInterval = null;
    let timeLeft = 25 * 60;
    const timerDisplay = document.getElementById('timer-display');
    function updateTimer() {
        const m = Math.floor(timeLeft / 60).toString().padStart(2, '0');
        const s = (timeLeft % 60).toString().padStart(2, '0');
        timerDisplay.textContent = `${m}:${s}`;
    }
    document.getElementById('start-timer').addEventListener('click', () => {
        if (timerInterval) return;
        timerInterval = setInterval(() => {
            if (timeLeft > 0) { timeLeft--; updateTimer(); }
            else { clearInterval(timerInterval); timerInterval = null; }
        }, 1000);
    });
    document.getElementById('pause-timer').addEventListener('click', () => { clearInterval(timerInterval); timerInterval = null; });
    document.getElementById('reset-timer').addEventListener('click', () => { clearInterval(timerInterval); timerInterval = null; timeLeft = 25 * 60; updateTimer(); });
    document.getElementById('save-notes').addEventListener('click', () => {
        try { localStorage.setItem('antigravity_study_notes', document.getElementById('study-notes').value); } catch (e) { }
        document.getElementById('save-notes').textContent = 'Saved ✓';
    });

    // ---- Todo ----
    const todoList = document.getElementById('todo-list');
    const ASSIGNEE_OPTIONS = ['Commander Alex', 'Navigator Maya', 'Engineer Leo'];
    state.editingTodo = -1;
    function renderTodos() {
        todoList.innerHTML = '';
        state.todos.forEach((t, idx) => {
            const div = document.createElement('div');
            div.className = `todo-item ${t.completed ? 'completed' : ''}`;
            if (state.editingTodo === idx) {
                div.classList.add('editing');
                const form = document.createElement('div');
                form.className = 'todo-edit-form';
                const inp = document.createElement('input');
                inp.type = 'text'; inp.value = t.text;
                const sel = document.createElement('select');
                ASSIGNEE_OPTIONS.concat(ASSIGNEE_OPTIONS.includes(t.assignee) ? [] : [t.assignee]).forEach(name => {
                    const o = document.createElement('option');
                    o.value = name; o.textContent = name;
                    if (name === t.assignee) o.selected = true;
                    sel.appendChild(o);
                });
                const save = document.createElement('button');
                save.type = 'button'; save.className = 'retro-btn sm primary'; save.textContent = 'Save';
                const cancel = document.createElement('button');
                cancel.type = 'button'; cancel.className = 'retro-btn sm'; cancel.textContent = 'Cancel';
                const commit = () => {
                    const txt = inp.value.trim();
                    if (txt) { t.text = txt; t.assignee = sel.value; }
                    state.editingTodo = -1;
                    state.todosRev++;
                    renderTodos();
                    saveWorld();
                };
                save.addEventListener('click', commit);
                inp.addEventListener('keydown', e => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') { state.editingTodo = -1; renderTodos(); } });
                cancel.addEventListener('click', () => { state.editingTodo = -1; renderTodos(); });
                form.appendChild(inp); form.appendChild(sel); form.appendChild(save); form.appendChild(cancel);
                div.appendChild(form);
                todoList.appendChild(div);
                setTimeout(() => inp.focus(), 0);
                return;
            }
            const info = document.createElement('div');
            info.className = 'todo-info';
            const cb = document.createElement('input');
            cb.type = 'checkbox'; cb.checked = !!t.completed;
            cb.addEventListener('change', e => { t.completed = e.target.checked; state.todosRev++; renderTodos(); saveWorld(); });
            const span = document.createElement('span');
            span.textContent = t.text;
            info.appendChild(cb); info.appendChild(span);
            const badge = document.createElement('span');
            badge.className = 'todo-assignee-badge';
            badge.textContent = t.assignee || '';
            const edit = document.createElement('button');
            edit.type = 'button'; edit.className = 'todo-edit-btn'; edit.textContent = '✎'; edit.title = 'Edit task';
            edit.addEventListener('click', () => { state.editingTodo = idx; renderTodos(); });
            const del = document.createElement('button');
            del.type = 'button'; del.className = 'todo-del-btn'; del.textContent = '×'; del.title = 'Delete task';
            del.addEventListener('click', () => {
                state.todos.splice(idx, 1);
                state.editingTodo = -1;
                state.todosRev++;
                renderTodos();
                saveWorld();
            });
            div.appendChild(info); div.appendChild(badge); div.appendChild(edit); div.appendChild(del);
            todoList.appendChild(div);
        });
    }
    renderTodos();
    document.getElementById('add-todo-btn').addEventListener('click', () => {
        const inp = document.getElementById('new-todo-input');
        const sel = document.getElementById('todo-assignee');
        if (inp.value.trim()) {
            state.todos.push({ id: Date.now(), text: inp.value.trim(), assignee: sel.value, completed: false });
            state.todosRev++;
            inp.value = '';
            renderTodos();
            saveWorld();
        }
    });

    // ---- Cinema: library of film / series titles, plus uploaded images ----
    const COVER_COLS = ['#5ec7de', '#ff4fa3', '#9dff5c', '#ffd166', '#b06fe0', '#ff8a5c'];
    function coverTint(m) {
        if (m.kind === 'title') return COVER_COLS[hashStr(m.title) % COVER_COLS.length];
        if (m.kind === 'image') return '#9fb4c7';
        return COVER_COLS[(hashStr(m.id || 'x')) % COVER_COLS.length];
    }

    state.editingMedia = -1;
    function renderDVDs() {
        const list = document.getElementById('dvd-list');
        const nowTitle = document.getElementById('tv-now-title');
        if (!list) return;
        list.innerHTML = '';
        const active = state.media[state.tv.dvd];
        nowTitle.textContent = active ? active.title : 'NO DISC';

        const order = state.media.map((m, i) => i);
        if (state.mediaSort === 'rating') {
            order.sort((a, b) => ((state.media[b].rating || 0) - (state.media[a].rating || 0)) ||
                String(state.media[a].title).localeCompare(String(state.media[b].title)));
        }
        const tvSortBtn = document.getElementById('tv-sort');
        if (tvSortBtn) tvSortBtn.textContent = state.mediaSort === 'rating' ? '⇅ Sort: by ranking ★' : '⇅ Sort: default';

        order.forEach((i, rankPos) => {
            const m = state.media[i];
            const row = document.createElement('div');
            row.className = 'dvd-item' + (state.tv.dvd === i ? ' playing' : '');

            if (state.mediaSort === 'rating') {
                const rank = document.createElement('span');
                rank.className = 'dvd-rank' + (rankPos < 3 ? ' top' : '');
                rank.textContent = '#' + (rankPos + 1);
                row.appendChild(rank);
            }

            const stars = document.createElement('span');
            stars.className = 'dvd-stars';
            const cur = m.rating || 0;
            for (let sIdx = 1; sIdx <= 5; sIdx++) {
                const sb = document.createElement('button');
                sb.type = 'button';
                sb.className = 'dvd-star' + (cur >= sIdx ? ' on' : '');
                sb.textContent = '★';
                sb.title = 'Give ' + sIdx + ' star' + (sIdx > 1 ? 's' : '');
                sb.addEventListener('click', (ev) => {
                    ev.stopPropagation();
                    m.rating = (m.rating === sIdx) ? 0 : sIdx;
                    state.mediaRev++;
                    renderDVDs();
                    saveWorld();
                });
                stars.appendChild(sb);
            }

            const thumb = document.createElement('span');
            thumb.className = 'dvd-thumb';
            thumb.style.background = 'linear-gradient(135deg,' + coverTint(m) + ' 0%, #0b1016 92%)';
            if (m.kind === 'image' && m.el && m.el.src) {
                const img = document.createElement('img');
                img.src = m.el.src;
                img.alt = '';
                thumb.appendChild(img);
            } else {
                thumb.textContent = m.kind === 'title' ? String(m.title).trim().charAt(0).toUpperCase() : '📺';
            }

            if (state.editingMedia === i) {
                const inp = document.createElement('input');
                inp.type = 'text'; inp.value = m.title;
                inp.className = 'dvd-edit-input';
                const save = document.createElement('button');
                save.type = 'button'; save.className = 'retro-btn sm primary'; save.textContent = 'Save';
                const cancel = document.createElement('button');
                cancel.type = 'button'; cancel.className = 'retro-btn sm'; cancel.textContent = 'Cancel';
                const commit = () => {
                    const txt = inp.value.trim();
                    if (txt) m.title = txt;
                    state.editingMedia = -1;
                    state.mediaRev++;
                    renderDVDs();
                    saveWorld();
                };
                save.addEventListener('click', commit);
                inp.addEventListener('keydown', e => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') { state.editingMedia = -1; renderDVDs(); } });
                cancel.addEventListener('click', () => { state.editingMedia = -1; renderDVDs(); });
                row.appendChild(thumb); row.appendChild(inp); row.appendChild(save); row.appendChild(cancel);
                list.appendChild(row);
                setTimeout(() => inp.focus(), 0);
                return;
            }

            const title = document.createElement('button');
            title.type = 'button';
            title.className = 'dvd-title';
            title.textContent = m.title;
            title.title = 'Play ' + m.title;
            title.addEventListener('click', () => playDVD(i));

            const badge = document.createElement('span');
            badge.className = 'dvd-badge';
            badge.textContent = state.tv.dvd === i ? '▶ PLAYING' : 'PLAY';

            const edit = document.createElement('button');
            edit.type = 'button';
            edit.className = 'dvd-edit';
            edit.textContent = '✎';
            edit.title = 'Rename';
            edit.addEventListener('click', (e) => { e.stopPropagation(); state.editingMedia = i; renderDVDs(); });

            const del = document.createElement('button');
            del.type = 'button';
            del.className = 'dvd-del';
            del.textContent = '×';
            del.title = 'Remove from library';
            del.addEventListener('click', (e) => { e.stopPropagation(); removeDVD(i); });

            row.appendChild(thumb);
            row.appendChild(title);
            row.appendChild(stars);
            row.appendChild(badge);
            row.appendChild(edit);
            row.appendChild(del);
            list.appendChild(row);
        });
    }

    function playDVD(i) {
        if (i < 0 || i >= state.media.length) return;
        state.tv.dvd = i;
        state.tv.fade = 1;
        state.tv.osd = 3;
        state.mediaRev++;
        renderDVDs();
    }

    function removeDVD(i) {
        if (i < 0 || i >= state.media.length) return;
        state.media.splice(i, 1);
        if (state.tv.dvd === i) state.tv.dvd = -1;
        else if (state.tv.dvd > i) state.tv.dvd--;
        state.mediaRev++;
        renderDVDs();
        saveWorld();
    }

    document.getElementById('tv-upload').addEventListener('change', (e) => {
        const files = Array.from(e.target.files || []);
        let firstNew = -1;
        e.target.value = '';
        files.forEach(file => {
            if (!file.type.startsWith('image/')) return;
            const reader = new FileReader();
            reader.onload = async () => {
                try {
                    const up = await api('/api/upload', { dataUrl: reader.result, name: file.name });
                    const img = new Image();
                    img.src = up.url;
                    const rec = {
                        id: 'img_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
                        kind: 'image',
                        title: file.name.replace(/\.[^.]+$/, ''),
                        url: up.url,
                        el: img
                    };
                    state.media.push(rec);
                    const idx = state.media.length - 1;
                    state.mediaRev++;
                    renderDVDs();
                    playDVD(idx);
                    saveWorld();
                } catch (err) { /* upload rejected */ }
            };
            reader.readAsDataURL(file);
        });
    });

    const tvSortBtnEl = document.getElementById('tv-sort');
    if (tvSortBtnEl) tvSortBtnEl.addEventListener('click', () => {
        state.mediaSort = state.mediaSort === 'rating' ? 'default' : 'rating';
        state.mediaRev++;
        renderDVDs();
    });

    const tvAddTitle = document.getElementById('tv-add-title');
    const addTitle = () => {
        const t = tvAddTitle ? tvAddTitle.value.trim() : '';
        if (!t) return;
        state.media.push({ id: 't_' + Date.now(), kind: 'title', title: t });
        state.mediaRev++;
        if (tvAddTitle) tvAddTitle.value = '';
        renderDVDs();
        playDVD(state.media.length - 1);
        saveWorld();
    };
    document.getElementById('tv-add-btn').addEventListener('click', addTitle);
    if (tvAddTitle) tvAddTitle.addEventListener('keydown', (e) => { if (e.key === 'Enter') addTitle(); });

    document.getElementById('tv-eject').addEventListener('click', () => {
        state.tv.dvd = -1;
        state.tv.fade = 1;
        state.tv.osd = 2;
        state.mediaRev++;
        renderDVDs();
    });
    document.getElementById('tv-shuffle').addEventListener('click', () => {
        if (!state.media.length) return;
        let i = Math.floor(Math.random() * state.media.length);
        if (state.media.length > 1 && i === state.tv.dvd) i = (i + 1) % state.media.length;
        playDVD(i);
    });
    renderDVDs();

    // ---- Jukebox + arcade (break room extras) ----
    document.querySelectorAll('.track-btn').forEach(btn => btn.addEventListener('click', () => {
        document.getElementById('current-track-status').textContent = `Now Playing: ${btn.textContent}`;
    }));

    // ---- Calendar: whole-month table (grid) with the selected day's events under it ----
    const calGrid = document.getElementById('calendar-grid');
    const calMonthLabel = document.getElementById('cal-month-label');
    const calSelLabel = document.getElementById('cal-sel-label');
    const eventList = document.getElementById('event-list');
    const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June',
        'July', 'August', 'September', 'October', 'November', 'December'];
    state.editingEvent = null;
    const escHtml = (t) => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const pad2 = (n) => String(n).padStart(2, '0');
    const dateKey = (y, m, d) => y + '-' + pad2(m + 1) + '-' + pad2(d);
    const todayKeyStr = () => { const d = new Date(); return dateKey(d.getFullYear(), d.getMonth(), d.getDate()); };

    function renderCalendar() {
        if (!calGrid) return;
        const year = state.currentYear, month = state.currentMonth;
        const first = new Date(year, month, 1).getDay();
        const total = new Date(year, month + 1, 0).getDate();
        const todayK = todayKeyStr();
        calMonthLabel.textContent = MONTH_NAMES[month].toUpperCase() + ' ' + year;

        const cells = [];
        for (let i = 0; i < 42; i++) {
            const day = i - first + 1;
            if (day < 1 || day > total) { cells.push('<div class="cal-cell empty"></div>'); continue; }
            const key = dateKey(year, month, day);
            const evs = state.calendarEvents[key] || [];
            const cls = ['cal-cell'];
            if (i % 7 === 0 || i % 7 === 6) cls.push('weekend');
            if (evs.length) cls.push('has-events');
            if (key === todayK) cls.push('today');
            if (key === state.selectedDate) cls.push('selected');
            cells.push('<button type="button" class="' + cls.join(' ') + '" data-date="' + key + '">' +
                '<span class="cal-daynum">' + day + '</span>' +
                (evs.length ? '<span class="cal-dots">' + evs.slice(0, 3).map(() => '<i></i>').join('') + '</span>' : '') +
                '</button>');
        }
        calGrid.innerHTML = cells.join('');
        calGrid.querySelectorAll('.cal-cell[data-date]').forEach(b => {
            b.addEventListener('click', () => {
                state.selectedDate = b.dataset.date;
                const dp = b.dataset.date.split('-');
                state.currentYear = Number(dp[0]);
                state.currentMonth = Number(dp[1]) - 1;
                const di = document.getElementById('event-date-input');
                if (di) di.value = b.dataset.date;
                state.calRev++;
                renderCalendar();
            });
        });

        // selected day's events
        const selKey = state.selectedDate || todayK;
        const sel = state.calendarEvents[selKey] || [];
        const sp = selKey.split('-');
        const selDate = new Date(Number(sp[0]), Number(sp[1]) - 1, Number(sp[2]));
        const diff = Math.round((selDate - new Date(new Date().toDateString())) / 86400000);
        const rel = diff === 0 ? 'TODAY' : diff > 0 ? 'IN ' + diff + (diff === 1 ? ' DAY' : ' DAYS')
            : Math.abs(diff) + (Math.abs(diff) === 1 ? ' DAY OVERDUE' : ' DAYS OVERDUE');
        if (calSelLabel) calSelLabel.textContent = MONTH_NAMES[selDate.getMonth()].slice(0, 3) + ' ' + selDate.getDate() + ' · ' + rel;

        if (eventList) {
            if (!sel.length) {
                eventList.innerHTML = '<div class="cal-empty">Nothing scheduled this day.</div>';
            } else {
                eventList.innerHTML = '';
                sel.forEach((txt, i) => {
                    const row = document.createElement('div');
                    row.className = 'cal-row' + (diff < 0 ? ' overdue' : diff === 0 ? ' today' : '');
                    const editing = state.editingEvent && state.editingEvent.key === selKey && state.editingEvent.i === i;
                    if (editing) {
                        const inp = document.createElement('input');
                        inp.type = 'text'; inp.value = txt;
                        const save = document.createElement('button');
                        save.type = 'button'; save.className = 'retro-btn sm primary'; save.textContent = 'Save';
                        const cancel = document.createElement('button');
                        cancel.type = 'button'; cancel.className = 'retro-btn sm'; cancel.textContent = 'Cancel';
                        const commit = () => {
                            const v = inp.value.trim();
                            const arr = state.calendarEvents[selKey] || [];
                            if (v && arr[i] != null) arr[i] = v;
                            state.editingEvent = null;
                            state.calRev++;
                            renderCalendar();
                            saveWorld();
                        };
                        save.addEventListener('click', commit);
                        inp.addEventListener('keydown', e => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') { state.editingEvent = null; renderCalendar(); } });
                        cancel.addEventListener('click', () => { state.editingEvent = null; renderCalendar(); });
                        row.appendChild(inp); row.appendChild(save); row.appendChild(cancel);
                        eventList.appendChild(row);
                        setTimeout(() => inp.focus(), 0);
                        return;
                    }
                    const badge = document.createElement('span');
                    badge.className = 'cal-badge';
                    badge.textContent = rel;
                    const span = document.createElement('span');
                    span.className = 'cal-text';
                    span.textContent = txt;
                    const edit = document.createElement('button');
                    edit.type = 'button'; edit.className = 'cal-edit'; edit.textContent = '✎'; edit.title = 'Edit event';
                    edit.addEventListener('click', () => { state.editingEvent = { key: selKey, i: i }; renderCalendar(); });
                    const del = document.createElement('button');
                    del.type = 'button'; del.className = 'cal-del'; del.textContent = '×'; del.title = 'Remove';
                    del.addEventListener('click', () => {
                        const arr = state.calendarEvents[selKey] || [];
                        if (arr[i] != null) { arr.splice(i, 1); if (!arr.length) delete state.calendarEvents[selKey]; }
                        state.editingEvent = null;
                        state.calRev++;
                        renderCalendar();
                        saveWorld();
                    });
                    row.appendChild(badge); row.appendChild(span); row.appendChild(edit); row.appendChild(del);
                    eventList.appendChild(row);
                });
            }
        }
    }

    const calPrev = document.getElementById('cal-prev');
    const calNext = document.getElementById('cal-next');
    const calToday = document.getElementById('cal-today');
    if (calPrev) calPrev.addEventListener('click', () => {
        state.currentMonth--;
        if (state.currentMonth < 0) { state.currentMonth = 11; state.currentYear--; }
        state.calRev++; renderCalendar();
    });
    if (calNext) calNext.addEventListener('click', () => {
        state.currentMonth++;
        if (state.currentMonth > 11) { state.currentMonth = 0; state.currentYear++; }
        state.calRev++; renderCalendar();
    });
    if (calToday) calToday.addEventListener('click', () => {
        const d = new Date();
        state.currentYear = d.getFullYear();
        state.currentMonth = d.getMonth();
        state.selectedDate = dateKey(d.getFullYear(), d.getMonth(), d.getDate());
        const di = document.getElementById('event-date-input');
        if (di) di.value = state.selectedDate;
        state.calRev++; renderCalendar();
    });
    renderCalendar();

    const calDateInput = document.getElementById('event-date-input');
    if (calDateInput) calDateInput.value = state.selectedDate || todayKeyStr();
    document.getElementById('add-calendar-event').addEventListener('click', () => {
        const inp = document.getElementById('event-title-input');
        const key = (calDateInput && calDateInput.value) || state.selectedDate;
        if (inp.value.trim() && key) {
            if (!state.calendarEvents[key]) state.calendarEvents[key] = [];
            state.calendarEvents[key].push(inp.value.trim());
            state.selectedDate = key;
            const dp = key.split('-');
            state.currentYear = Number(dp[0]);
            state.currentMonth = Number(dp[1]) - 1;
            state.calRev++;
            inp.value = '';
            renderCalendar();
            saveWorld();
        }
    });

    // ---- Emergency task box ----
    function registeredMemberNames() {
        const names = [];
        const add = nm => { if (nm && !names.some(x => x.toLowerCase() === String(nm).toLowerCase())) names.push(String(nm)); };
        if (state.me && state.me.name) add(state.me.name);
        (state.users || []).forEach(u => add(u.name));
        return names;
    }
    function fillEmergencyAssignees(selected) {
        const sel = document.getElementById('emergency-assignee');
        if (!sel) return;
        const names = registeredMemberNames();
        const cur = selected || sel.value;
        sel.innerHTML = '';
        names.forEach(nm => {
            const o = document.createElement('option');
            o.value = nm; o.textContent = nm;
            sel.appendChild(o);
        });
        if (cur && names.includes(cur)) sel.value = cur;
        else if (state.me && names.includes(state.me.name)) sel.value = state.me.name;
    }
    function renderEmergency() {
        const box = document.getElementById('emergency-current');
        if (!box) return;
        fillEmergencyAssignees(state.emergency ? state.emergency.assignee : null);
        if (!state.emergency) {
            box.innerHTML = '<div class="emg-idle">No emergency deployed. The plaza chest is on standby.</div>';
            return;
        }
        box.innerHTML = `
            <div class="emg-active">
                <div class="emg-flag">🚨 ACTIVE EMERGENCY</div>
                <div class="emg-text"></div>
                <div class="emg-meta">Assigned to <strong></strong></div>
                <button id="emergency-edit" class="retro-btn sm" type="button">✎ Edit</button>
            </div>`;
        box.querySelector('.emg-text').textContent = state.emergency.text;
        box.querySelector('.emg-meta strong').textContent = state.emergency.assignee;
        box.querySelector('.emg-meta').appendChild(document.createTextNode(' · ' + (state.emergency.at || '')));
        const eb = box.querySelector('#emergency-edit');
        if (eb) eb.addEventListener('click', () => {
            document.getElementById('emergency-input').value = state.emergency.text;
            fillEmergencyAssignees(state.emergency.assignee);
            document.getElementById('emergency-input').focus();
        });
    }
    renderEmergency();
    document.getElementById('emergency-dispatch').addEventListener('click', () => {
        const inp = document.getElementById('emergency-input');
        const sel = document.getElementById('emergency-assignee');
        if (!inp.value.trim()) return;
        state.emergency = {
            text: inp.value.trim(),
            assignee: sel.value,
            at: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        };
        state.emgPop = 0.001;          // start the lid + big-letter animation
        inp.value = '';
        renderEmergency();
        saveWorld();
    });
    document.getElementById('emergency-clear').addEventListener('click', () => {
        state.emergency = null;
        state.emgPop = 0;
        renderEmergency();
        saveWorld();
    });

    // ---- Chat ----
    // ---- @mentions: the bubble floats above the sender's head until the mentioned user marks it read ----
    function findMention(text) {
        const cands = [];
        (state.users || []).forEach(u => {
            if (u.name && (!state.me || u.id !== state.me.id)) cands.push({ name: u.name, id: u.id, real: true });
        });
        if (state.me && state.me.name) cands.push({ name: state.me.name, id: state.me.id, real: true });
        NPCS.forEach(n => cands.push({ name: n.name, id: null, real: false }));
        cands.sort((a, b) => b.name.length - a.name.length);
        const at = text.indexOf('@');
        if (at < 0) return null;
        const rest = text.slice(at + 1).toLowerCase();
        for (const c of cands) {
            const nm = c.name.toLowerCase();
            if (rest.startsWith(nm) && (rest.length === nm.length || /[\s,.:;!?]/.test(rest.charAt(nm.length)))) return c;
        }
        return null;
    }
    function mentionBubbleFrom(userId) {
        const m = (state.messages || []).filter(x => x.from === userId && !x.read).pop();
        return m ? m.text : '';
    }
    function syncMentionUi() {
        // my own bubble: latest unread mention I sent stays above my head until it is marked read
        const mine = (state.messages || []).filter(m => state.me && m.from === state.me.id && !m.read).pop();
        const mineText = mine ? mine.text : '';
        if (mineText) state.user.bubbleText = mineText;
        else if (state.user.mentionText && state.user.bubbleText === state.user.mentionText) state.user.bubbleText = '';
        state.user.mentionText = mineText;
        // inbox: mentions of me that still need a Mark as read
        const bar = document.getElementById('mention-bar');
        if (!bar) return;
        const inbox = (state.messages || []).filter(m => state.me && m.to === state.me.id && !m.read);
        if (!inbox.length) { bar.classList.add('hidden'); bar.innerHTML = ''; return; }
        bar.classList.remove('hidden');
        bar.innerHTML = '';
        inbox.forEach(m => {
            const card = document.createElement('div');
            card.className = 'mention-card';
            const who = document.createElement('div');
            who.className = 'mention-who';
            who.textContent = '📣 ' + (m.fromName || 'Someone') + ' MENTIONED YOU';
            const body = document.createElement('div');
            body.textContent = m.text;
            const btn = document.createElement('button');
            btn.className = 'tool-btn primary';
            btn.textContent = '✓ Mark as read';
            btn.addEventListener('click', async () => {
                try {
                    const d = await api('/api/message/read', { id: m.id });
                    if (d.messages) state.messages = d.messages;
                } catch (e) { m.read = true; }
                syncMentionUi();
            });
            card.appendChild(who); card.appendChild(body); card.appendChild(btn);
            bar.appendChild(card);
        });
    }
    document.getElementById('send-chat-btn').addEventListener('click', () => {
        const inp = document.getElementById('chat-input');
        const text = inp.value.trim();
        if (!text) return;
        inp.value = '';
        state.lastInput = Date.now();
        state.user.bubbleText = text;
        const target = findMention(text);
        if (target && target.real && target.id && (!state.me || target.id !== state.me.id)) {
            // real user: the server records it, bubble stays until they mark it read
            state.user.mentionText = text;
            api('/api/message', { to: target.name, text }).then(d => {
                if (d.messages) { state.messages = d.messages; syncMentionUi(); }
            }).catch(() => { });
        } else {
            // plain chat or an NPC mention: floats for a few seconds
            setTimeout(() => { if (state.user.bubbleText === text) state.user.bubbleText = ''; }, target ? 9000 : 4000);
        }
    });
    document.getElementById('chat-input').addEventListener('keypress', (e) => {
        if (e.key === 'Enter') document.getElementById('send-chat-btn').click();
    });

    // =====================================================================
    // 20. ACCOUNTS, SHARED BOARDS, PRESENCE, BEDS & STATIC CLIENT MOCK
    // =====================================================================
    let isStaticMode = (typeof location !== 'undefined' && (
        location.hostname.endsWith('github.io') ||
        location.hostname.endsWith('.pages.dev') ||
        location.hostname.endsWith('netlify.app') ||
        location.protocol === 'file:'
    ));

    function updateNetworkBadge() {
        const el = document.getElementById('hud-net-text');
        const chip = document.getElementById('hud-net');
        const hint = document.getElementById('auth-mode-hint');
        if (isStaticMode) {
            if (el) el.textContent = 'Web Demo';
            if (chip) chip.title = 'Running on GitHub Pages (Client simulation with local save)';
            if (hint) hint.innerHTML = '🌐 <strong>GitHub Pages Edition</strong> — Runs client-side in browser.<br>Pick an avatar, type a name, or click Quick Play!';
        } else {
            if (el) el.textContent = 'LAN Node';
            if (chip) chip.title = 'Connected to Node.js backend server';
            if (hint) hint.innerHTML = '🖥️ <strong>Connected to LAN Server</strong> — Multiplayer sync active.';
        }
    }

    const DEFAULT_STATIC_WORLD = {
        todos: [
            { id: 1, text: 'Review architecture specifications', assignee: 'Commander Alex', completed: false },
            { id: 2, text: 'Optimize isometric canvas renderer', assignee: 'Engineer Leo', completed: true },
            { id: 3, text: 'Prepare security lab brief', assignee: 'Navigator Maya', completed: false }
        ],
        calendarEvents: {
            '2026-12-18': ['Core Team Sync (10:00 AM)', 'Security Audit Review (3:00 PM)'],
            '2026-12-20': ['Mystic Falls Release Demo']
        },
        media: [
            { id: 't1', kind: 'title', title: 'Interstellar', rating: 5 },
            { id: 't2', kind: 'title', title: 'The Expanse', rating: 4 },
            { id: 't3', kind: 'title', title: 'Dune: Part Two', rating: 5 },
            { id: 't4', kind: 'title', title: 'Severance', rating: 5 }
        ],
        emergency: null
    };

    function getMockWorld() {
        try {
            const raw = localStorage.getItem('mystic_falls_world');
            if (raw) return JSON.parse(raw);
        } catch (e) { }
        return JSON.parse(JSON.stringify(DEFAULT_STATIC_WORLD));
    }

    function setMockWorld(w) {
        try { localStorage.setItem('mystic_falls_world', JSON.stringify(w)); } catch (e) { }
    }

    function getMockUsers() {
        try {
            const raw = localStorage.getItem('mystic_falls_users');
            if (raw) return JSON.parse(raw);
        } catch (e) { }
        return [
            { id: 'miraj', name: 'Miraj', avatar: 'crimson-bot', bed: 0, status: 'active', room: 'study', x: 26, y: 30 },
            { id: 'alex', name: 'Alex', avatar: 'azure-bot', bed: 1, status: 'active', room: 'study', x: 24, y: 32 }
        ];
    }

    function setMockUsers(u) {
        try { localStorage.setItem('mystic_falls_users', JSON.stringify(u)); } catch (e) { }
    }

    function getMockSession() {
        try {
            const raw = localStorage.getItem('mystic_falls_session');
            if (raw) return JSON.parse(raw);
        } catch (e) { }
        return null;
    }

    function setMockSession(s) {
        try {
            if (s) localStorage.setItem('mystic_falls_session', JSON.stringify(s));
            else localStorage.removeItem('mystic_falls_session');
        } catch (e) { }
    }

    function getMockMessages() {
        try {
            const raw = localStorage.getItem('mystic_falls_messages');
            if (raw) return JSON.parse(raw);
        } catch (e) { }
        return [];
    }

    function setMockMessages(m) {
        try { localStorage.setItem('mystic_falls_messages', JSON.stringify(m)); } catch (e) { }
    }

    async function mockApi(path, body) {
        if (path === '/api/me') {
            const user = getMockSession();
            if (!user) throw new Error('Not logged in');
            return {
                user: user,
                users: getMockUsers(),
                world: getMockWorld(),
                messages: getMockMessages()
            };
        }
        if (path === '/api/register') {
            const users = getMockUsers();
            const name = (body.name || 'Guest').trim();
            let user = users.find(u => u.name.toLowerCase() === name.toLowerCase());
            if (user) throw new Error('Username already taken in local store.');
            const bed = users.length % 5;
            user = {
                id: 'usr_' + Date.now().toString(36),
                name: name,
                avatar: body.avatar || 'crimson-bot',
                bed: bed,
                roomTime: {},
                status: 'active'
            };
            users.push(user);
            setMockUsers(users);
            setMockSession(user);
            return {
                user: user,
                users: users,
                world: getMockWorld(),
                messages: getMockMessages()
            };
        }
        if (path === '/api/login') {
            const users = getMockUsers();
            const name = (body.name || '').trim();
            let user = users.find(u => u.name.toLowerCase() === name.toLowerCase());
            if (!user) {
                const bed = users.length % 5;
                user = {
                    id: 'usr_' + Date.now().toString(36),
                    name: name || 'Explorer',
                    avatar: body.avatar || 'crimson-bot',
                    bed: bed,
                    roomTime: {},
                    status: 'active'
                };
                users.push(user);
                setMockUsers(users);
            }
            setMockSession(user);
            return {
                user: user,
                users: users,
                world: getMockWorld(),
                messages: getMockMessages()
            };
        }
        if (path === '/api/logout') {
            setMockSession(null);
            return { ok: true };
        }
        if (path === '/api/world') {
            setMockWorld(body);
            return { ok: true, world: body };
        }
        if (path === '/api/presence') {
            const sess = getMockSession();
            const users = getMockUsers();
            if (sess) {
                const idx = users.findIndex(u => u.id === sess.id);
                if (idx !== -1) {
                    users[idx].x = body.x;
                    users[idx].y = body.y;
                    users[idx].room = body.room;
                    users[idx].status = body.status;
                    users[idx].act = body.act;
                }
            }
            return {
                users: users,
                messages: getMockMessages(),
                you: { roomTime: state.roomTime },
                act: body.act
            };
        }
        if (path === '/api/profile') {
            const sess = getMockSession();
            if (sess) {
                sess.avatar = body.avatar;
                setMockSession(sess);
                const users = getMockUsers();
                const u = users.find(x => x.id === sess.id);
                if (u) { u.avatar = body.avatar; setMockUsers(users); }
            }
            return { user: sess };
        }
        if (path === '/api/message') {
            const msgs = getMockMessages();
            const msg = {
                id: 'msg_' + Date.now(),
                from: (state.me && state.me.name) || 'Anonymous',
                to: body.to,
                text: body.text,
                at: Date.now()
            };
            msgs.push(msg);
            setMockMessages(msgs);
            return { messages: msgs };
        }
        if (path === '/api/message/read') {
            let msgs = getMockMessages();
            msgs = msgs.filter(m => m.id !== body.id);
            setMockMessages(msgs);
            return { messages: msgs };
        }
        if (path === '/api/upload') {
            return { ok: true, url: body.dataUrl };
        }
        return {};
    }

    async function api(path, body) {
        if (isStaticMode) {
            return mockApi(path, body);
        }
        try {
            const res = await fetch(path, {
                method: body === undefined ? 'GET' : 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'same-origin',
                body: body === undefined ? undefined : JSON.stringify(body)
            });
            let data = null;
            try { data = await res.json(); } catch (e) { }
            if (res.status === 404 || res.status === 405) {
                isStaticMode = true;
                updateNetworkBadge();
                return mockApi(path, body);
            }
            if (!res.ok) throw new Error((data && data.error) || ('HTTP ' + res.status));
            return data || {};
        } catch (err) {
            if (/Failed to fetch|NetworkError|Load failed|404|405/.test(err.message) || location.protocol === 'file:') {
                isStaticMode = true;
                updateNetworkBadge();
                return mockApi(path, body);
            }
            throw err;
        }
    }

    function worldSnapshot() {
        return {
            todos: state.todos.map(t => ({ id: t.id, text: t.text, assignee: t.assignee, completed: !!t.completed })),
            calendarEvents: state.calendarEvents,
            media: state.media.map(m => m.kind === 'image'
                ? { id: m.id, kind: 'image', title: m.title, url: m.url, rating: m.rating || 0 }
                : { id: m.id, kind: 'title', title: m.title, rating: m.rating || 0 }),
            emergency: state.emergency
        };
    }

    let worldSaveTimer = null;
    let lastWorldJson = '';
    function saveWorld() {
        if (!state.me) return;
        clearTimeout(worldSaveTimer);
        worldSaveTimer = setTimeout(async () => {
            try {
                const d = await api('/api/world', worldSnapshot());
                if (d.world) lastWorldJson = JSON.stringify(d.world);
            } catch (e) { /* offline: the local state still works */ }
        }, 400);
    }

    function applyWorld(world) {
        if (!world) return;
        state.todos = Array.isArray(world.todos) ? world.todos.map(t => ({
            id: t.id, text: String(t.text || ''), assignee: String(t.assignee || ''), completed: !!t.completed
        })) : [];
        state.calendarEvents = world.calendarEvents || {};
        state.media = (Array.isArray(world.media) ? world.media : []).map(m => {
            const rec = { id: m.id, kind: m.kind === 'image' ? 'image' : 'title', title: m.title,
                rating: Math.max(0, Math.min(5, Math.round(Number(m.rating) || 0))) };
            if (rec.kind === 'image' && m.url) {
                const img = new Image();
                img.src = m.url;
                rec.url = m.url;
                rec.el = img;
            }
            return rec;
        });
        state.emergency = world.emergency || null;
        if (state.tv.dvd >= state.media.length) state.tv.dvd = state.media.length ? 0 : -1;
        state.editingTodo = -1;
        state.editingEvent = null;
        state.editingMedia = -1;
        state.todosRev++; state.calRev++; state.mediaRev++;
        renderTodos();
        renderDVDs();
        renderCalendar();
        renderEmergency();
    }

    let gameBooted = false;
    window.__gameBooted = false;
    function bootGameOnce() {
        if (gameBooted) return;
        gameBooted = true;
        window.__gameBooted = true;
        updateZone();
        initGame();
        initSnow();
        startClock();
        updateTimer();
        startPresence();
    }

    function enterGame(data) {
        state.me = data.user;
        state.user.name = data.user.name;
        state.user.avatarId = data.user.avatar || 'crimson-bot';
        state.user.color = avatarById(state.user.avatarId).body[0];
        state.users = data.users || [];
        rooms.forEach(r => { state.roomTime[r.id] = (data.user.roomTime && data.user.roomTime[r.id]) || 0; });
        lastWorldJson = JSON.stringify(data.world || {});
        applyWorld(data.world);
        const hud = document.getElementById('hud-user');
        if (hud) hud.textContent = state.user.name;
        document.getElementById('auth-screen').classList.add('hidden');
        state.lastInput = Date.now();
        bootGameOnce();
        // you log in from the sleeping station: appear in your bed, then wake and step out
        const bed = bedSpot();
        state.user.x = bed.x; state.user.y = bed.y;
        state.user.renderX = bed.x; state.user.renderY = bed.y;
        state.asleep = true;
        state.pendingSleep = false;
        state.path.length = 0;
        state.activity = { roomId: 'quarters', spec: { kind: 'sleep', label: 'Waking up' }, t: 0, seat: { x: bed.x, y: bed.y } };
        updateZone();
        updateSleepBtn();
        setTimeout(() => { wakeUp(); updateZone(); }, 900);
    }

    // ---- avatar picker (register + profile) ----
    function buildAvatarGrid(container, selectedId, onPick) {
        if (!container) return;
        container.innerHTML = '';
        AVATARS.forEach(a => {
            const card = document.createElement('button');
            card.type = 'button';
            card.className = 'avatar-card' + (a.id === selectedId ? ' selected' : '');
            card.dataset.id = a.id;
            card.innerHTML =
                '<span class="av-fig">' +
                '<span class="av-head" style="background:' + a.head[1] + '"></span>' +
                '<span class="av-eye left" style="background:' + a.eye + '"></span>' +
                '<span class="av-eye right" style="background:' + a.eye + '"></span>' +
                '<span class="av-body" style="background:' + a.body[0] + '"></span>' +
                '</span><span>' + a.name.toUpperCase() + '</span>';
            card.addEventListener('click', () => {
                container.querySelectorAll('.avatar-card').forEach(c => c.classList.remove('selected'));
                card.classList.add('selected');
                onPick(a.id);
            });
            container.appendChild(card);
        });
    }

    function renderProfile() {
        const nameEl = document.getElementById('profile-name');
        if (nameEl) nameEl.textContent = state.me ? state.user.name : 'Guest';
        buildAvatarGrid(document.getElementById('avatar-grid'), state.user.avatarId, async (id) => {
            state.user.avatarId = id;
            state.user.color = avatarById(id).body[0];
            try {
                const d = await api('/api/profile', { avatar: id });
                if (d.user) state.me = d.user;
            } catch (e) { }
        });
    }

    // ---- auth UI ----
    const authScreen = document.getElementById('auth-screen');
    const authName = document.getElementById('auth-name');
    const authPass = document.getElementById('auth-pass');
    const authError = document.getElementById('auth-error');
    const authSubmitBtn = document.getElementById('auth-submit');
    const authAvatarWrap = document.getElementById('auth-avatar-wrap');
    const authTabLogin = document.getElementById('auth-tab-login');
    const authTabRegister = document.getElementById('auth-tab-register');
    let authMode = 'login';
    let authAvatar = 'crimson-bot';

    function setAuthMode(mode) {
        authMode = mode;
        authTabLogin.classList.toggle('active', mode === 'login');
        authTabRegister.classList.toggle('active', mode === 'register');
        authAvatarWrap.classList.toggle('hidden', mode !== 'register');
        authPass.setAttribute('autocomplete', mode === 'register' ? 'new-password' : 'current-password');
        authSubmitBtn.textContent = mode === 'register' ? 'Create account & enter' : 'Log in';
        authError.textContent = '';
        updateNetworkBadge();
    }
    buildAvatarGrid(document.getElementById('auth-avatar-grid'), authAvatar, (id) => { authAvatar = id; });
    authTabLogin.addEventListener('click', () => setAuthMode('login'));
    authTabRegister.addEventListener('click', () => setAuthMode('register'));

    async function submitAuth() {
        const name = authName.value.trim();
        const pass = authPass.value;
        if (!name) { authError.textContent = 'Enter a username.'; return; }
        if (pass.length < 4) { authError.textContent = 'Password needs at least 4 characters.'; return; }
        authSubmitBtn.disabled = true;
        authSubmitBtn.textContent = authMode === 'register' ? 'Creating…' : 'Signing in…';
        try {
            const data = await api(authMode === 'register' ? '/api/register' : '/api/login',
                { name: name, password: pass, avatar: authAvatar });
            enterGame(data);
        } catch (e) {
            authSubmitBtn.disabled = false;
            authSubmitBtn.textContent = authMode === 'register' ? 'Create account & enter' : 'Log in';
            authError.textContent = e.message || 'Could not sign in.';
        }
    }
    authSubmitBtn.addEventListener('click', submitAuth);
    authPass.addEventListener('keydown', e => { if (e.key === 'Enter') submitAuth(); });
    authName.addEventListener('keydown', e => { if (e.key === 'Enter') authPass.focus(); });

    const authGuestBtn = document.getElementById('auth-guest');
    if (authGuestBtn) {
        authGuestBtn.addEventListener('click', async () => {
            let name = authName.value.trim() || 'Explorer';
            isStaticMode = true;
            updateNetworkBadge();
            authSubmitBtn.disabled = true;
            authGuestBtn.disabled = true;
            authGuestBtn.textContent = 'Entering…';
            try {
                let data = null;
                try {
                    data = await mockApi('/api/register', { name: name, password: 'guest', avatar: authAvatar });
                } catch (err) {
                    data = await mockApi('/api/login', { name: name, password: 'guest', avatar: authAvatar });
                }
                enterGame(data);
            } catch (e) {
                authSubmitBtn.disabled = false;
                authGuestBtn.disabled = false;
                authGuestBtn.textContent = '🎮 Quick Play as Guest';
                authError.textContent = e.message || 'Could not enter guest mode.';
            }
        });
    }

    const sleepBtn = document.getElementById('sleep-btn');
    if (sleepBtn) sleepBtn.addEventListener('click', () => {
        if (state.asleep || state.pendingSleep) wakeUp(); else goToBed();
        updateSleepBtn();
    });

    const logoutBtn = document.getElementById('logout-btn');
    if (logoutBtn) logoutBtn.addEventListener('click', async () => {
        try { await api('/api/logout', {}); } catch (e) { }
        location.reload();
    });

    // ---- presence heartbeat: position, room, awake/asleep + everyone else's status ----
    let presenceTimer = null;
    let presencePoll = 0;
    function startPresence() {
        if (presenceTimer || !state.me) return;
        const beat = async () => {
            if (!state.me) return;
            try {
                const room = state.asleep ? null : (state.activeRoom ? state.activeRoom.id : null);
                let act = null;
                if (!state.asleep) {
                    if (state.activity && state.activity.seatIdx != null) {
                        act = { room: state.activity.roomId, kind: state.activity.spec.kind, seat: state.activity.seatIdx };
                    } else if (state.pendingAct && state.pendingAct.roomId) {
                        act = { room: state.pendingAct.roomId, kind: state.pendingAct.spec.kind, seat: state.pendingAct.seatIdx };
                    }
                }
                const d = await api('/api/presence', {
                    x: Math.round(state.user.x * 100) / 100,
                    y: Math.round(state.user.y * 100) / 100,
                    room: room,
                    status: state.asleep ? 'asleep' : 'active',
                    act: act
                });
                if (d.users) state.users = d.users;
                if (d.messages) state.messages = d.messages;
                syncMentionUi();
                // the server owns seat assignment: move onto the seat it handed us, or stand up if the room filled
                if (state.activity && state.activity.seatIdx != null) {
                    const spec = state.activity.spec;
                    if (!d.act) {
                        stopActivity();
                        state.user.bubbleText = 'All 5 seats are taken';
                        setTimeout(() => { if (state.user.bubbleText === 'All 5 seats are taken') state.user.bubbleText = ''; }, 3000);
                    } else if (d.act.seat !== state.activity.seatIdx) {
                        state.activity.seatIdx = d.act.seat;
                        state.activity.seat = spec.seats[d.act.seat] || spec.seats[0];
                    }
                } else if (state.pendingAct && d.act && d.act.seat !== state.pendingAct.seatIdx) {
                    state.pendingAct.seatIdx = d.act.seat;
                }
                if (d.you && d.you.roomTime) {
                    rooms.forEach(r => { if (d.you.roomTime[r.id] != null) state.roomTime[r.id] = d.you.roomTime[r.id]; });
                }
                presencePoll++;
                if (presencePoll % 3 === 0) {
                    const me = await api('/api/me');
                    if (me && me.world) {
                        const js = JSON.stringify(me.world);
                        if (js !== lastWorldJson) {
                            lastWorldJson = js;
                            applyWorld(me.world);
                        }
                    }
                }
            } catch (e) {
                if (/401|Not logged in/.test(String(e.message))) {
                    state.me = null;
                    if (authScreen) authScreen.classList.remove('hidden');
                }
            }
        };
        presenceBeatFn = beat;
        presenceTimer = setInterval(beat, 2000);
        beat();
    }

    // page unload: tell the server we dropped so everyone sees us in bed right away
    window.addEventListener('beforeunload', () => {
        if (!state.me) return;
        try {
            const body = JSON.stringify({ x: state.user.x, y: state.user.y, room: null, status: 'asleep' });
            if (navigator.sendBeacon) navigator.sendBeacon('/api/presence', new Blob([body], { type: 'application/json' }));
        } catch (e) { }
    });

    // ---- boot: reuse an existing session, otherwise show the gate ----
    (async () => {
        updateNetworkBadge();
        try {
            const data = await api('/api/me');
            if (data && data.user) {
                enterGame(data);
            } else {
                setAuthMode('login');
                authName.focus();
            }
        } catch (e) {
            window.__bootErr = String(e && e.stack || e);
            setAuthMode('login');
            authName.focus();
        }
    })();
});