import { launchContext } from './browser.js';

// Abre Instagram con la sesión guardada y espera a que tú cierres la ventana.
async function main() {
    const { context, page } = await launchContext();

    await page.goto('https://www.instagram.com/', {
        waitUntil: 'domcontentloaded',
    });

    console.log('Instagram abierto. Cierra la ventana para terminar.');

    // Sin límite de tiempo: el script vive hasta que cierres Chromium.
    await context.waitForEvent('close', { timeout: 0 });
}

main().catch((error) => {
    console.error('No se pudo abrir Instagram:', error);
    process.exitCode = 1;
});