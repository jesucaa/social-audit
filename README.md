# Social Audit

> Herramienta en Node.js y Playwright para consultar seguidores y seguidos de Instagram y gestionar acciones de dejar de seguir desde una sesión persistente local.

---

## Instalación

1. Clona o descarga el repositorio y entra a la carpeta del proyecto:

```bash
git clone <url-del-repositorio>
cd social-audit
```

2. Instala las dependencias de Node.js (incluyendo Playwright):

```bash
npm install
```

3. Instala el navegador Chromium requerido por Playwright (si aún no está instalado en el sistema):

```bash
npx playwright install chromium
```

4. Crea la carpeta local de datos y sesión si aún no existe:

```bash
mkdir -p data/user-data
```

> Nota: toda la carpeta `data/` (incluyendo `data/user-data/` y `data/instagram_unfollowers.json`) se genera de forma local y está ignorada por completo en `.gitignore` para no exponer sesiones ni listas personales ni causar conflictos en el repositorio.

---

## La forma fácil: la app

```bash
npm run app
```

Se abre tu navegador en `http://127.0.0.1:4545` con una interfaz que hace todo con botones:

1. **Conectar Instagram**: abre la ventana de login; al cerrarla, la app lee tus listas sola.
2. **Revisa la lista**: nadie viene marcado por defecto: marca solo a quien quieras dejar de seguir, o busca por nombre.
3. **Dejar de seguir**: confirma y la app trabaja en tandas de 15 con 5 minutos de descanso entre tandas, en segundo plano. Puedes detenerla en cualquier momento.
4. Al terminar, la lista se actualiza sola. Si tiene más de un día, también se actualiza al abrir la app.

Todo corre en tu computadora: el servidor solo acepta conexiones de `127.0.0.1`. Por dentro usa los mismos scripts de abajo, así que la terminal sigue funcionando igual. El tamaño de tanda y el descanso están al inicio de `src/app.js` (`BATCH_SIZE`, `REST_MS`).

**¿Es seguro iniciar sesión?** Sí. La ventana de login es la página oficial de Instagram abierta en un Chromium local: escribes tu contraseña directamente en Instagram, y este proyecto nunca la recibe, la lee ni la guarda. Lo único que queda en tu computadora es la cookie de sesión que Instagram deja en `data/user-data/` (carpeta ignorada por git), igual que cuando inicias sesión en tu navegador normal. Nadie se queda con tus credenciales: no hay servidores de terceros, el código es abierto y puedes auditarlo, y si borras la carpeta `data/` la sesión desaparece por completo.

---

## Flujo completo, paso a paso (terminal)

### 1. Iniciar y guardar sesión

Ejecuta el script de sesión para abrir Chromium con un perfil persistente (`data/user-data/`):

```bash
npm run session
```

Inicia sesión manualmente en Instagram (incluyendo el código de verificación en dos pasos si lo solicita) y cierra la ventana al terminar. La sesión queda guardada para las siguientes ejecuciones. Solo hay que repetirlo si la sesión caduca.

### 2. Extraer o refrescar las listas de usuarios

Para generar o actualizar `data/instagram_unfollowers.json` con la información más reciente de tu cuenta:

```bash
npm run fetch
```

Al terminar imprime cuántas cuentas sigues y cuántas no te siguen de vuelta. Vuelve a ejecutar este comando después de realizar limpiezas o cada vez que quieras refrescar tus listas de seguidores, seguidos y no-seguidores.

### 3. Ver quiénes no te siguen de vuelta

Antes de dejar de seguir a nadie, mira la lista con nombres. `--list` solo imprime la lista: no abre el navegador y no deja de seguir a nadie.

```bash
# Solo quienes no te siguen de vuelta
npm run unfollow -- --only-non-followers --list

# Todas las cuentas que sigues, marcando si te siguen o no
npm run unfollow -- --list
```

Cada renglón muestra el usuario, su nombre, si es cuenta verificada o privada, y si te sigue o no. Con esa lista decides a quién quieres dejar de seguir en el siguiente paso.

### 4. Simular con `--dry-run`

`--dry-run` imprime la cola que se procesaría, sin abrir el navegador y sin dejar de seguir a nadie. Úsalo siempre antes del proceso real para confirmar que la cola es la que esperas.

```bash
# Simular dejar de seguir a cuentas específicas, por nombre.
# Con --users da igual si dejas espacio después de la coma o no:
npm run unfollow -- --users ana,beto --dry-run
npm run unfollow -- --users ana, beto --dry-run

# Simular dejar de seguir a 15 cuentas que no te siguen
npm run unfollow -- --only-non-followers --limit 15 --dry-run

# Simular dejar de seguir a todos los que no te siguen (sin límite fijo)
npm run unfollow -- --only-non-followers --dry-run
```

### 5. Proceso real (sin `--dry-run`)

Una vez revisada la simulación, omite `--dry-run` para ejecutar la acción real en Instagram:

```bash
# Dejar de seguir solo a las cuentas que elegiste por nombre
# (con o sin espacio después de la coma, ambas formas funcionan)
npm run unfollow -- --users ana,beto
npm run unfollow -- --users ana, beto

# Lote moderado sobre cuentas que no te siguen (ej. 15 cuentas)
npm run unfollow -- --only-non-followers --limit 15

# Refrescar las listas tras el cambio
npm run fetch
```

> Recomendación: haz los procesos reales en lotes moderados (por ejemplo, de **15 a 30 cuentas por tanda**, dejando descansar unos minutos entre tandas) en lugar de vaciar listas grandes de golpe, para evitar límites o bloqueos temporales en tu cuenta.

---

## Banderas de `src/unfollow.js`

> Importante: el primer `--` después de `npm run unfollow` es obligatorio. Le dice a npm que todo lo que sigue es para el script y no para npm. Sin él, npm se queda con las banderas y el script recibe argumentos incompletos, por ejemplo `Argumento no reconocido: 15`.

* `--list`: solo imprime la lista de candidatos (con `--only-non-followers`, los que no te siguen) y termina. No abre navegador ni deja de seguir a nadie.
* `--users <lista>`: procesa solo los usuarios que nombres. Todas estas formas funcionan igual: `--users ana,beto`, `--users ana, beto` (con espacio después de la coma), `--users ana beto` (solo espacios) y `--users=ana,beto`. También acepta `@ana` y mayúsculas. La lista termina donde empieza la siguiente bandera, por ejemplo `--users ana, beto --dry-run`. Si un nombre no está entre los candidatos (error de dedo, o esa cuenta sí te sigue y usaste `--only-non-followers`), el script se detiene con error y no procesa a nadie, para que no dejes de seguir a medias sin darte cuenta.
* `--only-non-followers`: filtra únicamente a quienes no te siguen de vuelta; si no se indica, considera toda la lista cargada. Se puede combinar con `--users`, `--list`, `--limit` y `--dry-run`.
* `--limit <n>`: procesa como máximo `<n>` cuentas de la cola ya filtrada. Valida que sea un número entero mayor o igual a `0` y que no supere el total de cuentas que sigues (`following_count`); si se excede, lanza error.
* `--dry-run`: simula el proceso sin dejar de seguir a nadie y sin abrir el navegador.
* `--headless`: ejecuta el navegador **sin ventana visible**, en segundo plano. Sirve para `npm run fetch -- --headless` y para el proceso real de `unfollow`, una vez que la sesión ya está guardada con `npm run session`. No lo uses la primera vez ni cuando algo falle: sin ventana no puedes ver si Instagram pide iniciar sesión, un código de verificación o un captcha. Si algo sale mal en modo headless, repite el comando sin `--headless` para ver qué pasa en pantalla. Con `--list` y `--dry-run` no hace falta, porque no se abre navegador.

---

## Si algo falla en el proceso real

Si ves `No se encontró el botón "Siguiendo" en @usuario`, el mensaje ahora incluye los botones que sí se vieron en el perfil. Con eso se distingue la causa:

* Si entre los botones vistos está **"Seguir"**, lo más probable es que ya no sigues a esa cuenta (la lista guardada quedó vieja) o que la sesión guardada es de otra cuenta. Refresca con `npm run fetch` y, si hace falta, vuelve a iniciar sesión con `npm run session`.
* Si **no se vio ningún botón con texto** o faltan los botones del perfil, la página no cargó completa o Instagram pidió algo (login, código, captcha). Corre el comando sin `--headless` y mira la ventana.
* Si se ven botones pero **ninguno dice "Siguiendo" ni "Seguir"**, Instagram pudo cambiar su interfaz: los textos vistos en el error dicen cómo se llama ahora el botón y hay que ajustar las expresiones regulares al inicio de `src/unfollow.js`.

---

## Limpiar datos y cambiar de cuenta

Para borrar la sesión actual y los datos generados y dejar el proyecto listo para otra cuenta o persona:

```bash
rm -rf data
mkdir -p data/user-data
npm run session
npm run fetch
```

---

## Cómo está organizado el código

Todo el código está comentado en español, archivo por archivo y función por función. Este es el mapa para leerlo en orden:

| Archivo | Qué hace |
|---|---|
| `src/session.js` | Paso 1: abre Instagram visible para que inicies sesión a mano. La sesión queda guardada en `data/user-data/`. |
| `src/fetch-unfollowers.js` | Paso 2: con tu sesión, descarga seguidores y seguidos, los compara y guarda `data/instagram_unfollowers.json`. |
| `src/unfollow.js` | Paso 3: lee ese JSON y, según las banderas, lista (`--list`), simula (`--dry-run`) o deja de seguir de verdad haciendo los clics en cada perfil. |
| `src/app.js` + `src/app.html` | La app con interfaz (`npm run app`): servidor local que ejecuta los tres scripts anteriores en tandas y muestra el progreso. |
| `src/lib.js` | Lógica compartida y pura: comparar listas, interpretar banderas (`--users`, `--limit`, etc.), elegir usuarios por nombre y validar límites. No abre navegador, por eso se puede probar con `npm test`. |
| `src/browser.js` | La única forma de abrir Chromium en el proyecto, con el perfil persistente donde vive tu sesión. |
| `test/lib.test.js` | Pruebas de la lógica pura de `src/lib.js`. |

El flujo de datos es: Instagram → `fetch-unfollowers.js` → `data/instagram_unfollowers.json` → `unfollow.js`. Si te pierdes en un archivo, empieza por el comentario grande de arriba: explica qué hace, qué recibe y qué devuelve cada función.

---

## Pruebas

Las pruebas cubren la lógica pura del proyecto (comparar listas, deduplicar, interpretar banderas como `--users` y `--list`, elegir usuarios por nombre, validar límites y elegir la lista de candidatos). No abren navegador, no necesitan sesión y no tocan tu cuenta de Instagram, así que puedes correrlas cuando quieras:

```bash
npm test
```

La salida debe terminar con todos los tests en `pass` y ninguno en `fail`. Si agregas una función pura nueva en `src/lib.js`, agrega su prueba en `test/lib.test.js` con el mismo estilo (`test('...', () => { ... })` usando `node:assert/strict`) y vuelve a correr `npm test` antes de subir tus cambios.

---

## Licencia

ISC. El texto completo está en el archivo `LICENSE`.
