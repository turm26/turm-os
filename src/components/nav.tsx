"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export function Nav({ links }: { links: { href: string; label: string; count?: number; sep?: boolean }[] }) {
  const path = usePathname();
  return (
    <>
      {links.map((link) => (
        <div key={link.href} style={{ display: "contents" }}>
          {link.sep && <div className="sep" />}
          <Link href={link.href} aria-current={(link.href === "/" ? path === "/" : path.startsWith(link.href)) ? "page" : undefined}>
            {link.label}
            {link.count ? <span className="count">{link.count}</span> : null}
          </Link>
        </div>
      ))}
    </>
  );
}
