/** The letter w in braille: dots 2, 4, 5 and 6 of the cell. */
export function Mark() {
  const dots = [
    [5, 5, false],
    [5, 14, true],
    [5, 23, false],
    [14, 5, true],
    [14, 14, true],
    [14, 23, true],
  ] as const;
  return (
    <svg viewBox="0 0 19 28" aria-hidden="true">
      {dots.map(([x, y, on]) => (
        <circle key={`${x}${y}`} cx={x} cy={y} r={on ? 3.6 : 1.5} fill={on ? "#e0932f" : "#7a5a30"} />
      ))}
    </svg>
  );
}
