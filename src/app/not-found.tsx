import Link from "next/link";

export default function NotFound() {
  return (
    <main className="page">
      <h1>No encontramos esta página</h1>
      <p className="muted">Puede que no exista o que no tengas acceso.</p>
      <Link href="/">Volver al inicio</Link>
    </main>
  );
}
