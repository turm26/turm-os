import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { NoteEditor } from "@/components/notes";
import { getDb } from "@/db/client";
import { noteDetail, pickers } from "@/server/queries";

export const metadata: Metadata = { title: "Nota de reunión · Turm OS" };

export default async function NotePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const db = getDb();
  const [detail, options] = await Promise.all([noteDetail(db, id), pickers(db)]);
  if (!detail) notFound();
  const { note, clientName, captureState } = detail;
  return (
    <>
      <p style={{ margin: "0 0 6px" }}>
        <Link href="/reuniones">Reuniones</Link> · <Link href={`/clientes/${note.clientId}`}>{clientName}</Link>
        {captureState === "pending" && <span className="pill amber" style={{ marginLeft: 8 }}>La IA la está leyendo</span>}
      </p>
      <NoteEditor
        note={note}
        brands={options.brands.filter((brand) => brand.clientId === note.clientId)}
        processed={Boolean(note.processedAt)}
      />
    </>
  );
}
