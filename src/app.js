// app.js — Servidor local de la interfaz gráfica. Se corre con `npm run app`.
// La página (app.html + app.css) le pide a este servidor que ejecute los
// scripts de siempre; la lógica sigue viviendo en ellos, no aquí.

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

// Puerto local de la app y ritmo de trabajo moderado: tandas de 30
// cuentas con 2 minutos de descanso. Más rápido dispara bloqueos
// temporales de Instagram; más lento hace eternas las listas grandes.
const PORT = 4545;
const BATCH_SIZE = 30;
const REST_MS = 2 * 60 * 1000;
const HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);

// job: trabajo en curso o el último terminado (la página lo consulta cada
// segundo). child: proceso hijo actual, para poder detenerlo.
let job = null;
let child = null;

// run(script, args, onLine): ejecuta un script del proyecto con Node, sin
// pasar por la terminal (spawn sin shell: los argumentos no se interpretan
// como comandos). Junta su salida y avisa cada renglón completo a onLine,
// que es como la interfaz se entera del progreso en vivo.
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

// lastError(lines): rescata el último renglón con "Error" de la salida de
// un script, sin el prefijo, para mostrarlo tal cual en la interfaz.
const lastError = (lines) =>
    (lines.filter((l) => /error/i.test(l)).pop() ?? 'El proceso terminó con un error.').replace(/^Error en \S+: /, '');

// refresh(): actualiza las listas corriendo fetch sin ventana visible.
async function refresh() {
    job.step = 'fetch';
    const { code, lines } = await run('src/fetch-unfollowers.js', ['--headless']);
    if (code !== 0 && !job.stopped) job.error = lastError(lines);
}

// connect(): abre la ventana de login y, al terminar, actualiza las listas.
async function connect() {
    job.step = 'login';
    await run('src/session.js', []);
    if (!job.stopped) await refresh();
}

// unfollow(users): deja de seguir en tandas con descanso entre ellas.
// Si un lote falla completo (sesión caducada, lista vieja), se detiene:
// seguir a ciegas solo empeoraría el problema.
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

// start(kind, fn): arranca un trabajo solo si no hay otro corriendo.
// Devuelve false si ya hay uno, y la ruta responde 409 en ese caso.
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

// state(): lo que la página necesita para pintarse: si hay sesión, la
// última lista guardada, el trabajo actual y los ajustes de ritmo.
async function state() {
    const connected = await fs.readdir(userDataDir).then((f) => f.length > 0, () => false);
    const data = await fs.readFile(dataPath, 'utf8').then(JSON.parse, () => null);
    return { connected, data, job, settings: { batchSize: BATCH_SIZE, restMs: REST_MS } };
}

// send(res, status, body, type): responde JSON (o texto si type lo dice)
// siempre sin caché, para que la página nunca vea datos viejos.
const send = (res, status, body, type = 'application/json; charset=utf-8') => {
    res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
    res.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
};

// readBody(req): lee el cuerpo JSON de una petición, con límite de tamaño
// para que nadie mande un cuerpo gigante al servidor local.
async function readBody(req) {
    let text = '';
    for await (const part of req) {
        text += part;
        if (text.length > 1e6) throw new Error('Petición demasiado grande.');
    }
    return text ? JSON.parse(text) : {};
}

// Servidor HTTP y sus rutas. Seguridad, en orden:
// 1) Solo acepta Host 127.0.0.1/localhost (evita DNS rebinding: que un
//    dominio externo apunte a tu máquina y le hable a la app).
// 2) Las acciones (POST) exigen el encabezado x-social-audit, que otra
//    página web no puede mandar sin permiso del navegador. Así ningún
//    sitio que visites puede ordenar unfollows a tu espalda.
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
        if (req.method === 'GET' && url.pathname === '/app-ui.js') {
            return send(res, 200, await fs.readFile(path.join(root, 'src/app-ui.js'), 'utf8'), 'text/javascript; charset=utf-8');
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

// Si el puerto está ocupado, lo más probable es que la app ya esté
// abierta en otra terminal: se avisa en vez de tronar con un error crudo.
server.on('error', (err) => {
    console.error(
        err.code === 'EADDRINUSE'
            ? `El puerto ${PORT} está ocupado: ¿ya tienes la app abierta? Visita http://127.0.0.1:${PORT}`
            : `Error en app.js: ${err.message}`
    );
    process.exit(1);
});

// Escucha solo en 127.0.0.1: nadie en tu red local puede entrar, solo
// tu propia computadora. Al arrancar abre el navegador del sistema.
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
