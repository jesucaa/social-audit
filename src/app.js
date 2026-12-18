/**
 * app.js — Interfaz gráfica local. Se corre con `npm run app`.
 *
 * Abre http://127.0.0.1:4545 en tu navegador. La página (app.html) no
 * hace nada por su cuenta: le pide a este servidor que ejecute los
 * mismos scripts de siempre (session.js, fetch-unfollowers.js y
 * unfollow.js) y lee su salida para mostrar el progreso. Así la lógica
 * sigue en un solo lugar y la terminal funciona igual que antes.
 *
 * Lo que automatiza la app:
 *   - Conectar: abre la ventana de login y, al cerrarla, actualiza listas.
 *   - Actualizar: corre fetch sin ventana visible (--headless).
 *   - Dejar de seguir: tandas de BATCH_SIZE cuentas con REST_MS de
 *     descanso entre tandas, y al final vuelve a actualizar las listas.
 *
 * Seguridad: solo escucha en 127.0.0.1, rechaza peticiones con otro Host
 * (evita "DNS rebinding") y las acciones exigen un encabezado propio que
 * otra página web no puede mandar sin permiso, así que ningún sitio que
 * visites puede ordenar unfollows a tu espalda.
 */

import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// lib.js resuelve data/ desde la carpeta actual: primero nos paramos en
// la raíz del proyecto y después lo importamos.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);
const { chunk, dataPath, isUsername, parseUnfollowLine, sleep, userDataDir } = await import('./lib.js');

const PORT = 4545;
const BATCH_SIZE = 15;
const REST_MS = 5 * 60 * 1000;
const HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);

/** Trabajo en curso (o el último terminado). La página lo consulta cada segundo. */
let job = null;
let child = null;

/** Ejecuta un script del proyecto y avisa cada renglón que imprime. */
function run(script, args, onLine = () => {}) {
    return new Promise((resolve) => {
        const lines = [];
        child = spawn(process.execPath, [script, ...args], { cwd: root });
        for (const stream of [child.stdout, child.stderr]) {
            let rest = '';
            stream.setEncoding('utf8');
            stream.on('data', (text) => {
                const parts = (rest + text).split(/\r?\n/);
                rest = parts.pop();
                for (const line of parts) {
                    console.log(`  ${line}`); // copia en la terminal, para diagnosticar
                    lines.push(line);
                    onLine(line);
                }
            });
        }
        child.on('close', (code) => {
            child = null;
            resolve({ code, lines });
        });
    });
}

/** El último renglón con "Error", sin el prefijo del script, para mostrarlo. */
const lastError = (lines) =>
    (lines.filter((l) => /error/i.test(l)).pop() ?? 'El proceso terminó con un error.').replace(/^Error en \S+: /, '');

async function refresh() {
    job.step = 'fetch';
    const { code, lines } = await run('src/fetch-unfollowers.js', ['--headless']);
    if (code !== 0 && !job.stopped) job.error = lastError(lines);
}

async function connect() {
    job.step = 'login';
    await run('src/session.js', []);
    if (!job.stopped) await refresh();
}

async function unfollow(users) {
    const batches = chunk(users, BATCH_SIZE);
    Object.assign(job, { total: users.length, done: [], failed: [], batches: batches.length, batch: 0 });
    for (const [i, batch] of batches.entries()) {
        job.step = 'unfollow';
        job.batch = i + 1;
        const { code, lines } = await run('src/unfollow.js', ['--users', batch.join(','), '--headless'], (line) => {
            const r = parseUnfollowLine(line);
            if (!r) return;
            if (r.ok) job.done.push(r.username);
            else job.failed.push({ username: r.username, error: r.error });
        });
        if (job.stopped) break;
        // Error de todo el lote (ej. sesión caducada o lista vieja): no seguir.
        const expired = lines.some((l) => l.includes('Sesión caducada'));
        if (code !== 0 || expired) {
            job.error = expired ? 'Sesión caducada' : lastError(lines);
            break;
        }
        if (i < batches.length - 1) {
            job.step = 'rest';
            job.restUntil = Date.now() + REST_MS;
            while (Date.now() < job.restUntil && !job.stopped) await sleep(500);
            job.restUntil = null;
            if (job.stopped) break;
        }
    }
    // Siempre se refresca al final, también si se detuvo: así la lista
    // muestra lo que de verdad quedó en Instagram.
    if (job.done.length > 0 && !job.error) {
        const stopped = job.stopped;
        job.stopped = false;
        await refresh();
        job.stopped ||= stopped;
    }
}

/** Arranca un trabajo si no hay otro corriendo. */
function start(kind, fn) {
    if (job && !job.finished) return false;
    job = { kind, step: null, error: null, stopped: false, finished: false, startedAt: Date.now() };
    fn()
        .catch((err) => (job.error = err.message))
        .finally(() => {
            job.finished = true;
            job.step = null;
        });
    return true;
}

async function state() {
    const connected = await fs.readdir(userDataDir).then((f) => f.length > 0, () => false);
    const data = await fs.readFile(dataPath, 'utf8').then(JSON.parse, () => null);
    return { connected, data, job, settings: { batchSize: BATCH_SIZE, restMs: REST_MS } };
}

const send = (res, status, body, type = 'application/json; charset=utf-8') => {
    res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
    res.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
};

async function readBody(req) {
    let text = '';
    for await (const part of req) {
        text += part;
        if (text.length > 1e6) throw new Error('Petición demasiado grande.');
    }
    return text ? JSON.parse(text) : {};
}

const server = http.createServer(async (req, res) => {
    try {
        if (!HOSTS.has(req.headers.host)) return send(res, 403, { error: 'Host no permitido.' });
        const url = new URL(req.url, `http://${req.headers.host}`);

        if (req.method === 'GET' && url.pathname === '/') {
            return send(res, 200, await fs.readFile(path.join(root, 'src/app.html'), 'utf8'), 'text/html; charset=utf-8');
        }
        if (req.method === 'GET' && url.pathname === '/app.css') {
            return send(res, 200, await fs.readFile(path.join(root, 'src/app.css'), 'utf8'), 'text/css; charset=utf-8');
        }
        if (req.method === 'GET' && url.pathname === '/api/state') return send(res, 200, await state());

        if (req.method !== 'POST' || req.headers['x-social-audit'] !== '1') return send(res, 404, { error: 'No encontrado.' });

        if (url.pathname === '/api/stop') {
            if (job && !job.finished) {
                job.stopped = true;
                child?.kill();
            }
            return send(res, 200, { ok: true });
        }

        let ok;
        if (url.pathname === '/api/connect') ok = start('connect', connect);
        else if (url.pathname === '/api/refresh') ok = start('refresh', refresh);
        else if (url.pathname === '/api/unfollow') {
            const { users } = await readBody(req);
            if (!Array.isArray(users) || users.length === 0 || !users.every(isUsername)) {
                return send(res, 400, { error: 'Lista de usuarios no válida.' });
            }
            ok = start('unfollow', () => unfollow([...new Set(users)]));
        } else return send(res, 404, { error: 'No encontrado.' });

        return ok ? send(res, 202, { ok: true }) : send(res, 409, { error: 'Ya hay un proceso en curso.' });
    } catch (err) {
        send(res, 500, { error: err.message });
    }
});

server.on('error', (err) => {
    console.error(
        err.code === 'EADDRINUSE'
            ? `El puerto ${PORT} está ocupado: ¿ya tienes la app abierta? Visita http://127.0.0.1:${PORT}`
            : `Error en app.js: ${err.message}`
    );
    process.exit(1);
});

server.listen(PORT, '127.0.0.1', () => {
    const url = `http://127.0.0.1:${PORT}`;
    console.log(`Social Audit listo en ${url} (Ctrl+C para cerrar)`);
    if (process.argv.includes('--no-open')) return;
    // Abre el navegador predeterminado del sistema.
    const [cmd, args] =
        process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : [process.platform === 'darwin' ? 'open' : 'xdg-open', [url]];
    spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
});

// Al cerrar con Ctrl+C, no dejar un Chromium huérfano.
process.on('SIGINT', () => {
    child?.kill();
    process.exit(0);
});
