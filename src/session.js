/**
 * session.js — Paso 1 del flujo: iniciar sesión a mano, una sola vez.
 *
 * Se corre con `npm run session`. Abre Chromium visible en Instagram
 * para que TÚ escribas tu usuario, contraseña y código de verificación.
 * El script no ve ni guarda tu contraseña: la sesión queda guardada en
 * el perfil persistente (data/user-data/) y los demás scripts la
 * reutilizan. Solo hay que repetir este paso si la sesión caduca.
 */

import { launchContext } from './browser.js';
import { sleep } from './lib.js';

async function main() {
    // Sin headless: la ventana debe verse para que puedas loguearte y
    // resolver el código de dos pasos (2FA) si Instagram lo pide.
    const { context, page } = await launchContext();

    // domcontentloaded = esperar a que cargue el HTML, sin esperar a que
    // terminen de cargar todas las imágenes y anuncios de la página.
    await page.goto('https://www.instagram.com/', { waitUntil: 'domcontentloaded' });

    console.log('Inicia sesión en esta ventana. Se cerrará sola cuando entres (o ciérrala tú).');

    // Espera lo que pase primero: que cierres la ventana, o que aparezca
    // la cookie `sessionid` (señal de que el login terminó). timeout: 0 =
    // sin límite, para que no se cancele mientras buscas tu código 2FA.
    // Diagnóstico: imprime solo la ruta de cada página (sin parámetros),
    // para ver si Instagram pide verificación (/challenge/) o vuelve al login.
    page.on('framenavigated', (f) => {
        if (f === page.mainFrame()) console.log(`Página: ${new URL(f.url()).pathname}`);
    });

    let closed = false;
    let loggedIn = false;
    const closing = context.waitForEvent('close', { timeout: 0 }).then(() => (closed = true));
    while (!closed) {
        const cookies = await context.cookies('https://www.instagram.com').catch(() => []);
        if (cookies.some((c) => c.name === 'sessionid')) {
            loggedIn = true;
            console.log('Sesión iniciada y guardada.');
            await sleep(2000); // deja que Instagram termine de guardar cookies
            await context.close();
            break;
        }
        await Promise.race([closing, sleep(1000)]);
    }
    if (!loggedIn) console.log('Ventana cerrada sin sesión iniciada (no apareció la cookie sessionid).');
}

// Si algo falla, se imprime el error completo y el proceso termina con
// código 1 (la forma estándar de decir "salió mal" en la terminal).
main().catch((err) => {
    console.error('Error en session.js:', err);
    process.exit(1);
});
