# Product

<!-- impeccable:product-schema 1 -->

## Platform

web (interfaz local servida por `src/app.js` en 127.0.0.1)

## Users

Una persona que usa Instagram a diario y quiere saber quién no la sigue de vuelta y limpiar su lista sin usar la terminal ni recordar banderas.

## Purpose

Leer seguidores y seguidos con la sesión local del usuario, compararlos y dejar de seguir de forma automática y segura, sin servidores de terceros.

## Decisions (confirmadas con el usuario)

- Selección por defecto: ninguna cuenta marcada; el usuario elige a quién dejar de seguir.
- Ritmo moderado: tandas de 30 cuentas con 2 minutos de descanso entre tandas.
- Navegador oculto (`--headless`) durante el proceso; si la sesión expira, la app ofrece reconectar.
- La lista se actualiza sola al terminar una limpieza y al abrir la app si tiene más de un día.

## Constraints

- La lógica vive en los scripts de terminal (`session.js`, `fetch-unfollowers.js`, `unfollow.js`); la app solo los ejecuta.
- Nada se sube a la nube: `data/` está en `.gitignore`.
- Toda acción que deja de seguir requiere confirmación explícita y se puede detener.
