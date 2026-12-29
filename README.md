# Turm OS

La oficina central privada de Turm. Guarda lo que Turm sabe y acuerda con cada cliente, y desde acá salen las tareas que el equipo hace en el Tablero.

- **Es privado.** Solo entran las personas a las que el propietario les da acceso. Tener cuenta en el Tablero no da acceso a Turm OS.
- **Es otra app que el Tablero**, con su propia base de datos. Lo único que hace allá es crear las tareas aprobadas, si la conexión está activada (ver [Conexión con el Tablero](#conexión-con-el-tablero)). Si no, se copian a mano.

## Qué hace la versión 0.1

| Sección | Para qué |
|---|---|
| **Clientes** | Un cliente es la empresa que paga. Su ficha guarda los dominios de correo, el contacto, las notas, las decisiones acordadas, las tareas y el historial. |
| **Marcas** | Lo que el equipo trabaja de cada cliente. Cada marca se vincula con su proyecto del Tablero por la clave (por ejemplo `HOG`) y define quién se ocupa de cada servicio (Google Ads, Meta Ads, SEO, etc.). |
| **Correo** | Solo para el propietario: conecta sus casillas de Gmail en modo solo lectura para que los mails de clientes y las notas de Meet entren solos a «Para revisar». Ver abajo. |
| **Para revisar** | Lo que la IA encontró en los mails de clientes, las notas de Meet y los textos pegados, agrupado por el mail o la reunión de donde salió (en el código, la Captura: `/captura`). Cada cosa «falta hacer» (tarea) o «ya quedó acordado» (decisión). Se elige quién la hace, o se marca «Ya está hecha» o «No sirve», que se pueden recuperar. Si un mail posterior de la misma conversación muestra que una tarea pendiente ya se resolvió, avisa con la frase y espera confirmación. Nada se crea sin aprobación. |
| **Reuniones** | Anotador para reuniones presenciales: se elige cliente y marca y se escribe libre, estilo Notion (`## ` título, `- ` viñeta, `[] ` casilla), con guardado automático. «Procesar con IA» manda la nota a «Para revisar»; la nota completa queda en la ficha del cliente con fecha y participantes. Sin grabación. |
| **Para el Tablero** | Las tareas aprobadas que todavía no están en el Tablero. Con la conexión activada se crean solas y acá quedan las que necesitan una corrección; sin ella, se copian a mano. |
| **Diagnósticos** | Diagnóstico de IA por empresa (Turm primero, después clientes). Encuesta de 3 preguntas por enlace secreto sin cuenta, entrevistas que la IA convierte en tarjetas de hallazgo, mapa por proceso, casos con impacto en cinco valores (tiempo, calidad, velocidad, crecimiento, riesgo de persona clave), puntaje y ranking, e índice de madurez al inicio y al final. Ver abajo. |
| **Equipo** | Las personas que pueden quedar a cargo de una tarea. No necesitan entrar a Turm OS. |
| **Accesos** y **Registro de cambios** | Solo para el propietario: quién entra, y quién hizo qué y cuándo. |

### Cómo se elige el cliente, la marca y el responsable

1. **Cliente.** Si se eligió al cargar el texto, se usa ese. Si no, se busca por el dominio del remitente (los dominios de la ficha). Si tampoco, lo propone la IA.
2. **Marca.** Si el cliente tiene una sola marca, se usa esa. Si tiene varias, la propone la IA y se puede cambiar.
3. **Responsable.** Si el texto nombra a alguien, se usa esa persona. Si no, se toma quien tiene asignado ese servicio en esa marca.

Para aprobar una tarea hacen falta cliente, marca y responsable. Para aprobar una decisión alcanza con el cliente.

## Correo (Gmail y notas de Meet)

En la sección **Correo** el propietario conecta sus casillas, todas las que use, de a una. Cada 5 minutos el `worker` busca en cada una:

- mails de o para los dominios cargados en las fichas de clientes activos;
- mails de o para las direcciones exactas escritas en el campo **Contacto** de la ficha (para clientes que usan Gmail o Hotmail; pueden ser varias);
- los avisos con notas de Gemini de Google Meet (remitente `gemini-notes@google.com`; se cambia con `MEET_NOTES_SENDERS`). Se lee lo que trae el mail, no el documento de Drive.

Reglas:

- El único permiso es `gmail.readonly`: no puede enviar, borrar ni marcar mails.
- Nada anterior a la conexión. Los adjuntos no se leen.
- No se usan dominios públicos enteros (gmail.com, hotmail.com…), los de Turm ni los de clientes internos o inactivos. La página avisa qué clientes quedan sin reconocer. Los mails internos de Turm sobre un cliente no entran.
- Un mail que está en dos casillas entra una vez (por su `Message-ID`); unas notas, también (por su documento).
- En las respuestas se separa el texto citado y la IA recibe lo ya propuesto en la conversación, para no repetirlo.
- Si las casillas de la persona figuran solo en copia (CC), lo que la IA encuentra no va a la bandeja, salvo lo que el mail le pide a ella o donde la nombra. Lo apartado queda 30 días en «No te piden nada», al final de «Para revisar», y se recupera con «Es para mí». Si el mail lo escribió alguien de Turm, lo que le consulta al cliente nunca va a la bandeja, y para que algo le toque a quien está en copia el texto tiene que nombrarlo. Cuando el cliente contesta esa consulta, lo que deje para hacer o decidir sí va a la bandeja, aunque la persona siga en copia. Con una sola casilla en «Para» ya cuenta como directo. En copia oculta o por un grupo entra como siempre, porque el mail no permite saberlo.
- Si la IA no propone nada, el contenido del mail no se conserva.
- Lo que entra por el correo de una persona lo ven esa persona y el propietario.
- El permiso de Google se guarda cifrado con `MAIL_TOKEN_KEY`. Si se pierde esa clave hay que reconectar las casillas; no va en las copias de la base.
- Si Google anula el permiso (por ejemplo, al cambiar la contraseña), aparece un aviso en Inicio. Al reconectar sigue desde donde quedó.

### Configurar Google (una sola vez)

Con una cuenta de administrador del Google Workspace de Turm, en <https://console.cloud.google.com>:

1. Crear un proyecto **dentro de la organización de Turm** y activar **Gmail API**.
2. En Google Auth Platform, elegir público **Interno**. Sirve para todas las casillas del Workspace, sin verificación de Google. (Externo en modo prueba no sirve: el permiso vence a los 7 días.)
3. Crear un cliente OAuth de tipo **Aplicación web** con esta URI de redireccionamiento: `https://os.turm.digital/api/correo/callback`.
4. Si el Workspace restringe apps de terceros, marcar esta como de confianza en admin.google.com → Seguridad → Controles de API.
5. En el `.env` del servidor completar `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` y `MAIL_TOKEN_KEY` (`openssl rand -hex 32`). `APP_URL` tiene que ser la dirección pública.

## Conexión con el Tablero

Al aprobar una tarea en «Para revisar», el `worker` la crea en el Tablero en unos 15 segundos. Nada se manda sin esa aprobación, y las decisiones nunca salen de Turm OS.

- **Proyecto:** el de la clave del Tablero cargada en la marca.
- **Responsable:** la persona del Tablero que tiene el correo cargado en **Equipo**. Recibe el aviso de siempre.
- **Autor:** la persona del Tablero con el mismo correo que la cuenta de Turm OS que aprobó.
- **Si falta un dato** (clave, correo, proyecto archivado), la tarea queda en **Para el Tablero** con el motivo y el botón «Reintentar».
- **Si el Tablero no responde,** se reintenta solo durante unas 3 horas; después queda para reintentar a mano.
- **Sin duplicados:** cada tarea viaja con su identificador y el Tablero devuelve la ya creada si le llega dos veces.
- **Las aprobadas antes de activar la conexión no se mandan solas:** cada una tiene su botón «Mandar al Tablero».

Para activarla, poner la misma clave (`openssl rand -hex 32`) como `TURM_OS_TOKEN` en el `.env` del Tablero y como `TABLERO_TOKEN` en el de Turm OS, junto con `TABLERO_URL` (la dirección pública del Tablero). **Para el Tablero** le muestra al propietario qué marcas y personas falta vincular. Para desactivarla, vaciar `TABLERO_TOKEN`.

## Diagnóstico de IA

El método está explicado en la página «Método de diagnóstico de IA» del proyecto. En la app:

1. **Encuesta** (opcional, para empresas grandes; viene desactivada y se activa desde la pestaña Tareas. En equipos chicos alcanza con la entrevista escrita). Cada diagnóstico tiene un enlace `/encuesta/<código>` que se responde sin cuenta: nombre, rol, hasta 8 tareas (horas por semana, molestia de 1 a 5, dónde se hace y si se traba, hay que rehacerla o depende de otro) y qué tareas sabe hacer solo esa persona. Arranca cerrada; se abre y se cierra desde la pestaña Encuesta, y el enlace se puede cambiar (el anterior deja de andar). Hay un límite de 30 respuestas por hora por conexión. El ranking junta tareas escritas igual y ordena por horas × molestia.
2. **Entrevistas (formato mixto).** Cada persona recibe un enlace `/entrevista/<código>` con sus tareas de cada semana (los mismos campos que la encuesta; al enviarla entran al ranking y a los casos como una respuesta más) y 11 preguntas guiadas con ejemplos; responde en 2 o 3 días y se guarda solo. Al enviarla, el `worker` le pide a la IA de 3 a 6 preguntas de seguimiento sobre lo que quedó vago, para una charla de 15 minutos. Lo escrito más la transcripción de la charla (o solo lo escrito) pasa a ser una entrevista. También se puede cargar una entrevista sin parte escrita: se pega la transcripción o las notas de Gemini. El `worker` la manda a la IA, que propone tarjetas de hallazgo: proceso, paso, problema, valor afectado, evidencia, frase textual, si depende de una persona, dónde están los datos y la solución sugerida según la escalera (eliminar, simplificar, estandarizar, automatizar con reglas, asistir con IA, agente). Nada entra al mapa sin aceptarlo.
3. **Mapa por proceso.** Agrupa los hallazgos aceptados y cuenta personas distintas: con 2 o más, el proceso se marca para pasar a caso.
4. **Casos.** Se arman desde el mapa (con puntajes iniciales según sus hallazgos) o a mano. Fórmulas en `src/domain/diagnostic.ts`: ahorro neto, recupero, impacto (valor más alto + 0,5 por cada otro con 3 o más, tope 5) y puntaje (0,40·Impacto + 0,30·Factibilidad + 0,15·Molestia + 0,15·Reutilización − 1) ÷ 4 × 100. Los pesos y cortes son hipótesis a recalibrar.
5. **Madurez.** Seis dimensiones de 0 a 4 (estrategia, procesos, datos, herramientas, personas, gobierno), al inicio y al final.

Borrar un diagnóstico es solo del propietario y se lleva encuesta, entrevistas, hallazgos y casos.

## IA y privacidad

- El modelo es Claude Haiku 5.5 (USD 0,10 por millón de tokens de entrada y USD 0,50 de salida). La página «Para revisar» muestra el uso del mes.
- Los mails de clientes y las notas de Meet se mandan a la IA igual que un texto pegado.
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

1. **Correo de Agustín.** El modelo ya admite casillas de varias personas; hoy solo las conecta el propietario.
2. Otros módulos, solo si los anteriores se usan.
