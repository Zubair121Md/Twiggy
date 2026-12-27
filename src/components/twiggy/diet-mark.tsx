const MARKS: Record<string, { color: string; label: string }> = {
  veg: { color: "#1a7f3c", label: "Vegetarian" },
  egg: { color: "#c98a00", label: "Contains egg" },
  nonveg: { color: "#a02c1c", label: "Non-vegetarian" },
};

/** The square-and-dot mark printed on food packets in India. */
export function DietMark({ type }: { type: string }) {
  const mark = MARKS[type] ?? MARKS.veg;
  return (
    <span
      role="img"
      aria-label={mark.label}
      title={mark.label}
      className="mt-1 grid size-3.5 shrink-0 place-items-center rounded-[3px] border-[1.5px]"
      style={{ borderColor: mark.color }}
    >
      <span className="size-1.5 rounded-full" style={{ background: mark.color }} />
    </span>
  );
}
