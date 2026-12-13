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

async function main() {
    // Sin headless: la ventana debe verse para que puedas loguearte y
    // resolver el código de dos pasos (2FA) si Instagram lo pide.
    const { context, page } = await launchContext();

    // domcontentloaded = esperar a que cargue el HTML, sin esperar a que
    // terminen de cargar todas las imágenes y anuncios de la página.
    await page.goto('https://www.instagram.com/', { waitUntil: 'domcontentloaded' });

    console.log('Inicia sesión manualmente y cierra la ventana al terminar.');

    // El script se queda esperando hasta que cierres la ventana del
    // navegador. timeout: 0 significa "sin límite de tiempo", para que
    // no se cancele mientras buscas tu código de verificación.
    await context.waitForEvent('close', { timeout: 0 });
}

// Si algo falla, se imprime el error completo y el proceso termina con
// código 1 (la forma estándar de decir "salió mal" en la terminal).
main().catch((err) => {
    console.error('Error en session.js:', err);
    process.exit(1);
});
