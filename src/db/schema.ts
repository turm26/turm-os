import { sql } from "drizzle-orm";
import { boolean, date, doublePrecision, index, integer, jsonb, pgEnum, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

/**
 * Turm OS: oficina central privada de Turm.
 * Un cliente es la empresa que paga; sus marcas son lo que el equipo trabaja, y cada marca
 * se vincula con su proyecto del Tablero por la clave del proyecto. El Tablero no sabe nada
 * de esta base: Turm OS solo le entrega tareas ya aprobadas.
 */

const id = () => uuid("id").primaryKey().defaultRandom();
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

// --- Acceso ---

/** owner: maneja accesos y ve el registro. member: todo lo demás. */
export const userRole = pgEnum("user_role", ["owner", "member"]);

export const users = pgTable("users", {
  id: id(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  role: userRole("role").notNull().default("member"),
  passwordHash: text("password_hash").notNull(),
  mustChangePassword: boolean("must_change_password").notNull().default(true),
  failedLogins: integer("failed_logins").notNull().default(0),
  lockedUntil: timestamp("locked_until", { withTimezone: true }),
  deactivatedAt: timestamp("deactivated_at", { withTimezone: true }),
  createdAt: createdAt(),
});

export const sessions = pgTable(
  "sessions",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (table) => [index("sessions_user_idx").on(table.userId)],
);

/** Registro de cambios: quién hizo qué y cuándo. Solo se agrega, nunca se edita. */
export const activity = pgTable(
  "activity",
  {
    id: id(),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    actorName: text("actor_name").notNull(),
    action: text("action").notNull(),
    summary: text("summary").notNull(),
    clientId: uuid("client_id"),
    createdAt: createdAt(),
  },
  (table) => [index("activity_created_idx").on(table.createdAt), index("activity_client_idx").on(table.clientId)],
);

// --- Equipo que recibe tareas en el Tablero ---

/** Personas de Turm que pueden ser responsables de una tarea. No necesitan acceso a Turm OS. */
export const team = pgTable("team", {
  id: id(),
  name: text("name").notNull().unique(),
  /** Correo con el que entra al Tablero: con él se le asignan las tareas allá. */
  email: text("email"),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
});

// --- Clientes y marcas ---

export const clients = pgTable("clients", {
  id: id(),
  name: text("name").notNull().unique(),
  /** Dominios de correo del cliente (uno por línea): con ellos se reconoce de quién es un mail. */
  domains: text("domains").notNull().default(""),
  contact: text("contact").notNull().default(""),
  notes: text("notes").notNull().default(""),
  active: boolean("active").notNull().default(true),
  /** De Turm (proyectos propios), no un cliente que paga: queda fuera de las métricas de clientes. */
  internal: boolean("internal").notNull().default(false),
  createdAt: createdAt(),
});

export const brands = pgTable(
  "brands",
  {
    id: id(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** Clave del proyecto de esta marca en el Tablero (por ejemplo ACME). */
    tableroKey: text("tablero_key").notNull().default(""),
    notes: text("notes").notNull().default(""),
    createdAt: createdAt(),
  },
  (table) => [uniqueIndex("brands_client_name_idx").on(table.clientId, table.name)],
);

/** Servicios de Turm. El propietario los crea, renombra y desactiva; no se borran, para no perder historia. */
export const services = pgTable("services", {
  /** Clave fija que no cambia al renombrar (por ejemplo google_ads). */
  key: text("key").primaryKey(),
  name: text("name").notNull().unique(),
  active: boolean("active").notNull().default(true),
  position: integer("position").notNull().default(0),
  createdAt: createdAt(),
});

/** Quién se ocupa de cada servicio de una marca: de acá sale el responsable sugerido. */
export const brandOwners = pgTable(
  "brand_owners",
  {
    brandId: uuid("brand_id")
      .notNull()
      .references(() => brands.id, { onDelete: "cascade" }),
    service: text("service")
      .notNull()
      .references(() => services.key, { onUpdate: "cascade" }),
    teamId: uuid("team_id")
      .notNull()
      .references(() => team.id, { onDelete: "cascade" }),
    /** Orden dentro del servicio: el 0 es el principal, el que se sugiere en cada tarea. */
    position: integer("position").notNull().default(0),
  },
  (table) => [primaryKey({ columns: [table.brandId, table.service, table.teamId] })],
);

// --- Captura con IA ---

export const captureSource = pgEnum("capture_source", ["manual", "gmail", "meet", "note"]);
export const captureState = pgEnum("capture_state", ["pending", "done", "failed", "discarded"]);
export const captureItemKind = pgEnum("capture_item_kind", ["task", "decision"]);
/** queued: el worker la manda al Tablero. sent: creada allá. failed: necesita que alguien corrija algo. */
export const tableroState = pgEnum("tablero_state", ["queued", "sent", "failed"]);
/** done: ya estaba hecha cuando se revisó. discarded: la propuesta no servía. copied: no le toca a quien recibió el mail (estaba en copia, o es una consulta del equipo al cliente); se aparta sin revisar. */
export const captureItemState = pgEnum("capture_item_state", ["proposed", "approved", "discarded", "done", "copied"]);

/**
 * Casillas de Gmail conectadas en modo solo lectura. Una persona puede tener varias.
 * El permiso de Google se guarda cifrado (ver token-vault.ts): una copia de la base no alcanza para usarlo.
 */
export const mailAccounts = pgTable(
  "mail_accounts",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    email: text("email").notNull().unique(),
    refreshTokenEnc: text("refresh_token_enc").notNull(),
    /** Google rechazó el permiso (se revocó o cambió la contraseña): hay que volver a conectarla. */
    needsReconnect: boolean("needs_reconnect").notNull().default(false),
    lastError: text("last_error"),
    /** Nunca se lee nada anterior a este momento. */
    connectedAt: timestamp("connected_at", { withTimezone: true }).notNull().defaultNow(),
    /** Comienzo de la última revisión completa: la siguiente sigue desde ahí. */
    lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
    nextSyncAt: timestamp("next_sync_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("mail_accounts_user_idx").on(table.userId)],
);

/** Mails ya vistos de cada casilla, para no volver a pedirlos. Solo el identificador, nunca el contenido. */
export const mailSeen = pgTable(
  "mail_seen",
  {
    accountId: uuid("account_id")
      .notNull()
      .references(() => mailAccounts.id, { onDelete: "cascade" }),
    messageId: text("message_id").notNull(),
    seenAt: timestamp("seen_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.accountId, table.messageId] })],
);

export const captures = pgTable(
  "captures",
  {
    id: id(),
    source: captureSource("source").notNull(),
    subject: text("subject").notNull().default(""),
    body: text("body").notNull(),
    fromAddress: text("from_address"),
    /** Id del mail o del documento de origen: evita procesar dos veces lo mismo. */
    externalId: text("external_id").unique(),
    /** Casilla por la que entró. Queda escrita aunque después se desconecte. */
    mailbox: text("mailbox"),
    /** Conversación a la que pertenece el mail, igual en todas las casillas. */
    threadKey: text("thread_key"),
    /** Dirección para abrir el original (Gmail o el documento de las notas). */
    sourceUrl: text("source_url"),
    /** Quien conectó la casilla figura solo en copia. */
    copied: boolean("copied").notNull().default(false),
    /** Cuándo llegó el mail, que puede ser antes de que se cargara acá. */
    receivedAt: timestamp("received_at", { withTimezone: true }),
    /** Cliente elegido o reconocido antes de pasar por la IA. */
    clientId: uuid("client_id").references(() => clients.id, { onDelete: "set null" }),
    /** Marca elegida de antemano (por ejemplo, en una nota de reunión). */
    brandId: uuid("brand_id").references(() => brands.id, { onDelete: "set null" }),
    state: captureState("state").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
    error: text("error"),
    model: text("model"),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
  },
  (table) => [index("captures_queue_idx").on(table.state, table.nextAttemptAt), index("captures_thread_idx").on(table.threadKey)],
);

export const captureItems = pgTable(
  "capture_items",
  {
    id: id(),
    captureId: uuid("capture_id")
      .notNull()
      .references(() => captures.id, { onDelete: "cascade" }),
    kind: captureItemKind("kind").notNull(),
    title: text("title").notNull(),
    detail: text("detail").notNull().default(""),
    quote: text("quote").notNull().default(""),
    clientId: uuid("client_id").references(() => clients.id, { onDelete: "set null" }),
    brandId: uuid("brand_id").references(() => brands.id, { onDelete: "set null" }),
    service: text("service").references(() => services.key, { onUpdate: "cascade" }),
    assigneeId: uuid("assignee_id").references(() => team.id, { onDelete: "set null" }),
    dueDate: date("due_date"),
    state: captureItemState("state").notNull().default("proposed"),
    /** La IA encontró en un mail posterior que esto ya se resolvió: la frase y dónde está. Solo es un aviso. */
    resolvedQuote: text("resolved_quote"),
    resolvedInId: uuid("resolved_in_id").references(() => captures.id, { onDelete: "set null" }),
    reviewedById: uuid("reviewed_by_id").references(() => users.id, { onDelete: "set null" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    /** Para tareas aprobadas: cuándo quedó cargada en el Tablero. */
    loadedAt: timestamp("loaded_at", { withTimezone: true }),
    loadedById: uuid("loaded_by_id").references(() => users.id, { onDelete: "set null" }),
    /** Envío automático al Tablero. null: se pasa a mano (aprobada sin la conexión activa). */
    tableroState: tableroState("tablero_state"),
    tableroAttempts: integer("tablero_attempts").notNull().default(0),
    tableroNextAt: timestamp("tablero_next_at", { withTimezone: true }).notNull().defaultNow(),
    tableroError: text("tablero_error"),
    /** Tarea creada allá, por ejemplo HOG-12, y su dirección. */
    tableroTask: text("tablero_task"),
    tableroUrl: text("tablero_url"),
    createdAt: createdAt(),
  },
  (table) => [
    index("capture_items_capture_idx").on(table.captureId),
    index("capture_items_state_idx").on(table.state),
    index("capture_items_tablero_queue_idx").on(table.tableroNextAt).where(sql`${table.tableroState} = 'queued'`),
    index("capture_items_to_load_idx").on(table.kind, table.state).where(sql`${table.loadedAt} is null`),
  ],
);

/** Lo que se acordó con un cliente: queda en su ficha. */
export const decisions = pgTable(
  "decisions",
  {
    id: id(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    brandId: uuid("brand_id").references(() => brands.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    detail: text("detail").notNull().default(""),
    decidedOn: date("decided_on").notNull(),
    captureItemId: uuid("capture_item_id").references(() => captureItems.id, { onDelete: "set null" }),
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (table) => [index("decisions_client_idx").on(table.clientId, table.decidedOn)],
);

// --- Notas de reuniones presenciales ---

/** Lo que se anota durante una reunión. Al procesarla pasa por la Captura como cualquier texto. */
export const notes = pgTable(
  "notes",
  {
    id: id(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    brandId: uuid("brand_id").references(() => brands.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    meetingDate: date("meeting_date").notNull(),
    attendees: text("attendees").notNull().default(""),
    /** Texto con formato simple: # títulos, - viñetas y [ ] casillas. */
    body: text("body").notNull().default(""),
    /** Última vez que se mandó a la Captura. */
    captureId: uuid("capture_id").references(() => captures.id, { onDelete: "set null" }),
    processedAt: timestamp("processed_at", { withTimezone: true }),
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("notes_client_idx").on(table.clientId, table.meetingDate)],
);

// --- Diagnóstico de IA (método reutilizable: Turm primero, después otras empresas) ---

/** Los cinco tipos de valor con los que se mira cada problema. */
export const diagnosticLens = pgEnum("diagnostic_lens", ["tiempo", "calidad", "velocidad", "crecimiento", "riesgo"]);
/** Escalera de mejora: se elige el primer escalón que resuelve el problema. */
export const diagnosticSolution = pgEnum("diagnostic_solution", ["eliminar", "simplificar", "estandarizar", "automatizar", "ia", "agente"]);
export const findingState = pgEnum("finding_state", ["proposed", "accepted", "discarded"]);
export const caseState = pgEnum("case_state", ["candidate", "pilot", "quick_win", "discarded"]);

/** Un diagnóstico por empresa. La encuesta se responde con un enlace secreto, sin cuenta. */
export const diagnostics = pgTable("diagnostics", {
  id: id(),
  name: text("name").notNull().unique(),
  /** Si la empresa diagnosticada es un cliente de Turm OS (o Turm misma, como cliente interno). */
  clientId: uuid("client_id").references(() => clients.id, { onDelete: "set null" }),
  /** Parte secreta del enlace de la encuesta. */
  surveyToken: text("survey_token").notNull().unique(),
  surveyOpen: boolean("survey_open").notNull().default(false),
  /** Si el diagnóstico usa encuesta (empresas grandes). En equipos chicos alcanza con la entrevista escrita. */
  surveyEnabled: boolean("survey_enabled").notNull().default(false),
  /** Costo hora cargado promedio, en la moneda que se elija. Valor por defecto de cada caso. */
  costHour: doublePrecision("cost_hour").notNull().default(0),
  weeksPerYear: integer("weeks_per_year").notNull().default(46),
  /** Índice de madurez al inicio y al final: seis dimensiones de 0 a 4. */
  maturityStart: jsonb("maturity_start").$type<Record<string, number>>(),
  maturityEnd: jsonb("maturity_end").$type<Record<string, number>>(),
  notes: text("notes").notNull().default(""),
  closedAt: timestamp("closed_at", { withTimezone: true }),
  createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
});

/** Una respuesta de la encuesta de 3 preguntas: quién responde y sus tareas. */
export const surveyResponses = pgTable(
  "survey_responses",
  {
    id: id(),
    diagnosticId: uuid("diagnostic_id")
      .notNull()
      .references(() => diagnostics.id, { onDelete: "cascade" }),
    person: text("person").notNull(),
    role: text("role").notNull().default(""),
    /** Tareas que la persona cree que sabe hacer solo ella en la empresa. */
    onlyMe: text("only_me").notNull().default(""),
    /** «encuesta» o «entrevista» (tareas cargadas en la entrevista escrita). */
    source: text("source").notNull().default("encuesta"),
    createdAt: createdAt(),
  },
  (table) => [index("survey_responses_diag_idx").on(table.diagnosticId)],
);

export const surveyTasks = pgTable(
  "survey_tasks",
  {
    id: id(),
    responseId: uuid("response_id")
      .notNull()
      .references(() => surveyResponses.id, { onDelete: "cascade" }),
    diagnosticId: uuid("diagnostic_id")
      .notNull()
      .references(() => diagnostics.id, { onDelete: "cascade" }),
    task: text("task").notNull(),
    hoursPerWeek: doublePrecision("hours_per_week").notNull(),
    /** Cuánto le molesta, de 1 a 5. */
    annoyance: integer("annoyance").notNull(),
    /** Dónde la hace: planilla, Meta Ads, mail, WhatsApp… */
    tool: text("tool").notNull().default(""),
    /** Seguido se traba, hay que rehacerla o depende de que otro le pase algo. */
    friction: boolean("friction").notNull().default(false),
  },
  (table) => [index("survey_tasks_diag_idx").on(table.diagnosticId)],
);

/** Entrevista de 30 minutos: se pega la transcripción y la IA propone tarjetas de hallazgo. */
export const interviews = pgTable(
  "interviews",
  {
    id: id(),
    diagnosticId: uuid("diagnostic_id")
      .notNull()
      .references(() => diagnostics.id, { onDelete: "cascade" }),
    person: text("person").notNull(),
    role: text("role").notNull().default(""),
    interviewDate: date("interview_date").notNull(),
    transcript: text("transcript").notNull(),
    state: captureState("state").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
    error: text("error"),
    model: text("model"),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    processedAt: timestamp("processed_at", { withTimezone: true }),
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (table) => [index("interviews_diag_idx").on(table.diagnosticId), index("interviews_queue_idx").on(table.state, table.nextAttemptAt)],
);

/** Caso de mejora: un problema con su solución, su impacto en los cinco valores y su puntaje. */
export const diagnosticCases = pgTable(
  "diagnostic_cases",
  {
    id: id(),
    diagnosticId: uuid("diagnostic_id")
      .notNull()
      .references(() => diagnostics.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    process: text("process").notNull().default(""),
    solution: diagnosticSolution("solution").notNull().default("simplificar"),
    state: caseState("state").notNull().default("candidate"),
    hoursPerWeek: doublePrecision("hours_per_week").notNull().default(0),
    people: integer("people").notNull().default(1),
    /** null: usa el costo hora del diagnóstico. */
    costHour: doublePrecision("cost_hour"),
    freedPct: integer("freed_pct").notNull().default(50),
    adoptionPct: integer("adoption_pct").notNull().default(70),
    toolsMonthly: doublePrecision("tools_monthly").notNull().default(0),
    maintenanceHours: doublePrecision("maintenance_hours").notNull().default(0),
    implementationCost: doublePrecision("implementation_cost").notNull().default(0),
    /** Los otros cuatro valores, de 0 a 5 (tiempo sale de las horas). */
    quality: integer("quality").notNull().default(0),
    speed: integer("speed").notNull().default(0),
    growth: integer("growth").notNull().default(0),
    keyPerson: integer("key_person").notNull().default(0),
    /** Para priorizar, de 1 a 5. */
    annoyance: integer("annoyance").notNull().default(3),
    feasibility: integer("feasibility").notNull().default(3),
    reuse: integer("reuse").notNull().default(3),
    risk: integer("risk").notNull().default(2),
    notes: text("notes").notNull().default(""),
    createdAt: createdAt(),
  },
  (table) => [index("diagnostic_cases_diag_idx").on(table.diagnosticId)],
);

/** Tarjeta de hallazgo: un problema concreto que salió de una entrevista. */
export const findings = pgTable(
  "findings",
  {
    id: id(),
    diagnosticId: uuid("diagnostic_id")
      .notNull()
      .references(() => diagnostics.id, { onDelete: "cascade" }),
    interviewId: uuid("interview_id").references(() => interviews.id, { onDelete: "cascade" }),
    caseId: uuid("case_id").references(() => diagnosticCases.id, { onDelete: "set null" }),
    process: text("process").notNull(),
    step: text("step").notNull().default(""),
    problem: text("problem").notNull(),
    lens: diagnosticLens("lens").notNull(),
    evidence: text("evidence").notNull().default(""),
    quote: text("quote").notNull().default(""),
    /** Solo esa persona sabe hacerlo. */
    keyPerson: boolean("key_person").notNull().default(false),
    dataSource: text("data_source").notNull().default(""),
    solution: diagnosticSolution("solution").notNull(),
    state: findingState("state").notNull().default("proposed"),
    createdAt: createdAt(),
  },
  (table) => [index("findings_diag_idx").on(table.diagnosticId, table.state)],
);

/**
 * Entrevista escrita: la persona responde un cuestionario guiado con su propio enlace, la IA
 * prepara preguntas de seguimiento y después hay una charla corta. Lo escrito y la charla se
 * juntan en una entrevista común (interviews) para sacar los hallazgos.
 */
export const writtenInterviews = pgTable(
  "written_interviews",
  {
    id: id(),
    diagnosticId: uuid("diagnostic_id")
      .notNull()
      .references(() => diagnostics.id, { onDelete: "cascade" }),
    person: text("person").notNull(),
    role: text("role").notNull().default(""),
    /** Parte secreta del enlace personal. */
    token: text("token").notNull().unique(),
    answers: jsonb("answers").$type<Record<string, string>>().notNull().default({}),
    /** Tareas de cada semana con horas, tal como se cargan (borrador). Al enviar pasan a survey_tasks. */
    tasks: jsonb("tasks").$type<{ task: string; hoursPerWeek: string; annoyance: string; tool: string; friction: "" | "si" | "no" }[]>().notNull().default([]),
    responseId: uuid("response_id").references(() => surveyResponses.id, { onDelete: "set null" }),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    /** Preguntas de seguimiento: pending mientras la IA las prepara, done cuando están. */
    followupState: captureState("followup_state"),
    followups: jsonb("followups").$type<{ question: string; why: string }[]>(),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
    error: text("error"),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    /** La entrevista común que se armó con lo escrito y la charla. */
    interviewId: uuid("interview_id").references(() => interviews.id, { onDelete: "set null" }),
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("written_interviews_diag_idx").on(table.diagnosticId), index("written_interviews_queue_idx").on(table.followupState, table.nextAttemptAt)],
);
