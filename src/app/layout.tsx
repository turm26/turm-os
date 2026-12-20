import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Toaster } from "@/components/kit";
import "./globals.css";

export const metadata: Metadata = {
  title: "Turm OS",
  description: "Oficina central privada de Turm: clientes, marcas, decisiones y captura con IA.",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="es">
      <body>
        {children}
        <Toaster />
      </body>
    </html>
  );
}
