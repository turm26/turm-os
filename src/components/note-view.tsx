import type { ReactNode } from "react";

/** Muestra una nota con su formato: títulos, viñetas, casillas y listas numeradas. Todo como texto, nunca HTML. */
export function NoteView({ body }: { body: string }) {
  const out: ReactNode[] = [];
  let list: { kind: "ul" | "ol"; items: ReactNode[] } | null = null;
  const close = () => {
    if (!list) return;
    out.push(list.kind === "ol" ? <ol key={out.length}>{list.items}</ol> : <ul key={out.length}>{list.items}</ul>);
    list = null;
  };
  const push = (kind: "ul" | "ol", item: ReactNode) => {
    if (list?.kind !== kind) close();
    list ??= { kind, items: [] };
    list.items.push(item);
  };
  body.split("\n").forEach((raw, index) => {
    const line = raw.trimEnd();
    let match: RegExpMatchArray | null;
    if ((match = line.match(/^\s*- \[([ xX])\] (.*)$/))) {
      push("ul", <li key={index} className="todo">{match[1] === " " ? "☐" : "☑"} {match[2]}</li>);
    } else if ((match = line.match(/^\s*- (.*)$/))) {
      push("ul", <li key={index}>{match[1]}</li>);
    } else if ((match = line.match(/^\s*\d+\. (.*)$/))) {
      push("ol", <li key={index}>{match[1]}</li>);
    } else {
      close();
      if ((match = line.match(/^(#{1,3}) (.*)$/))) out.push(match[1] === "#" ? <h3 key={index}>{match[2]}</h3> : <h4 key={index}>{match[2]}</h4>);
      else if (line) out.push(<p key={index}>{line}</p>);
    }
  });
  close();
  return <div className="note-view">{out.length ? out : <p className="faint">La nota está vacía.</p>}</div>;
}
