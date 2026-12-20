/** Logo de Turm (la T de bloques). Sobre fondo oscuro, las caras se invierten a claro. */
export function TurmLogo({ onDark = false, className }: { onDark?: boolean; className?: string }) {
  const front = onDark ? "#ffffff" : "#262626";
  const side = onDark ? "#9fb7c3" : "#5a5a5a";
  return (
    <svg className={className} viewBox="0 0 398 441" role="img" aria-label="Turm">
      <g fill={front}>
        <polygon points="0,78 298,0 298,85 0,163" />
        <polygon points="95,158 208,130 208,220 95,248" />
        <polygon points="95,268 208,240 208,322 95,350" />
        <polygon points="95,372 208,344 208,441 95,441" />
      </g>
      <g fill={side}>
        <polygon points="298,0 398,68 398,150 298,85" />
        <polygon points="208,130 313,200 313,288 208,220" />
        <polygon points="208,240 313,307 313,390 208,322" />
        <polygon points="208,344 313,412 313,441 208,441" />
      </g>
    </svg>
  );
}
