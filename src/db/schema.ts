import { sql } from "drizzle-orm";
import { boolean, date, index, integer, pgEnum, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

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
  /** Correo con el que entra al Tablero: sirve para vincularla cuando exista la conexión. */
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
export const captureItemState = pgEnum("capture_item_state", ["proposed", "approved", "discarded"]);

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
  (table) => [index("captures_queue_idx").on(table.state, table.nextAttemptAt)],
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
    reviewedById: uuid("reviewed_by_id").references(() => users.id, { onDelete: "set null" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    /** Para tareas aprobadas: cuándo quedó cargada en el Tablero. */
    loadedAt: timestamp("loaded_at", { withTimezone: true }),
    loadedById: uuid("loaded_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (table) => [
    index("capture_items_capture_idx").on(table.captureId),
    index("capture_items_state_idx").on(table.state),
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
