// maloka, drawn: one stroke width, arches like the doors. baseline y=100, x-height 58
export function word(s = 17, cap = "butt") {
  const h = s / 2,
    xh = 60,
    top = 100 - xh + h,
    r = (xh - s) / 2,
    cy = 100 - h - r; // bowl
  let x = h,
    o = "",
    f = "";
  const P = (d: string) => (o += `<path d="${d}"/>`);
  const g = 15; // gap between letters (edge to edge) for straight-straight
  // m: two door arches
  const w = 30,
    ar = w / 2;
  P(
    `M${x} 100V${top + ar}A${ar} ${ar} 0 0 1 ${x + w} ${top + ar}V100M${x + w} 100V${top + ar}A${ar} ${ar} 0 0 1 ${x + 2 * w} ${top + ar}V100`,
  );
  x += 2 * w + s + g - 3;
  const a = () => {
    const cx = x + r;
    o += `<circle cx="${cx}" cy="${cy}" r="${r}"/>`;
    P(`M${cx + r} ${100 - xh}V100`);
    x = cx + r + s + g;
  };
  a();
  P(`M${x} 12V100`);
  x += s + g - 4;
  o += `<circle cx="${x + r}" cy="${cy}" r="${r}"/>`;
  x += 2 * r + s + g - 3;
  P(`M${x} 12V100`);
  f += `<path d="M${x + 26} 40H${x + 48}L${x + 16} 78H${x - 6}ZM${x + 2} 64H${x + 23}L${x + 50} 100H${x + 29}Z"/>`;
  x += 50 + h + 5;
  a();
  return {
    w: x - g - s / 2,
    svg: `<g fill="none" stroke="currentColor" stroke-width="${s}" stroke-linecap="${cap}">${o}</g><g fill="currentColor">${f}</g>`,
  };
}
