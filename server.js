/* MYSTIC FALLS - web app server (zero dependencies)
 * Serves the static game + accounts, shared world boards, presence and per-user room timers.
 * Run:  node server.js        ->  http://localhost:8787
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT || 8787);
const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const MAX_BODY = 16 * 1024 * 1024;
const MAX_SEATS = 5;                       // seats per room routine, shared by every account

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const DEFAULT_WORLD = {
    todos: [
        { id: 1, text: 'Review Gemini integration specs', assignee: 'Commander Alex', completed: false },
        { id: 2, text: 'Optimize WebGL orbit renderer', assignee: 'Engineer Leo', completed: true },
        { id: 3, text: 'Prepare cybersecurity lab brief', assignee: 'Navigator Maya', completed: false }
    ],
    calendarEvents: {
        '2026-12-18': ['Orbit Sync Meeting (10:00 AM)', 'Security Audit Review (3:00 PM)'],
        '2026-12-20': ['AI Agentic Framework Demo']
    },
    media: [
        { id: 't1', kind: 'title', title: 'Interstellar' },
        { id: 't2', kind: 'title', title: 'The Expanse' },
        { id: 't3', kind: 'title', title: 'Dune: Part Two' },
        { id: 't4', kind: 'title', title: 'Severance' }
    ],
    emergency: null
};

function freshDb() {
    return { users: [], sessions: {}, world: JSON.parse(JSON.stringify(DEFAULT_WORLD)), nextBed: 0, messages: [] };
}

let db;
try {
    db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    if (!db.users) db.users = [];
    if (!db.sessions) db.sessions = {};
    if (!db.world) db.world = JSON.parse(JSON.stringify(DEFAULT_WORLD));
    if (typeof db.nextBed !== 'number') db.nextBed = db.users.length;
    if (!Array.isArray(db.messages)) db.messages = [];
} catch (e) {
    db = freshDb();
}

let saveTimer = null;
function saveDbNow() {
    try {
        fs.mkdirSync(DATA_DIR, { recursive: true });
        const tmp = DB_FILE + '.tmp';
        fs.writeFileSync(tmp, JSON.stringify(db, null, 1));
        fs.renameSync(tmp, DB_FILE);
    } catch (e) { console.error('save failed', e.message); }
}
function saveDb() {
    if (saveTimer) return;
    saveTimer = setTimeout(() => { saveTimer = null; saveDbNow(); }, 250);
}
process.on('exit', () => { if (saveTimer) { clearTimeout(saveTimer); saveDbNow(); } });

// ---------------- helpers ----------------
const ONLINE_MS = 7000;
function hashPass(password, salt) {
    return crypto.scryptSync(String(password), salt, 32).toString('hex');
}
function newId() { return crypto.randomBytes(8).toString('hex'); }
function newToken() { return crypto.randomBytes(24).toString('hex'); }
function publicUser(u, now) {
    const status = u.status === 'asleep' ? 'asleep' : (now - (u.lastSeen || 0) > ONLINE_MS ? 'offline' : 'active');
    return {
        id: u.id, name: u.name, avatar: u.avatar, bed: u.bed,
        x: u.x == null ? 27 : u.x, y: u.y == null ? 31 : u.y,
        room: u.room || null, status: status,
        act: (status === 'active' && u.act) ? u.act : null,
        roomTime: u.roomTime || {}
    };
}
function findUser(id) { return db.users.find(u => u.id === id) || null; }
function parseCookies(req) {
    const out = {};
    const raw = req.headers.cookie || '';
    raw.split(';').forEach(part => {
        const i = part.indexOf('=');
        if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
    });
    return out;
}
function authUser(req) {
    const c = parseCookies(req);
    const uid = c.sid ? db.sessions[c.sid] : null;
    if (!uid) return null;
    const u = findUser(uid);
    return u || null;
}
function send(res, code, obj, headers) {
    const body = JSON.stringify(obj);
    res.writeHead(code, Object.assign({
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store'
    }, headers || {}));
    res.end(body);
}
function readBody(req) {
    return new Promise((resolve, reject) => {
        let size = 0;
        const chunks = [];
        req.on('data', c => {
            size += c.length;
            if (size > MAX_BODY) { reject(new Error('too large')); req.destroy(); return; }
            chunks.push(c);
        });
        req.on('end', () => {
            if (!chunks.length) return resolve({});
            try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
            catch (e) { reject(new Error('bad json')); }
        });
        req.on('error', reject);
    });
}
function cleanWorld(w, prev) {
    const out = prev ? prev : { todos: [], calendarEvents: {}, media: [], emergency: null };
    if (Array.isArray(w.todos)) {
        out.todos = w.todos.slice(0, 200).map((t, i) => ({
            id: (t && t.id != null) ? t.id : Date.now() + i,
            text: String((t && t.text) || '').slice(0, 200),
            assignee: String((t && t.assignee) || '').slice(0, 60),
            completed: !!(t && t.completed)
        })).filter(t => t.text.length > 0);
    }
    if (w.calendarEvents && typeof w.calendarEvents === 'object' && !Array.isArray(w.calendarEvents)) {
        const cal = {};
        Object.keys(w.calendarEvents).slice(0, 370).forEach(k => {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(k)) return;
            const arr = w.calendarEvents[k];
            if (!Array.isArray(arr)) return;
            const items = arr.map(t => String(t).slice(0, 160)).filter(Boolean).slice(0, 40);
            if (items.length) cal[k] = items;
        });
        out.calendarEvents = cal;
    }
    if (Array.isArray(w.media)) {
        out.media = w.media.slice(0, 300).map((m, i) => {
            if (!m) return null;
            const kind = m.kind === 'image' ? 'image' : 'title';
            const rec = {
                id: String(m.id || ('m' + Date.now() + i)),
                kind: kind,
                title: String(m.title || '').slice(0, 120),
                rating: Math.max(0, Math.min(5, Math.round(Number(m.rating) || 0)))
            };
            if (kind === 'image' && typeof m.url === 'string' && /^\/uploads\/[A-Za-z0-9_.-]+$/.test(m.url)) rec.url = m.url;
            return rec;
        }).filter(m => m && m.title);
    }
    if (w.emergency === null) out.emergency = null;
    else if (w.emergency && typeof w.emergency === 'object') {
        out.emergency = {
            text: String(w.emergency.text || '').slice(0, 200),
            assignee: String(w.emergency.assignee || '').slice(0, 60),
            at: String(w.emergency.at || '').slice(0, 40)
        };
    }
    return out;
}

// ---------------- static files ----------------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.ico': 'image/x-icon' };
function serveFile(res, file, cache) {
    fs.readFile(file, (err, buf) => {
        if (err) { res.writeHead(404); res.end('not found'); return; }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': cache || 'no-cache' });
        res.end(buf);
    });
}

// ---------------- api ----------------
const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://localhost');
    const p = u.pathname;
    try {
        if (p.startsWith('/api/')) {
            const now = Date.now();
            if (req.method === 'POST' && p === '/api/register') {
                const b = await readBody(req);
                const name = String(b.name || '').trim();
                if (!/^[A-Za-z0-9 _.-]{2,18}$/.test(name)) return send(res, 400, { error: 'Name must be 2-18 letters, digits, space, _ . or -' });
                if (db.users.some(x => x.name.toLowerCase() === name.toLowerCase())) return send(res, 409, { error: 'That name is already taken' });
                if (String(b.password || '').length < 4) return send(res, 400, { error: 'Password needs at least 4 characters' });
                const salt = crypto.randomBytes(16).toString('hex');
                const user = {
                    id: newId(), name: name, salt: salt, hash: hashPass(b.password, salt),
                    avatar: String(b.avatar || 'crimson-bot').slice(0, 30),
                    createdAt: now, roomTime: {}, x: 27, y: 31, room: null, status: 'active', lastSeen: now, lastPresence: now,
                    bed: db.nextBed++
                };
                db.users.push(user);
                const token = newToken();
                db.sessions[token] = user.id;
                saveDb();
                return send(res, 200, { user: publicUser(user, now), world: db.world, users: db.users.map(x => publicUser(x, now)) },
                    { 'Set-Cookie': 'sid=' + token + '; HttpOnly; Path=/; SameSite=Lax; Max-Age=2592000' });
            }
            if (req.method === 'POST' && p === '/api/login') {
                const b = await readBody(req);
                const name = String(b.name || '').trim().toLowerCase();
                const user = db.users.find(x => x.name.toLowerCase() === name);
                if (!user || hashPass(b.password, user.salt) !== user.hash) return send(res, 401, { error: 'Wrong name or password' });
                user.status = 'active';
                user.lastSeen = now;
                user.lastPresence = now;
                const token = newToken();
                db.sessions[token] = user.id;
                saveDb();
                return send(res, 200, { user: publicUser(user, now), world: db.world, users: db.users.map(x => publicUser(x, now)) },
                    { 'Set-Cookie': 'sid=' + token + '; HttpOnly; Path=/; SameSite=Lax; Max-Age=2592000' });
            }
            if (req.method === 'POST' && p === '/api/logout') {
                const c = parseCookies(req);
                const me = authUser(req);
                if (c.sid) { delete db.sessions[c.sid]; }
                if (me) { me.status = 'offline'; me.lastSeen = 0; me.room = null; me.act = null; }
                saveDb();
                return send(res, 200, { ok: true }, { 'Set-Cookie': 'sid=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0' });
            }
            if (req.method === 'GET' && p === '/api/me') {
                const me = authUser(req);
                if (!me) return send(res, 401, { error: 'Not logged in' });
                return send(res, 200, { user: publicUser(me, now), world: db.world, users: db.users.map(x => publicUser(x, now)) });
            }
            const me = authUser(req);
            if (!me) return send(res, 401, { error: 'Not logged in' });

            if (req.method === 'POST' && p === '/api/world') {
                const b = await readBody(req);
                db.world = cleanWorld(b, db.world);
                saveDb();
                return send(res, 200, { ok: true, world: db.world });
            }
            if (req.method === 'POST' && p === '/api/profile') {
                const b = await readBody(req);
                if (b.avatar != null) me.avatar = String(b.avatar).slice(0, 30);
                saveDb();
                return send(res, 200, { ok: true, user: publicUser(me, now) });
            }
            if (req.method === 'POST' && p === '/api/presence') {
                const b = await readBody(req);
                const prevSeen = me.lastPresence || now;
                const dt = Math.max(0, Math.min(6, (now - prevSeen) / 1000));
                const room = (typeof b.room === 'string' && b.room) ? b.room : null;
                const status = b.status === 'asleep' ? 'asleep' : 'active';
                if (status === 'active' && room && dt > 0) {
                    me.roomTime = me.roomTime || {};
                    me.roomTime[room] = (me.roomTime[room] || 0) + dt;
                }
                if (typeof b.x === 'number' && isFinite(b.x)) me.x = b.x;
                if (typeof b.y === 'number' && isFinite(b.y)) me.y = b.y;
                me.room = status === 'active' ? room : null;
                me.status = status;
                // ---- per-room seats: at most MAX_SEATS per room, first free seat goes to the next arrival ----
                if (status === 'active' && room && b.act && b.act.room === room) {
                    const taken = new Set();
                    db.users.forEach(o => {
                        if (o.id === me.id) return;
                        if (o.status === 'active' && now - (o.lastSeen || 0) <= ONLINE_MS && o.act && o.act.room === room) {
                            taken.add(o.act.seat);
                        }
                    });
                    let seat = Number.isInteger(b.act.seat) ? b.act.seat : -1;
                    if (seat < 0 || seat >= MAX_SEATS || taken.has(seat)) {
                        seat = -1;
                        for (let i = 0; i < MAX_SEATS; i++) { if (!taken.has(i)) { seat = i; break; } }
                    }
                    me.act = seat >= 0 ? { room: room, kind: String(b.act.kind || '').slice(0, 20), seat: seat } : null;
                } else {
                    me.act = null;
                }
                me.lastSeen = now;
                me.lastPresence = now;
                saveDb();
                return send(res, 200, { ok: true, act: me.act, users: db.users.map(x => publicUser(x, now)), messages: db.messages, you: publicUser(me, now) });
            }
            if (req.method === 'POST' && p === '/api/message') {
                const b = await readBody(req);
                const text = String(b.text || '').trim().slice(0, 240);
                const toName = String(b.to || '').trim().slice(0, 40);
                if (!text) return send(res, 400, { error: 'Empty message' });
                const target = db.users.find(x => x.name.toLowerCase() === toName.toLowerCase());
                if (!target) return send(res, 404, { error: 'No such user' });
                const msg = {
                    id: 'm' + now + crypto.randomBytes(3).toString('hex'),
                    from: me.id, fromName: me.name, to: target.id, toName: target.name,
                    text: text, at: now, read: false
                };
                db.messages.push(msg);
                // keep the log tiny: unread ones plus read ones for the last minute, capped
                db.messages = db.messages.filter(m => !m.read || (now - (m.at || 0)) < 60000).slice(-60);
                saveDb();
                return send(res, 200, { ok: true, message: msg, messages: db.messages });
            }
            if (req.method === 'POST' && p === '/api/message/read') {
                const b = await readBody(req);
                const m = db.messages.find(x => x.id === b.id);
                if (!m) return send(res, 404, { error: 'Message not found' });
                if (m.to !== me.id) return send(res, 403, { error: 'Only the mentioned user can mark it read' });
                m.read = true; m.readAt = now;
                saveDb();
                return send(res, 200, { ok: true, messages: db.messages });
            }
            if (req.method === 'POST' && p === '/api/upload') {
                const b = await readBody(req);
                const m = /^data:(image\/(png|jpe?g|gif|webp));base64,(.+)$/.exec(String(b.dataUrl || ''));
                if (!m) return send(res, 400, { error: 'Only png, jpg, gif or webp images are supported' });
                const ext = m[2] === 'jpeg' ? 'jpg' : m[2];
                const name = 'u' + Date.now() + '_' + crypto.randomBytes(3).toString('hex') + '.' + ext;
                fs.writeFileSync(path.join(UPLOAD_DIR, name), Buffer.from(m[3], 'base64'));
                return send(res, 200, { url: '/uploads/' + name });
            }
            return send(res, 404, { error: 'Unknown API' });
        }

        // static
        if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end(); return; }
        if (p === '/' || p === '/index.html') return serveFile(res, path.join(ROOT, 'index.html'));
        if (p === '/app.js' || p === '/auth.js' || p === '/style.css') return serveFile(res, path.join(ROOT, p.slice(1)));
        if (p.startsWith('/uploads/')) {
            const name = path.basename(p);
            if (!/^[A-Za-z0-9_.-]+$/.test(name)) { res.writeHead(400); res.end(); return; }
            return serveFile(res, path.join(UPLOAD_DIR, name), 'public, max-age=86400');
        }
        res.writeHead(404); res.end('not found');
    } catch (e) {
        send(res, 500, { error: String(e && e.message || e) });
    }
});

function lanAddresses() {
    const out = [];
    const nets = require('os').networkInterfaces();
    Object.keys(nets).forEach(name => {
        (nets[name] || []).forEach(n => {
            if (n.family === 'IPv4' && !n.internal) out.push(n.address);
        });
    });
    return out;
}

server.on('error', (e) => {
    if (e && e.code === 'EADDRINUSE') {
        console.error('Port ' + PORT + ' is already in use - the app may already be running.');
        process.exit(1);
    }
    throw e;
});

server.listen(PORT, '0.0.0.0', () => {
    console.log('MYSTIC FALLS web app is live');
    console.log('  this computer : http://localhost:' + PORT);
    lanAddresses().forEach(ip => {
        console.log('  your network  : http://' + ip + ':' + PORT);
    });
    console.log('  (everyone on the same Wi-Fi/LAN can open the network address)');
});
