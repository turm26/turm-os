# Turm OS

La oficina central privada de Turm. Guarda lo que Turm sabe y acuerda con cada cliente, y desde acá salen las tareas que el equipo hace en el Tablero.

- **Es privado.** Solo entran las personas a las que el propietario les da acceso. Tener cuenta en el Tablero no da acceso a Turm OS.
- **No toca el Tablero.** Es otra app, con su propia base de datos. Por ahora le entrega las tareas a mano: se copian y se marcan como cargadas. La conexión automática es un paso posterior y necesita aprobación.

## Qué hace la versión 0.1

| Sección | Para qué |
|---|---|
| **Clientes** | Un cliente es la empresa que paga. Su ficha guarda los dominios de correo, el contacto, las notas, las decisiones acordadas, las tareas y el historial. |
| **Marcas** | Lo que el equipo trabaja de cada cliente. Cada marca se vincula con su proyecto del Tablero por la clave (por ejemplo `HOG`) y define quién se ocupa de cada servicio (Google Ads, Meta Ads, SEO, etc.). |
| **Captura** | Se pegan las notas de una reunión o un mail. La IA propone tareas y decisiones, con cliente, marca, servicio, responsable y fecha. Nada se crea sin aprobación. |
| **Reuniones** | Anotador para reuniones presenciales: se elige cliente y marca y se escribe libre, estilo Notion (`## ` título, `- ` viñeta, `[] ` casilla), con guardado automático. «Procesar con IA» manda la nota a la Captura; la nota completa queda en la ficha del cliente con fecha y participantes. Sin grabación. |
| **Para el Tablero** | Las tareas aprobadas, agrupadas por responsable, con el texto listo para copiar al proyecto del Tablero. |
| **Equipo** | Las personas que pueden quedar a cargo de una tarea. No necesitan entrar a Turm OS. |
| **Accesos** y **Registro de cambios** | Solo para el propietario: quién entra, y quién hizo qué y cuándo. |

### Cómo se elige el cliente, la marca y el responsable

1. **Cliente.** Si se eligió al cargar el texto, se usa ese. Si no, se busca por el dominio del remitente (los dominios de la ficha). Si tampoco, lo propone la IA.
2. **Marca.** Si el cliente tiene una sola marca, se usa esa. Si tiene varias, la propone la IA y se puede cambiar.
3. **Responsable.** Si el texto nombra a alguien, se usa esa persona. Si no, se toma quien tiene asignado ese servicio en esa marca.

Para aprobar una tarea hacen falta cliente, marca y responsable. Para aprobar una decisión alcanza con el cliente.

## IA y privacidad

- El modelo es Claude Haiku 5.5 (USD 0,10 por millón de tokens de entrada y USD 0,50 de salida). La página de Captura muestra el uso del mes.
- Solo el proceso `worker` tiene la clave `ANTHROPIC_API_KEY`. La app web no la ve.
- Antes de mandar el texto se tapan contraseñas, claves, tokens y números de tarjeta.
- La IA recibe claves cortas (C1, C1M2, P3), no los identificadores internos. Todo lo que devuelve se vuelve a verificar contra la base.
- Por defecto, la API de Anthropic no guarda el contenido de los pedidos ni lo usa para entrenar.

## Instalar en el servidor

Requisito: Docker con el plugin Compose.

```sh
./scripts/start.sh            # la primera vez crea .env con una contraseña aleatoria
docker compose exec app node dist/admin.mjs crear-propietario <correo> <nombre>
```

En `.env` hay que completar `APP_URL` con la dirección pública y `ANTHROPIC_API_KEY` con una clave propia de Turm OS. Sin clave, los textos quedan esperando y no se procesan.

La app escucha en `127.0.0.1:3100`. Para publicarla con HTTPS hace falta un proxy delante (por ejemplo Caddy) con su propio subdominio. Eso se decide al desplegar.

### Copias de seguridad

- El servicio `backup` hace un `pg_dump` diario en `data/backups/turmos-*.dump` y conserva 14 días.
- Para restaurar: `./scripts/restore.sh data/backups/turmos-AAAAMMDD-HHMMSS.dump`. Antes de pisar nada guarda otra copia.
- Si la contraseña de alguien se pierde: `docker compose exec app node dist/admin.mjs restablecer <correo>`.

## Desarrollo

```sh
npm install
npm run typecheck
npm test          # Postgres embebido; no corre como root
npm run build
```

- Las escrituras pasan todas por `src/server/ops.ts`, que usa `perform` de `src/server/core.ts`. Ahí se valida la entrada, se revisan los permisos, se abre la transacción y se deja registro.
- Para cambiar la base: editar `src/db/schema.ts` y correr `npm run db:generate`.

## Próximos pasos

1. **Gmail y Meet.** Leer el Gmail del propietario en modo solo lectura y tomar únicamente los mails de dominios de clientes y las notas de Gemini.
2. **Conexión con el Tablero.** Hace falta un agregado chico en el Tablero para que Turm OS cree las tareas directamente. Solo con aprobación.
3. Otros módulos, solo si los anteriores se usan.
