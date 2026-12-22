# Turm OS

La oficina central privada de Turm. Guarda lo que Turm sabe y acuerda con cada cliente, y desde acá salen las tareas que el equipo hace en el Tablero.

- **Es privado.** Solo entran las personas a las que el propietario les da acceso. Tener cuenta en el Tablero no da acceso a Turm OS.
- **No toca el Tablero.** Es otra app, con su propia base de datos. Por ahora le entrega las tareas a mano: se copian y se marcan como cargadas. La conexión automática es un paso posterior y necesita aprobación.

## Qué hace la versión 0.1

| Sección | Para qué |
|---|---|
| **Clientes** | Un cliente es la empresa que paga. Su ficha guarda los dominios de correo, el contacto, las notas, las decisiones acordadas, las tareas y el historial. |
| **Marcas** | Lo que el equipo trabaja de cada cliente. Cada marca se vincula con su proyecto del Tablero por la clave (por ejemplo `HOG`) y define quién se ocupa de cada servicio (Google Ads, Meta Ads, SEO, etc.). |
| **Correo** | Solo para el propietario: conecta sus casillas de Gmail en modo solo lectura para que los mails de clientes y las notas de Meet entren solos a la Captura. Ver abajo. |
| **Captura** | Llegan los mails de clientes y las notas de Meet, y se puede pegar cualquier otro texto. La IA propone tareas y decisiones, con cliente, marca, servicio, responsable y fecha. Nada se crea sin aprobación. |
| **Reuniones** | Anotador para reuniones presenciales: se elige cliente y marca y se escribe libre, estilo Notion (`## ` título, `- ` viñeta, `[] ` casilla), con guardado automático. «Procesar con IA» manda la nota a la Captura; la nota completa queda en la ficha del cliente con fecha y participantes. Sin grabación. |
| **Para el Tablero** | Las tareas aprobadas, agrupadas por responsable, con el texto listo para copiar al proyecto del Tablero. |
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

## Diagnóstico de IA

El método está explicado en la página «Método de diagnóstico de IA» del proyecto. En la app:

1. **Encuesta** (opcional, para empresas grandes; viene desactivada y se activa desde la pestaña Tareas. En equipos chicos alcanza con la entrevista escrita). Cada diagnóstico tiene un enlace `/encuesta/<código>` que se responde sin cuenta: nombre, rol, hasta 8 tareas (horas por semana, molestia de 1 a 5, dónde se hace y si se traba, hay que rehacerla o depende de otro) y qué tareas sabe hacer solo esa persona. Arranca cerrada; se abre y se cierra desde la pestaña Encuesta, y el enlace se puede cambiar (el anterior deja de andar). Hay un límite de 30 respuestas por hora por conexión. El ranking junta tareas escritas igual y ordena por horas × molestia.
2. **Entrevistas (formato mixto).** Cada persona recibe un enlace `/entrevista/<código>` con sus tareas de cada semana (los mismos campos que la encuesta; al enviarla entran al ranking y a los casos como una respuesta más) y 11 preguntas guiadas con ejemplos; responde en 2 o 3 días y se guarda solo. Al enviarla, el `worker` le pide a la IA de 3 a 6 preguntas de seguimiento sobre lo que quedó vago, para una charla de 15 minutos. Lo escrito más la transcripción de la charla (o solo lo escrito) pasa a ser una entrevista. También se puede cargar una entrevista sin parte escrita: se pega la transcripción o las notas de Gemini. El `worker` la manda a la IA, que propone tarjetas de hallazgo: proceso, paso, problema, valor afectado, evidencia, frase textual, si depende de una persona, dónde están los datos y la solución sugerida según la escalera (eliminar, simplificar, estandarizar, automatizar con reglas, asistir con IA, agente). Nada entra al mapa sin aceptarlo.
3. **Mapa por proceso.** Agrupa los hallazgos aceptados y cuenta personas distintas: con 2 o más, el proceso se marca para pasar a caso.
4. **Casos.** Se arman desde el mapa (con puntajes iniciales según sus hallazgos) o a mano. Fórmulas en `src/domain/diagnostic.ts`: ahorro neto, recupero, impacto (valor más alto + 0,5 por cada otro con 3 o más, tope 5) y puntaje (0,40·Impacto + 0,30·Factibilidad + 0,15·Molestia + 0,15·Reutilización − 1) ÷ 4 × 100. Los pesos y cortes son hipótesis a recalibrar.
5. **Madurez.** Seis dimensiones de 0 a 4 (estrategia, procesos, datos, herramientas, personas, gobierno), al inicio y al final.

Borrar un diagnóstico es solo del propietario y se lleva encuesta, entrevistas, hallazgos y casos.

## IA y privacidad

- El modelo es Claude Haiku 5.5 (USD 0,10 por millón de tokens de entrada y USD 0,50 de salida). La página de Captura muestra el uso del mes.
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
- Una copia de cada día sale además a Google Drive, cifrada. Ver abajo.
- Para restaurar: `./scripts/restore.sh data/backups/turmos-AAAAMMDD-HHMMSS.dump`. Antes de pisar nada guarda otra copia.
- Si la contraseña de alguien se pierde: `docker compose exec app node dist/admin.mjs restablecer <correo>`.

### Copia externa cifrada

Las copias de `data/backups` están en el mismo servidor que la app: si se pierde, se pierden con él. `scripts/offsite-backup.sh` manda cada día la última a Google Drive, en la carpeta `turm-os-copias`, y conserva 30 días. Antes de enviarla la lee entera; si está dañada o no hay una de las últimas 26 horas, no envía ni borra nada. Si pasan más de 2 días sin un envío, el propietario ve un aviso en **Inicio**.

Cada paquete (`turmos-*.tar.age`) lleva la base, los adjuntos si los hubiera, la versión del código y el `.env` completo, con `MAIL_TOKEN_KEY` y las demás claves. Va cifrado con [age](https://age-encryption.org): el servidor tiene solo la clave pública, así que puede cerrar paquetes pero no abrirlos.

**La clave privada (`AGE-SECRET-KEY-…`) la tiene solo el propietario, en su gestor de contraseñas. Si se pierde, las copias no se pueden abrir.** Conviene tenerla en un segundo lugar fuera del servidor, por ejemplo impresa.

#### Configurarla (una sola vez)

1. En el servidor: `apt install rclone age`.
2. En el proyecto de Google Cloud de Turm (el mismo del correo): activar **Google Drive API** y crear un cliente OAuth de tipo **App de escritorio**. Hace falta uno propio porque rclone está retirando el compartido ([aviso](https://rclone.org/drive/#making-your-own-client-id)).
3. Desde la computadora del propietario, autorizar la cuenta de Google. Pide el ID y el secreto sin dejarlos en el historial, y el permiso `drive.file` limita a rclone a sus propios archivos:

   ```sh
   ssh -t -L 53682:127.0.0.1:53682 root@IP-DEL-SERVIDOR 'printf "ID de cliente: "; read -r id; stty -echo; printf "Secreto: "; read -r secret; stty echo; echo; rclone config create turm-os-drive drive scope=drive.file client_id="$id" client_secret="$secret"'
   ```

4. Crear la clave, también desde una Terminal del propietario (la muestra una sola vez y pide pegarla de vuelta para comprobar que quedó guardada):

   ```sh
   ssh -t root@IP-DEL-SERVIDOR 'cd /opt/turm-os && ./scripts/offsite-key.sh'
   ```

5. Hacer el primer envío con `./scripts/offsite-backup.sh` y ensayar la restauración (abajo).
6. Programarla en `/etc/cron.d/turm-os-offsite`, después de la copia local de las 3:00 UTC (si el servidor usa otra zona horaria, ajustar la hora):

   ```text
   30 4 * * * root cd /opt/turm-os && ./scripts/offsite-backup.sh >> data/offsite-backup.log 2>&1
   ```

#### Ensayar la restauración

```sh
ssh -t root@IP-DEL-SERVIDOR 'cd /opt/turm-os && ./scripts/offsite-restore.sh probar'
```

Baja la última copia de Drive, pide la clave privada y la restaura en una base descartable, en memoria y sin conexión con la app ni con internet. Muestra cuántos accesos, clientes y capturas tiene, y comprueba que la clave guardada abra los permisos de Gmail. Al terminar borra todo. Repetirlo cada tres meses y después de cambiar la clave.

#### Si se pierde el servidor

Hace falta: la clave privada, acceso al Google Drive y acceso a este repositorio.

1. En un servidor nuevo, con Docker, git y `age`: clonar el repositorio en `/opt/turm-os`.
2. Bajar de Drive el último `turmos-*.tar.age` (desde el navegador alcanza) y copiarlo al servidor.
3. `./scripts/offsite-restore.sh preparar turmos-AAAAMMDD-HHMMSS.tar.age` deja el `.env` y la copia en su lugar, y muestra los tres comandos que faltan.
4. Apuntar `os.turm.digital` al servidor nuevo y rehacer el proxy con HTTPS: esa configuración está fuera de este repositorio y no va en el paquete.
5. Volver a configurar la copia externa (pasos 1, 3 y 6; la clave se conserva).

Si el servidor pudo haber sido vulnerado, y no solo perdido, además hay que cambiar todas las claves del `.env` y volver a conectar las casillas.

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
2. **Conexión con el Tablero.** Hace falta un agregado chico en el Tablero para que Turm OS cree las tareas directamente. Solo con aprobación.
3. Otros módulos, solo si los anteriores se usan.
