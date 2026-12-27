// app-ui.js — Comportamiento de la interfaz en el navegador.
// Archivo separado: app.html guarda la estructura, app.css la
// presentación y este archivo la lógica de la página. No confundir
// con app.js, que es el servidor local que corre en tu computadora.
// app.js sirve este archivo en /app-ui.js junto a la página.

{
    // $: atajo para buscar elementos por id. esc: escapa texto antes de
    // meterlo en HTML, para que un nombre raro no rompa la página.
    const $ = (id) => document.getElementById(id);
    const esc = (s) =>
        String(s ?? '').replace(
            /[&<>"']/g,
            (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
        );
    // Iconos SVG en línea: sin archivos ni librerías externas.
    const ICON = {
        check: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/></svg>',
        alert: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v6M12 16.5v.5"/></svg>',
        x: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>',
        ver: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="m6 12 4 4 8-8"/></svg>',
        lock: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
    };

    // Estado de la página: S = último estado del servidor, sel = cuentas
    // marcadas, filter/q = filtro y búsqueda actuales. El resto son marcas
    // para no repetir trabajo en cada consulta (poll).
    let S = null,
        sel = new Set(),
        filter = 'non',
        q = '',
        seenFetch = null,
        seenJob = null,
        dismissed = null,
        autoTried = false,
        timer = null,
        listKey = '';

    // post(ruta, cuerpo): pide una acción al servidor local. El encabezado
    // x-social-audit es el que el servidor exige para aceptar acciones.
    const post = (p, body) =>
        fetch(p, {
            method: 'POST',
            headers: { 'x-social-audit': '1', 'content-type': 'application/json' },
            body: JSON.stringify(body || {}),
        }).then(poll);
    // running(): ¿hay un trabajo en curso? plural/ago/estimate: textos y
    // tiempos para humanos ("hace 5 min", cuánto tardará una limpieza).
    const running = () => S?.job && !S.job.finished;
    const plural = (n, one, many) => `${n.toLocaleString('es')} ${n === 1 ? one : many}`;
    function ago(iso) {
        const m = Math.round((Date.now() - new Date(iso)) / 6e4);
        if (m < 1) return 'hace un momento';
        if (m < 60) return `hace ${m} min`;
        const h = Math.round(m / 60);
        if (h < 24) return `hace ${h} h`;
        return `hace ${plural(Math.round(h / 24), 'día', 'días')}`;
    }
    function estimate(k) {
        const b = Math.ceil(k / S.settings.batchSize);
        const s = k * 9 + ((b - 1) * S.settings.restMs) / 1000;
        return { b, min: Math.max(1, Math.ceil(s / 60)) };
    }
    // hue/initials: color e iniciales del avatar de cada cuenta, generados
    // del nombre, sin descargar fotos de Instagram.
    const hue = (u) => [...u].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);
    const initials = (u) =>
        (u.full_name || u.username)
            .replace(/[^\p{L}\p{N} ]/gu, '')
            .trim()
            .split(/\s+/)
            .slice(0, 2)
            .map((w) => w[0])
            .join('')
            .toUpperCase() || '?';

    // poll(): pregunta el estado al servidor y repinta. Mientras un trabajo
    // corre, se repite cada segundo; así la barra y los textos avanzan solos.
    async function poll() {
        clearTimeout(timer);
        try {
            S = await fetch('/api/state').then((r) => r.json());
        } catch {
            return void (timer = setTimeout(poll, 3000));
        }
        const d = S.data;
        // Nada viene marcado por defecto: el usuario elige a quién dejar de seguir.
        if (d && d.fetched_at !== seenFetch) {
            seenFetch = d.fetched_at;
            sel = new Set();
        }
        // Actualiza solo: sin lista, o con lista de más de un día.
        if (!autoTried && S.connected && !running()) {
            autoTried = true;
            if (!d || Date.now() - new Date(d.fetched_at) > 864e5) return post('/api/refresh');
        }
        autoTried = true;
        render();
        if (running()) timer = setTimeout(poll, 1000);
    }

    // render(): pinta la pantalla según el estado: bienvenida la primera
    // vez, o la lista con su resumen en el uso diario.
    function render() {
        const d = S.data,
            j = S.job,
            run = running();
        // estado de la cuenta
        const st = $('status');
        st.querySelector('.dot').classList.toggle('on', S.connected);
        st.lastElementChild.textContent = S.connected ? 'Cuenta conectada' : 'Sin conectar';
        const rf = $('refresh');
        rf.hidden = !d;
        rf.disabled = run;
        rf.lastElementChild.textContent =
            run && j.step === 'fetch' ? 'Actualizando…' : 'Actualizar';

        // primera vez
        $('welcome').hidden = !!d;
        $('home').hidden = !d;
        if (!d) {
            const busy = run && (j.kind === 'connect' || j.kind === 'refresh');
            $('wait').hidden = !busy;
            $('connect').hidden = busy;
            if (busy) {
                const login = j.step === 'login';
                $('wait-t').textContent = login
                    ? 'Se abrió una ventana de Instagram'
                    : 'Leyendo tus seguidores y seguidos…';
                $('wait-d').textContent = login
                    ? 'Es un navegador aparte: tu sesión de Brave o Chrome no cuenta aquí. Inicia sesión dentro de esa ventana (con tu código si te lo pide); se cerrará sola al entrar.'
                    : 'Puede tardar unos minutos si sigues a muchas cuentas. No cierres esta pestaña.';
            }
            $('connect').textContent = S.connected ? 'Volver a conectar' : 'Conectar Instagram';
            renderBanner($('wait').parentNode);
            $('dock').hidden = true;
            return;
        }

        const non = d.unfollowers.length;
        $('headline').textContent = non
            ? `${plural(non, 'cuenta no te sigue', 'cuentas no te siguen')} de vuelta`
            : 'Todas las cuentas que sigues te siguen de vuelta';
        $('meta').textContent =
            `Sigues a ${d.following_count.toLocaleString('es')} · te siguen ${d.followers_count.toLocaleString('es')} · actualizado ${ago(d.fetched_at)}`;
        $('n-non').textContent = non.toLocaleString('es');
        $('n-all').textContent = d.following_count.toLocaleString('es');
        document
            .querySelectorAll('.seg button')
            .forEach((b) => b.setAttribute('aria-pressed', b.dataset.f === filter));
        renderBanner($('banner'));
        renderList();
        renderDock();
    }

    // visible(): cuentas que se muestran con el filtro y la búsqueda actuales.
    function visible() {
        const d = S.data,
            t = q.trim().toLowerCase().replace(/^@/, '');
        return (filter === 'non' ? d.unfollowers : d.following).filter(
            (u) =>
                !t ||
                u.username.toLowerCase().includes(t) ||
                (u.full_name || '').toLowerCase().includes(t),
        );
    }

    // rowState(): qué cuentas ya se dejaron de seguir y cuáles fallaron en
    // el trabajo actual, para pintar cada renglón con su etiqueta.
    function rowState() {
        const j = S.job;
        if (j?.kind !== 'unfollow') return { done: new Set(), fail: new Map() };
        return {
            done: new Set(j.done || []),
            fail: new Map((j.failed || []).map((f) => [f.username, f.error])),
        };
    }

    // renderList(): dibuja la lista de cuentas. Solo reconstruye el HTML si
    // algo cambió (listKey); si no, actualiza las casillas marcadas.
    function renderList() {
        const v = visible(),
            { done, fail } = rowState(),
            run = running();
        const key = [S.data.fetched_at, filter, q, done.size, fail.size, run].join('|');
        if (key !== listKey) {
            listKey = key;
            $('list').innerHTML = v.length
                ? v
                      .map((u) => {
                          const gone = done.has(u.username),
                              err = fail.get(u.username);
                          const tags = [
                              u.is_verified
                                  ? `<span class="tag v">${ICON.ver}Verificada</span>`
                                  : '',
                              u.is_private ? `<span class="tag">${ICON.lock}Privada</span>` : '',
                              filter === 'all'
                                  ? u.follows_viewer
                                      ? '<span class="tag ok">Te sigue</span>'
                                      : '<span class="tag">No te sigue</span>'
                                  : '',
                              gone ? '<span class="tag ok">Ya no la sigues</span>' : '',
                              err
                                  ? `<span class="tag err" title="${esc(err)}">No se pudo</span>`
                                  : '',
                          ].join('');
                          return `<li><label class="row${gone ? ' gone' : ''}"><input type="checkbox" data-u="${esc(u.username)}"${sel.has(u.username) ? ' checked' : ''}${gone || run ? ' disabled' : ''}><span class="av" style="--h:${hue(u.username)}">${esc(initials(u))}</span><span class="who"><b>${esc(u.full_name || u.username)}</b><span>@${esc(u.username)}</span></span><span class="tags">${tags}</span></label></li>`;
                      })
                      .join('')
                : `<li class="empty">${q ? `<b>Nadie coincide con “${esc(q)}”</b><span>Prueba con otra parte del nombre o del usuario.</span>` : `<b>Nada por limpiar</b><span>Todas las cuentas que sigues te siguen de vuelta.</span>`}</li>`;
        } else {
            document
                .querySelectorAll('#list input')
                .forEach((i) => (i.checked = sel.has(i.dataset.u)));
        }
        // botón marcar / desmarcar y nota de verificadas
        const any = v.some((u) => sel.has(u.username));
        $('toggle').textContent = any ? 'Desmarcar todas' : 'Marcar todas';
        $('toggle').disabled = run || !v.length;
        const ver = S.data.unfollowers.filter((u) => u.is_verified && !sel.has(u.username)).length;
        $('note').innerHTML =
            filter === 'non' && ver && !run
                ? `Hay ${plural(ver, 'cuenta verificada', 'cuentas verificadas')} en la lista (famosos y marcas, que rara vez siguen de vuelta). <button type="button" id="add-ver">Marcar verificadas</button>`
                : '';
    }

    // renderDock(): la barra inferior fija. Muestra cuántas cuentas van
    // marcadas, o el progreso con su barrita mientras algo trabaja:
    // dejando de seguir (avance real) o actualizando la lista (animada,
    // porque ahí no se sabe el porcentaje exacto).
    function renderDock() {
        const j = S.job,
            run = running(),
            k = sel.size;
        $('dock').hidden = false;
        const work = run && j.kind === 'unfollow';
        const fetching = run && !work; // actualizando la lista o conectando
        $('stop').hidden = !run;
        $('go').hidden = run;
        $('bar').hidden = !run;
        $('bar').classList.toggle('loading', fetching);
        if (fetching) {
            $('dock-t').textContent =
                j.step === 'login' ? 'Esperando que inicies sesión…' : 'Actualizando tu lista…';
            $('dock-d').textContent =
                j.step === 'login'
                    ? 'Entra a Instagram en la ventana que se abrió; se cierra sola al entrar.'
                    : 'Leyendo tus seguidores y seguidos. Puede tardar unos minutos.';
            return;
        }
        if (work) {
            const n = (j.done?.length || 0) + (j.failed?.length || 0);
            $('bar-i').style.transform = `scaleX(${j.total ? n / j.total : 0})`;
            if (j.step === 'rest') {
                const s = Math.max(0, Math.round((j.restUntil - Date.now()) / 1000));
                $('dock-t').textContent =
                    `Descanso para cuidar tu cuenta · ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
                $('dock-d').textContent =
                    `Van ${n} de ${j.total}. Después sigue la tanda ${j.batch + 1} de ${j.batches}.`;
            } else if (j.step === 'fetch') {
                $('dock-t').textContent = 'Actualizando tu lista…';
                $('dock-d').textContent =
                    `Dejaste de seguir a ${plural(j.done.length, 'cuenta', 'cuentas')}.`;
            } else {
                $('dock-t').textContent = `Dejando de seguir · ${n} de ${j.total}`;
                $('dock-d').textContent =
                    j.batches > 1
                        ? `Tanda ${j.batch} de ${j.batches}. Puedes seguir usando la computadora; deja esta pestaña abierta.`
                        : 'Puedes seguir usando la computadora; deja esta pestaña abierta.';
            }
            return;
        }
        if (k) {
            const e = estimate(k);
            $('dock-t').textContent = plural(k, 'cuenta seleccionada', 'cuentas seleccionadas');
            $('dock-d').textContent =
                `Unos ${e.min} min${e.b > 1 ? ` en ${e.b} tandas con descansos` : ''}`;
        } else {
            $('dock-t').textContent = 'Ninguna cuenta seleccionada';
            $('dock-d').textContent = 'Marca las cuentas que quieres dejar de seguir.';
        }
        $('go').textContent = k ? `Dejar de seguir a ${k.toLocaleString('es')}` : 'Dejar de seguir';
        $('go').disabled = !k || run;
    }

    // friendly(mensaje): traduce errores técnicos frecuentes a algo accionable.
    const friendly = (m) =>
        /playwright|Executable doesn't exist|ERR_MODULE_NOT_FOUND/i.test(m)
            ? 'Faltan las dependencias. En la carpeta del proyecto corre <code>npm install</code> y luego <code>npx playwright install chromium</code>.'
            : /429/.test(m)
              ? 'Instagram pidió una pausa. Espera un rato y vuelve a intentarlo.'
              : esc(m);

    // renderBanner(host): aviso de resultado al terminar un trabajo
    // (listo, detenido, sesión expirada...), con botón de reintento si aplica.
    function renderBanner(host) {
        const j = S.job;
        if (!j || !j.finished || dismissed === j.startedAt) {
            host.id === 'banner' && (host.innerHTML = '');
            return;
        }
        let ok = true,
            title = '',
            body = '',
            act = '';
        const expired = /Sesión caducada|cookies de sesión/i.test(j.error || '');
        if (expired) {
            ok = false;
            title = S.data
                ? 'Tu sesión de Instagram expiró'
                : 'Todavía no iniciaste sesión en la ventana de la app';
            body = S.data
                ? 'Vuelve a conectar tu cuenta para continuar. Solo toma un momento.'
                : 'La app usa un navegador propio, separado de Brave y Chrome, así que tu sesión de esos navegadores no sirve. Pulsa el botón y entra a Instagram dentro de la ventana que se abre.';
            act = '<button class="btn primary" data-a="connect">Volver a conectar</button>';
        } else if (j.kind === 'unfollow') {
            const n = j.done.length,
                f = j.failed.length;
            if (j.error) {
                ok = false;
                title = n
                    ? `Dejaste de seguir a ${plural(n, 'cuenta', 'cuentas')}, pero el proceso se detuvo`
                    : 'No se pudo completar';
                body = friendly(j.error);
            } else {
                title = j.stopped
                    ? `Detenido: dejaste de seguir a ${n} de ${j.total}`
                    : `Listo: dejaste de seguir a ${plural(n, 'cuenta', 'cuentas')}`;
                body = f
                    ? `${plural(f, 'cuenta no se pudo', 'cuentas no se pudieron')} procesar.`
                    : 'Tu lista ya está actualizada.';
                ok = !f || n > 0;
            }
            if (f)
                body += `<details><summary>Ver detalles</summary>${j.failed.map((x) => `@${esc(x.username)}: ${esc(x.error)}`).join('<br>')}</details>`;
        } else if (j.error && !j.stopped) {
            ok = false;
            title = 'No pudimos leer tus listas';
            body = friendly(j.error);
            act = '<button class="btn" data-a="refresh">Reintentar</button>';
        } else if (j.kind === 'refresh' || j.kind === 'connect') {
            if (!S.data) return void (host.id === 'banner' && (host.innerHTML = ''));
            title = 'Lista actualizada';
            body = 'Ya puedes revisar quién no te sigue de vuelta.';
        }
        const html = `<div class="banner${ok ? '' : ' err'}" role="status">${ok ? ICON.check : ICON.alert}<div class="txt"><b>${title}</b><span class="mute">${body}</span></div><div class="acts">${act}<button class="btn ghost" data-a="dismiss" aria-label="Cerrar aviso">${ICON.x}</button></div></div>`;
        if (host.id === 'banner') host.innerHTML = html;
        else {
            host.querySelector('.banner')?.remove();
            host.insertAdjacentHTML('afterbegin', html);
        }
    }

    // Eventos: clics de botones, búsqueda, marcar/desmarcar y confirmación.
    // Nada se ejecuta sin pasar por el diálogo de confirmación.
    document.addEventListener('click', (e) => {
        const a = e.target.closest('[data-a]')?.dataset.a;
        if (a === 'dismiss') {
            dismissed = S.job.startedAt;
            e.target.closest('.banner').remove();
        }
        if (a === 'connect') post('/api/connect');
        if (a === 'refresh') post('/api/refresh');
        if (e.target.id === 'add-ver') {
            S.data.unfollowers.filter((u) => u.is_verified).forEach((u) => sel.add(u.username));
            renderList();
            renderDock();
        }
    });
    $('connect').onclick = () => post('/api/connect');
    $('refresh').onclick = () => post('/api/refresh');
    $('stop').onclick = () => post('/api/stop');
    document.querySelector('.seg').onclick = (e) => {
        const b = e.target.closest('button');
        if (b) {
            filter = b.dataset.f;
            render();
        }
    };
    $('q').oninput = (e) => {
        q = e.target.value;
        renderList();
    };
    $('list').onchange = (e) => {
        const u = e.target.dataset.u;
        if (!u) return;
        e.target.checked ? sel.add(u) : sel.delete(u);
        renderList();
        renderDock();
    };
    $('toggle').onclick = () => {
        const v = visible(),
            any = v.some((u) => sel.has(u.username));
        v.forEach((u) => (any ? sel.delete(u.username) : sel.add(u.username)));
        renderList();
        renderDock();
    };
    $('go').onclick = () => {
        const k = sel.size,
            e = estimate(k),
            bs = S.settings.batchSize,
            rest = S.settings.restMs / 6e4;
        $('c-t').textContent = `¿Dejar de seguir a ${plural(k, 'cuenta', 'cuentas')}?`;
        $('c-list').innerHTML = [
            e.b > 1
                ? `Se hará en ${e.b} tandas de hasta ${bs}, con ${rest} min de descanso entre ellas.`
                : 'Se hará de una vez, con pausas cortas entre cada cuenta.',
            `Tardará unos ${e.min} min. Puedes detenerlo cuando quieras.`,
            'Al terminar, tu lista se actualiza sola.',
        ]
            .map((t) => `<li>${t}</li>`)
            .join('');
        $('c-ok').textContent = `Dejar de seguir a ${k.toLocaleString('es')}`;
        $('confirm').showModal();
    };
    $('confirm').onclose = () => {
        if ($('confirm').returnValue === 'ok') post('/api/unfollow', { users: [...sel] });
    };
    addEventListener('focus', () => !running() && poll());
    poll();
}
