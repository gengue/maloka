import type { ReactNode } from "react";

// The bots' characters: animals of Colombia and a few of its things, drawn in 100 × 100, and what each can wear to say what it does.
// They copy nobody's own patterns or sacred clothes: docs/guide/characters.md says who they are.

const BODY = "var(--body)";
const DEEP = "var(--deep)";
const INK = "#17181c";
const CREAM = "#fff6e3";

/** Where something rests on it: x, y, its size and its turn. */
type Spot = [x: number, y: number, size: number, turn: number];
type Eye = [x: number, y: number, radius: number];

/** Most are animals. */
type Animal = {
  name: string;
  color: string;
  deep: string;
  /** What half closes its eyes, if not the deep color. */
  lid?: string;
  /** Seen from the side, with one eye. */
  side?: boolean;
  /** So dark around the eyes that black glasses would not be seen. */
  dark?: boolean;
  hat: Spot;
  eyes: Eye[];
  neck: Spot;
  ear: [x: number, y: number];
  body: ReactNode;
};

export const CHARACTERS: Record<string, Animal> = {
  colibri: {
    name: "Colibrí",
    color: "#12a886",
    deep: "#0b7d66",
    side: true,
    hat: [52, 25, 0.72, -8],
    eyes: [[54, 41, 9]],
    neck: [45, 70, 0.72, 12],
    ear: [38, 46],
    body: (
      <>
        <path d="M42 58C22 54 8 34 8 8C28 12 46 26 54 44Z" fill={DEEP} />
        <path
          d="M73 42C73 58 62 74 42 82L18 96C20 78 27 60 33 46A20.5 20.5 0 0 1 73 42Z"
          fill={BODY}
        />
        <path d="M71 49C68 62 59 73 46 78C44 66 52 54 71 49Z" fill="#e0348a" />
        <path d="M69 33L97 27Q100 29 97 31L72 44Z" fill="#66728a" />
      </>
    ),
  },
  tucan: {
    name: "Tucán",
    color: "#33438f",
    deep: "#252f6b",
    side: true,
    hat: [42, 22, 0.86, -6],
    eyes: [[45, 38, 10]],
    neck: [36, 72, 0.8, 14],
    ear: [27, 42],
    body: (
      <>
        <path d="M10 95C8 52 14 16 44 16C62 16 68 32 65 50C61 74 42 91 10 95Z" fill={BODY} />
        <path d="M65 46C64 64 53 79 36 87C26 74 32 54 48 50Z" fill="#fff0cf" />
        <path d="M57 19C82 12 100 32 95 62C88 50 76 47 60 48C66 40 66 28 57 19Z" fill="#ffae1f" />
        <path d="M85 29C96 38 98 50 95 62C91 55 87 52 81 50C86 43 87 36 85 29Z" fill="#e2452b" />
      </>
    ),
  },
  guacamaya: {
    name: "Guacamaya",
    color: "#e23a32",
    deep: "#b3231f",
    side: true,
    hat: [46, 20, 0.86, -4],
    eyes: [[54, 38, 9]],
    neck: [36, 74, 0.8, 14],
    ear: [30, 42],
    body: (
      <>
        <path d="M12 95C6 52 16 14 48 14C72 14 80 30 77 48C73 74 46 90 12 95Z" fill={BODY} />
        <path d="M12 95C9 76 10 60 14 46C30 54 38 66 40 84C32 90 22 93 12 95Z" fill="#ffc122" />
        <path d="M12 95C10 84 10 76 11 67C20 72 26 80 28 91C23 93 17 94 12 95Z" fill="#1f7ae0" />
        <ellipse cx="58" cy="43" rx="16" ry="14" fill="#ffe9d6" />
        <path d="M69 27C90 25 99 44 87 66C85 56 78 54 67 54C73 45 73 36 69 27Z" fill="#55617a" />
      </>
    ),
  },
  condor: {
    name: "Cóndor",
    color: "#55627a",
    deep: "#3d485d",
    lid: "#a8483f",
    side: true,
    hat: [54, 18, 0.76, -4],
    eyes: [[54, 37, 8.5]],
    neck: [44, 80, 0.7, 0],
    ear: [36, 40],
    body: (
      <>
        <path d="M8 96C8 74 22 60 44 60C68 60 82 74 82 96Z" fill={BODY} />
        <path d="M34 62C30 40 30 16 52 16C70 16 76 28 73 42C71 54 66 60 64 66Z" fill="#e58a76" />
        <path d="M46 20C46 6 66 2 78 12C76 22 66 26 54 24Z" fill="#a8483f" />
        <path d="M69 30C84 28 93 38 87 54C83 47 78 46 69 47Z" fill="#e8bd6a" />
        <path
          d="M19 66A10 10 0 0 1 32 55A11 11 0 0 1 51 54A11 11 0 0 1 69 57A9 9 0 0 1 74 70A10 10 0 0 1 58 74A12 12 0 0 1 36 75A10 10 0 0 1 19 66Z"
          fill="#fffaf0"
        />
      </>
    ),
  },
  oso: {
    name: "Oso de anteojos",
    color: "#4a3a36",
    deep: "#352926",
    dark: true,
    hat: [50, 20, 0.92, 0],
    eyes: [
      [35, 47, 8.5],
      [65, 47, 8.5],
    ],
    neck: [50, 86, 0.95, 0],
    ear: [9, 52],
    body: (
      <>
        <circle cx="21" cy="25" r="13" fill={BODY} />
        <circle cx="79" cy="25" r="13" fill={BODY} />
        <circle cx="21" cy="25" r="6" fill="#8d6b5c" />
        <circle cx="79" cy="25" r="6" fill="#8d6b5c" />
        <path
          d="M50 13C78 13 91 33 90 56C89 80 72 92 50 92C28 92 11 80 10 56C9 33 22 13 50 13Z"
          fill={BODY}
        />
        <g fill="none" stroke="#f0cf9a" strokeWidth="7">
          <circle cx="35" cy="47" r="14" />
          <circle cx="65" cy="47" r="14" />
        </g>
        <ellipse cx="50" cy="72" rx="18" ry="14" fill="#f0cf9a" />
        <path d="M43 63H57Q56 70 50 71Q44 70 43 63Z" fill="#241c1a" />
        <path
          d="M41 77Q50 83 59 77"
          fill="none"
          stroke="#241c1a"
          strokeWidth="3"
          strokeLinecap="round"
        />
      </>
    ),
  },
  titi: {
    name: "Tití cabeciblanco",
    color: "#a9714a",
    deep: "#7e5032",
    lid: BODY,
    hat: [50, 27, 0.9, 0],
    eyes: [
      [36, 54, 8.5],
      [64, 54, 8.5],
    ],
    neck: [50, 88, 0.9, 0],
    ear: [11, 57],
    body: (
      <>
        <circle cx="14" cy="56" r="12" fill={BODY} />
        <circle cx="86" cy="56" r="12" fill={BODY} />
        <circle cx="14" cy="56" r="6" fill="#e9c6a2" />
        <circle cx="86" cy="56" r="6" fill="#e9c6a2" />
        <path
          d="M50 22C76 22 87 40 86 59C85 82 69 94 50 94C31 94 15 82 14 59C13 40 24 22 50 22Z"
          fill={BODY}
        />
        <path
          d="M50 46C58 36 78 38 78 56C78 64 73 68 72 74C70 84 61 88 50 88C39 88 30 84 28 74C27 68 22 64 22 56C22 38 42 36 50 46Z"
          fill="#f0d5b5"
        />
        <path
          d="M50 48L42 37L27 41L29 31L10 32L19 21L8 11L24 12L24 1L37 9L50 -1L63 9L76 1L76 12L92 11L81 21L90 32L71 31L73 41L58 37Z"
          fill="#fffaf0"
          stroke="#d9cdb6"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <path
          d="M45 66H55L50 71Z"
          fill="#4a2f20"
          stroke="#4a2f20"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <path
          d="M38 75Q50 84 62 75"
          fill="none"
          stroke="#4a2f20"
          strokeWidth="3"
          strokeLinecap="round"
        />
      </>
    ),
  },
  rana: {
    name: "Rana dorada",
    color: "#ffc21a",
    deep: "#e39a00",
    hat: [50, 20, 0.84, 0],
    eyes: [
      [27, 31, 11],
      [73, 31, 11],
    ],
    neck: [50, 86, 0.9, 0],
    ear: [7, 50],
    body: (
      <>
        <circle cx="27" cy="31" r="18" fill={BODY} />
        <circle cx="73" cy="31" r="18" fill={BODY} />
        <path
          d="M50 30C80 30 96 45 95 62C94 82 74 92 50 92C26 92 6 82 5 62C4 45 20 30 50 30Z"
          fill={BODY}
        />
        <path d="M14 66C30 92 70 92 86 66C82 84 68 92 50 92C32 92 18 84 14 66Z" fill={DEEP} />
        <path
          d="M20 61Q50 80 80 61"
          fill="none"
          stroke={INK}
          strokeWidth="4.6"
          strokeLinecap="round"
        />
        <circle cx="45" cy="52" r="2" fill={INK} />
        <circle cx="55" cy="52" r="2" fill={INK} />
      </>
    ),
  },
  jaguar: {
    name: "Jaguar",
    color: "#f39a2d",
    deep: "#c96f0e",
    hat: [50, 20, 0.9, 0],
    eyes: [
      [34, 49, 9],
      [66, 49, 9],
    ],
    neck: [50, 87, 0.95, 0],
    ear: [9, 54],
    body: (
      <>
        <path d="M12 36C6 18 14 8 24 8C34 8 40 14 42 22Z" fill={BODY} />
        <path d="M88 36C94 18 86 8 76 8C66 8 60 14 58 22Z" fill={BODY} />
        <circle cx="23" cy="21" r="6.5" fill={INK} />
        <circle cx="77" cy="21" r="6.5" fill={INK} />
        <path
          d="M50 14C78 14 92 32 91 54C90 78 74 92 50 92C26 92 10 78 9 54C8 32 22 14 50 14Z"
          fill={BODY}
        />
        <g fill="#3a2414">
          <ellipse cx="50" cy="23" rx="4" ry="5.5" />
          <ellipse cx="37" cy="28" rx="4.4" ry="3.6" />
          <ellipse cx="63" cy="28" rx="4.4" ry="3.6" />
          <ellipse cx="17" cy="58" rx="3.6" ry="4.6" />
          <ellipse cx="83" cy="58" rx="3.6" ry="4.6" />
          <ellipse cx="24" cy="73" rx="4.4" ry="3.6" />
          <ellipse cx="76" cy="73" rx="4.4" ry="3.6" />
        </g>
        <path
          d="M50 62C64 58 71 67 69 76C67 85 58 88 50 88C42 88 33 85 31 76C29 67 36 58 50 62Z"
          fill="#fff0d6"
        />
        <path d="M41 62H59Q57 71 50 72Q43 71 41 62Z" fill="#d1475a" />
        <path
          d="M50 71V77M42 79Q47 81 50 77Q53 81 58 79"
          fill="none"
          stroke="#3a2414"
          strokeWidth="2.6"
          strokeLinecap="round"
        />
      </>
    ),
  },
  perezoso: {
    name: "Perezoso",
    color: "#9a7a5c",
    deep: "#73573e",
    dark: true,
    hat: [50, 20, 0.92, 0],
    eyes: [
      [34, 50, 7.5],
      [66, 50, 7.5],
    ],
    neck: [50, 87, 0.95, 0],
    ear: [9, 54],
    body: (
      <>
        <path
          d="M50 12C80 12 93 32 92 56C91 80 74 93 50 93C26 93 9 80 8 56C7 32 20 12 50 12Z"
          fill={BODY}
        />
        <path d="M30 17L38 27L44 13L50 26L57 13L62 27L71 17C64 11 36 11 30 17Z" fill={DEEP} />
        <path
          d="M50 31C74 29 85 42 83 57C81 75 67 84 50 84C33 84 19 75 17 57C15 42 26 29 50 31Z"
          fill="#f3dcb6"
        />
        <path d="M45 46C37 38 24 44 17 60C26 64 41 61 45 46Z" fill="#54392b" />
        <path d="M55 46C63 38 76 44 83 60C74 64 59 61 55 46Z" fill="#54392b" />
        <ellipse cx="50" cy="61" rx="7.5" ry="5.5" fill="#33221a" />
        <path
          d="M36 69Q50 80 64 69"
          fill="none"
          stroke="#33221a"
          strokeWidth="3.6"
          strokeLinecap="round"
        />
      </>
    ),
  },
  chiguiro: {
    name: "Chigüiro",
    color: "#b0703c",
    deep: "#864f25",
    side: true,
    hat: [44, 23, 0.86, -2],
    eyes: [[48, 36, 7.5]],
    neck: [32, 78, 0.85, 12],
    ear: [24, 44],
    body: (
      <>
        <path
          d="M6 96C4 62 8 34 26 22C40 14 56 18 68 24L86 28C96 30 98 40 97 50C96 64 90 70 76 70H62C58 84 46 94 34 96Z"
          fill={BODY}
        />
        <path d="M18 30C10 20 16 9 26 11C34 13 36 21 31 27Z" fill={DEEP} />
        <path d="M82 27C96 29 99 40 97 51C96 62 91 69 80 70C74 58 74 40 82 27Z" fill={DEEP} />
        <ellipse cx="89" cy="39" rx="2.6" ry="3.6" fill={INK} />
        <path
          d="M94 57Q82 62 70 57"
          fill="none"
          stroke={INK}
          strokeWidth="3"
          strokeLinecap="round"
        />
      </>
    ),
  },
  delfin: {
    name: "Delfín rosado",
    color: "#f4809c",
    deep: "#d4567a",
    side: true,
    hat: [58, 21, 0.76, 10],
    eyes: [[63, 39, 7.5]],
    neck: [48, 66, 0.68, 24],
    ear: [46, 40],
    body: (
      <>
        <path
          d="M4 88C6 74 14 68 22 68C22 42 36 17 60 17C73 17 79 26 81 36L96 44C100 47 98 52 93 52L77 54C68 66 50 70 38 78C38 86 32 94 20 97C22 89 20 86 16 85C12 84 8 85 4 88Z"
          fill={BODY}
        />
        <path d="M39 24C32 16 22 14 13 17C18 24 22 32 26 42Z" fill={DEEP} />
        <path
          d="M92 52L77 54C68 66 50 70 38 78C36 72 40 64 52 60C64 56 72 52 92 52Z"
          fill="#ffd3dc"
        />
        <path d="M44 62C44 74 50 84 60 88C64 78 62 66 56 58Z" fill={DEEP} />
      </>
    ),
  },
  iguana: {
    name: "Iguana",
    color: "#5cb531",
    deep: "#3d8a1b",
    side: true,
    hat: [52, 26, 0.82, 2],
    eyes: [[59, 41, 9]],
    neck: [40, 78, 0.75, 14],
    ear: [38, 48],
    body: (
      <>
        <path
          d="M12 96L4 84L14 80L6 66L18 64L13 48L26 48L26 32L38 35L44 20L54 28Z"
          fill="#ffb01f"
        />
        <path
          d="M10 96C12 66 24 30 54 24C74 21 92 34 96 50C97 58 92 62 84 62L62 64C58 80 44 92 10 96Z"
          fill={BODY}
        />
        <path d="M62 62C74 64 76 78 66 90C58 84 52 78 50 68Z" fill="#ffb01f" />
        <path
          d="M95 53Q80 56 68 53"
          fill="none"
          stroke="#1f4a0d"
          strokeWidth="3"
          strokeLinecap="round"
        />
        <circle cx="41" cy="61" r="6" fill={DEEP} />
      </>
    ),
  },
  ballena: {
    name: "Ballena jorobada",
    color: "#2f7fe0",
    deep: "#1d5cb0",
    side: true,
    hat: [64, 38, 0.76, 8],
    eyes: [[72, 57, 7]],
    neck: [40, 84, 0.7, 0],
    ear: [52, 56],
    body: (
      <>
        <path
          d="M20 52C18 38 20 28 12 20C6 15 2 10 3 4C12 2 20 6 24 13C28 6 37 2 46 5C46 12 41 18 34 21C30 30 34 38 42 40C56 30 78 32 90 46C98 56 97 72 88 82C76 94 48 96 34 86C24 79 21 66 20 52Z"
          fill={BODY}
        />
        <path
          d="M95 64C95 72 92 78 88 82C76 94 48 96 34 86C32 84 30 82 28 79C50 84 72 78 95 64Z"
          fill="#dcecff"
        />
        <path
          d="M44 84Q62 84 78 76M52 90Q66 89 80 82"
          fill="none"
          stroke={BODY}
          strokeWidth="2.4"
          strokeLinecap="round"
        />
        <path d="M46 68C42 78 46 90 58 97C64 88 62 76 56 68Z" fill={DEEP} />
      </>
    ),
  },
  frailejon: {
    name: "Frailejón",
    color: "#a9c46a",
    deep: "#7d9c43",
    lid: "#6a452d",
    hat: [50, 22, 0.86, 0],
    eyes: [
      [38, 60, 7.5],
      [62, 60, 7.5],
    ],
    neck: [50, 90, 0.8, 0],
    ear: [24, 62],
    body: (
      <>
        <path d="M28 46H72L75 92Q50 101 25 92Z" fill="#8a5c3c" />
        <path
          d="M25 92L23 78L31 84L34 74L42 84L50 75L58 84L66 74L69 84L77 78L75 92Q50 101 25 92Z"
          fill="#6a452d"
        />
        <g fill={DEEP}>
          <path d="M50 46C30 52 14 48 3 34C20 26 40 30 50 46Z" />
          <path d="M50 46C70 52 86 48 97 34C80 26 60 30 50 46Z" />
        </g>
        <g fill={BODY}>
          <path d="M50 48C32 42 20 28 20 12C38 14 50 28 50 48Z" />
          <path d="M50 48C68 42 80 28 80 12C62 14 50 28 50 48Z" />
        </g>
        <path d="M50 50C36 36 38 16 50 4C62 16 64 36 50 50Z" fill="#d3e597" />
        <path
          d="M44 74Q50 79 56 74"
          fill="none"
          stroke="#2f1d12"
          strokeWidth="3.4"
          strokeLinecap="round"
        />
      </>
    ),
  },
  mariposa: {
    name: "Mariposa amarilla",
    color: "#ffc814",
    deep: "#ff9410",
    hat: [50, 15, 0.7, 0],
    eyes: [
      [25, 38, 12],
      [75, 38, 12],
    ],
    neck: [50, 64, 0.62, 0],
    ear: [8, 42],
    body: (
      <>
        <path d="M48 56C34 54 17 60 17 74C17 87 29 94 38 88C45 83 48 70 48 56Z" fill={DEEP} />
        <path d="M52 56C66 54 83 60 83 74C83 87 71 94 62 88C55 83 52 70 52 56Z" fill={DEEP} />
        <path d="M48 58C46 34 32 12 15 14C2 16 0 34 6 47C12 60 30 64 48 58Z" fill={BODY} />
        <path d="M52 58C54 34 68 12 85 14C98 16 100 34 94 47C88 60 70 64 52 58Z" fill={BODY} />
        <circle cx="31" cy="76" r="4.5" fill="#ffe27a" />
        <circle cx="69" cy="76" r="4.5" fill="#ffe27a" />
        <path
          d="M48 26Q45 13 36 7M52 26Q55 13 64 7"
          stroke="#8a4b2a"
          strokeWidth="3.8"
          fill="none"
          strokeLinecap="round"
        />
        <circle cx="35.5" cy="6.5" r="3.8" fill="#8a4b2a" />
        <circle cx="64.5" cy="6.5" r="3.8" fill="#8a4b2a" />
        <rect x="44.5" y="24" width="11" height="58" rx="5.5" fill="#8a4b2a" />
      </>
    ),
  },
  cocuyo: {
    name: "Cocuyo",
    color: "#3a4f9e",
    deep: "#23305e",
    dark: true,
    lid: DEEP,
    hat: [50, 17, 0.86, 0],
    eyes: [
      [36, 40, 11],
      [64, 40, 11],
    ],
    neck: [50, 68, 0.72, 0],
    ear: [19, 42],
    body: (
      <>
        <path d="M33 56C16 50 4 60 7 73C10 83 26 82 37 68Z" fill="#9fd8e8" />
        <path d="M67 56C84 50 96 60 93 73C90 83 74 82 63 68Z" fill="#9fd8e8" />
        <path d="M32 58H68C69 78 62 95 50 95C38 95 31 78 32 58Z" fill="#ffe23d" />
        <path
          d="M34.5 73Q50 79 65.5 73M39 84Q50 89 61 84"
          stroke="#f0a800"
          strokeWidth="3.2"
          fill="none"
        />
        <path
          d="M38 16Q34 6 25 6M62 16Q66 6 75 6"
          stroke="#4a62b8"
          strokeWidth="3.8"
          fill="none"
          strokeLinecap="round"
        />
        <path
          d="M50 11C72 11 82 25 82 41C82 56 69 64 50 64C31 64 18 56 18 41C18 25 28 11 50 11Z"
          fill={BODY}
        />
        <path d="M50 11C61 11 69 14.5 74 20Q50 29 26 20C31 14.5 39 11 50 11Z" fill="#f0522d" />
        <path
          d="M45 54Q50 58.75 55 54"
          fill="none"
          stroke="#fff6e3"
          strokeWidth="3"
          strokeLinecap="round"
        />
      </>
    ),
  },
  chiva: {
    name: "Chiva",
    color: "#e5352c",
    deep: "#9e1d17",
    hat: [50, 20, 0.9, 0],
    eyes: [
      [28, 71, 9],
      [72, 71, 9],
    ],
    neck: [50, 88, 0.72, 0],
    ear: [12, 66],
    body: (
      <>
        <ellipse cx="29" cy="15" rx="12" ry="9" fill="#d9b27a" />
        <path d="M40 20C42 8 54 3 62 8C56 9 52 14 52 20Z" fill="#ffd21f" />
        <circle cx="62" cy="15" r="7" fill="#f0522d" />
        <circle cx="74" cy="15" r="7" fill="#4aa84a" />
        <rect x="13" y="19" width="74" height="7" rx="3.5" fill="#1e5fbf" />
        <path
          d="M20 82H25A5 5 0 0 1 30 87V91A5 5 0 0 1 25 96H20A5 5 0 0 1 15 91V87ZM75 82H80L85 87V91A5 5 0 0 1 80 96H75A5 5 0 0 1 70 91V87A5 5 0 0 1 75 82Z"
          fill="#4a4d57"
        />
        <path d="M17 24H83L88 52V84Q88 88 84 88H16Q12 88 12 84V52Z" fill={BODY} />
        <path d="M23 30H48.5V48H19ZM51.5 30H77L81 48H51.5Z" fill="#bfe6f5" />
        <path d="M28 30H37L31 48H22Z" fill="#fff" opacity=".55" />
        <path d="M12 52H88V58H12Z" fill="#ffc814" />
        <path
          d="M17 52l4 6 4-6z M33 52l4 6 4-6z M46 52l4 6 4-6z M59 52l4 6 4-6z M75 52l4 6 4-6z"
          fill="#1e5fbf"
        />
        <circle cx="28" cy="71" r="12" fill="#ffc814" />
        <circle cx="72" cy="71" r="12" fill="#ffc814" />
        <path
          d="M43 72Q50 78.65 57 72"
          fill="none"
          stroke="#fff6e3"
          strokeWidth="3.6"
          strokeLinecap="round"
        />
        <rect x="9" y="84" width="82" height="6" rx="3" fill="#f2e6cf" />
      </>
    ),
  },
  esmeralda: {
    name: "Esmeralda",
    color: "#1cc283",
    deep: "#0b8457",
    hat: [50, 14, 0.86, 0],
    eyes: [
      [35, 47, 8.5],
      [65, 47, 8.5],
    ],
    neck: [50, 84, 0.8, 0],
    ear: [8, 50],
    body: (
      <>
        <path d="M32 9H68L92 33V67L68 91H32L8 67V33Z" fill={BODY} />
        <g fill="#fff">
          <path d="M32 9H68L62 25H38Z" opacity=".5" />
          <path d="M8 33L32 9L38 25L24 39Z" opacity=".32" />
          <path d="M68 9L92 33L76 39L62 25Z" opacity=".2" />
          <path d="M38 25H52L24 53V39Z" opacity=".26" />
        </g>
        <g fill={DEEP}>
          <path d="M92 33V67L76 61V39Z" opacity=".4" />
          <path d="M92 67L68 91L62 75L76 61Z" opacity=".8" />
          <path d="M68 91H32L38 75H62Z" />
          <path d="M32 91L8 67L24 61L38 75Z" opacity=".7" />
        </g>
        <path
          d="M44 60Q50 65.7 56 60"
          fill="none"
          stroke="#06402c"
          strokeWidth="3.4"
          strokeLinecap="round"
        />
      </>
    ),
  },
  tinto: {
    name: "Tinto",
    color: "#17694a",
    deep: "#0f4a34",
    hat: [48, 30, 0.86, 0],
    eyes: [
      [32, 59, 9.5],
      [64, 59, 9.5],
    ],
    neck: [48, 92, 0.72, 0],
    ear: [14, 62],
    body: (
      <>
        <path
          d="M40 24Q34 17 40 11T40 3M58 24Q52 17 58 11T58 3"
          fill="none"
          stroke="#b9a58f"
          strokeWidth="5"
          strokeLinecap="round"
        />
        <path
          d="M78 45H84C100 45 100 73 82 74H75"
          fill="none"
          stroke={BODY}
          strokeWidth="7"
          strokeLinecap="round"
        />
        <path d="M14 35H82V74Q82 95 62 95H34Q14 95 14 74Z" fill="#fdf3dc" />
        <path
          d="M14 74V80Q17 95 34 95H62Q79 95 82 80V74Q80 87 62 87H34Q16 87 14 74Z"
          fill="#e6d5b2"
        />
        <ellipse cx="48" cy="35" rx="35" ry="9" fill={BODY} />
        <ellipse cx="48" cy="35" rx="29" ry="6" fill="#3a1d10" />
        <circle cx="24" cy="74" r="4.5" fill="#f58b7a" />
        <circle cx="72" cy="74" r="4.5" fill="#f58b7a" />
        <path
          d="M41.5 71Q48 77.175 54.5 71"
          fill="none"
          stroke="#17181c"
          strokeWidth="3.6"
          strokeLinecap="round"
        />
      </>
    ),
  },
};

const placed = ([x, y, size, turn]: Spot, what: ReactNode) => (
  <g transform={`translate(${x} ${y}) rotate(${turn}) scale(${size})`}>{what}</g>
);

type Outfit = {
  name: string;
  /** What it is for, as the picker says it. */
  job: string;
  /** Words about that job, one or several of them, in English and Spanish without accents. With * it is how they begin. */
  words: string;
  /** Makes room for it: above, below or to a side. */
  room?: string;
  draw: (animal: Animal) => ReactNode;
};
const ABOVE = "translate(8 16) scale(.84)";
const BELOW = "translate(5 0) scale(.9)";

/** If the words of two count the same, the first one wins: "Travel support" is support. */
export const OUTFITS: Record<string, Outfit> = {
  headset: {
    name: "Headset",
    job: "Support",
    words:
      "support* helpdesk desk ticket complaint complain* phone call hotline service incident soporte queja llamada servicio incidencia incidente atencion solicitud",
    room: ABOVE,
    draw: (animal) => <Headset {...animal} />,
  },
  beret: {
    name: "Beret",
    job: "Design and writing",
    words:
      "design* write writer writing copy copywrit* editor blog translat* language brand* content style proofread* slide presentation disen* escrib* escrit* redact* redaccion texto traduc* idioma marca contenido estilo presentacion",
    room: ABOVE,
    draw: ({ hat }) =>
      placed(
        hat,
        <>
          <path
            d="M-34 1C-46 -12 -26 -29 2 -27C30 -26 44 -14 33 -1C22 7 -22 9 -34 1Z"
            fill="#c4213a"
          />
          <path
            d="M2 -26Q2 -34 8 -35"
            stroke="#8f1226"
            strokeWidth="5"
            fill="none"
            strokeLinecap="round"
          />
          <path d="M-27 1Q0 8 27 0L25 8Q0 14 -25 8Z" fill="#8f1226" />
        </>,
      ),
  },
  tie: {
    name: "Tie",
    job: "Legal and finance",
    words:
      "legal law laws lawyer contract* compliance invoice invoicing bookkeep* tax taxes finance* financial budget* expense account accountant accounting payroll insurance audit* abogad* contrato ley leyes legales factura* finanz* financier* impuesto gasto presupuest* nomina seguro contab* contador*",
    room: BELOW,
    draw: ({ neck }) =>
      placed(
        neck,
        <>
          <path
            d="M-27 -13L0 -4L27 -13L23 7L0 -2L-23 7Z"
            fill="#fff"
            stroke="#c9ced8"
            strokeWidth="1.5"
          />
          <path d="M-7 -6H7L5 4L11 24L0 33L-11 24L-5 4Z" fill="#c4213a" />
          <path d="M-7 -6H7L5 4H-5Z" fill="#8f1226" />
        </>,
      ),
  },
  scarf: {
    name: "Scarf",
    job: "People",
    words:
      "people welcome* colleague team hiring hire recruit* candidate employee onboard* culture interview* holiday vacation equipo persona bienvenida coleg* candidat* contratacion* emplead* cultura entrevista* recursos vacacion*",
    room: BELOW,
    draw: ({ neck }) =>
      placed(
        neck,
        <>
          <path d="M-32 -12Q0 6 32 -12L29 1Q14 9 0 27Q-14 9 -29 1Z" fill="#d6222f" />
          <g fill="#fff">
            <circle cx="-15" cy="0" r="2.6" />
            <circle cx="0" cy="5" r="2.6" />
            <circle cx="15" cy="0" r="2.6" />
            <circle cx="0" cy="16" r="2.6" />
          </g>
        </>,
      ),
  },
  cap: {
    name: "Graduation cap",
    job: "Training and knowledge",
    words:
      "train training trainer course learn* teach* lesson handbook guide manual wiki knowledge policy policies curso aprend* ensen* formacion* capacitacion* guia conocimiento politica",
    room: ABOVE,
    draw: ({ hat }) =>
      placed(
        hat,
        <>
          <path d="M-23 -10H23V6Q0 14 -23 6Z" fill="#1d2a5c" />
          <path d="M0 -32L46 -15L0 2L-46 -15Z" fill="#33489c" />
          <path d="M0 -15L38 -12V4" fill="none" stroke="#ffc122" strokeWidth="4" />
          <path d="M33 2H43L45 15H31Z" fill="#ffc122" />
        </>,
      ),
  },
  helmet: {
    name: "Helmet",
    job: "Operations and software",
    words:
      "code coder coding develop* programmer software server deploy* devops infrastructure bug engineer* build* security monitor* website site operation maintenance logistics supplier repair* safety codigo desarroll* programador* servidor* desplieg* infraestructura seguridad mantenimiento logistica proveedor* operacion*",
    room: ABOVE,
    draw: ({ hat }) =>
      placed(
        hat,
        <>
          <path d="M-31 3C-32 -18 -18 -31 0 -31C18 -31 32 -18 31 3Z" fill="#ffd02b" />
          <path d="M-7 -33H7L9 3H-9Z" fill="#f0a800" />
          <path d="M-41 2H41Q43 10 36 10H-36Q-43 10 -41 2Z" fill="#f0a800" />
        </>,
      ),
  },
  glasses: {
    name: "Glasses",
    job: "Data and research",
    words:
      "data database dataset number analy* report* spreadsheet excel chart metric kpi dashboard statistic* sql research* forecast* dato numero informe hoja anali* grafico grafica metrica estadistic* investiga* prevision",
    draw: ({ side, dark, eyes, ear }) => {
      const [first, second] = eyes;
      if (!first) return null;
      const [x, y, radius] = first;
      return (
        <g fill="none" stroke={dark ? "#ff6a3d" : INK} strokeWidth="5.2" strokeLinecap="round">
          {side ? <path d={`M${x - radius - 4} ${y - 1}L${ear[0] - 2} ${y - 6}`} /> : null}
          {second ? (
            <path
              d={`M${x + radius + 4} ${y - 2}Q50 ${y - 7} ${second[0] - radius - 4} ${y - 2}`}
            />
          ) : null}
          {eyes.map(([at]) => (
            <circle key={at} cx={at} cy={y} r={radius + 4.5} />
          ))}
        </g>
      );
    },
  },
  orchid: {
    name: "Orchid",
    job: "Customers and sales",
    words:
      "customer client sale sales seller marketing campaign offer partner newsletter social cliente venta vendedor* campana oferta socio",
    room: "translate(5 9) scale(.9)",
    draw: ({ side, hat: [x, y, size] }) =>
      placed(
        [side ? x - 15 * size : x + 27 * size, y + 4, size * 0.95, side ? -12 : 12],
        <>
          <g fill="#d9a3ef">
            <ellipse cx="0" cy="-15" rx="6.5" ry="13" />
            <ellipse cx="-13" cy="9" rx="6" ry="12" transform="rotate(50 -13 9)" />
            <ellipse cx="13" cy="9" rx="6" ry="12" transform="rotate(-50 13 9)" />
          </g>
          <g fill="#b763dc">
            <ellipse cx="-14" cy="-4" rx="13" ry="9.5" />
            <ellipse cx="14" cy="-4" rx="13" ry="9.5" />
          </g>
          <path d="M-9 0Q0 -7 9 0Q11 14 0 18Q-11 14 -9 0Z" fill="#7d1d9e" />
          <circle cx="0" cy="3" r="4.5" fill="#ffc122" />
        </>,
      ),
  },
  hat: {
    name: "Hat",
    job: "Travel and field work",
    words:
      "travel* trip flight ferry ferries hotel booking itinerar* map route tour event outdoor weather viaj* vuelo reserva* itinerari* mapa ruta excursion* evento clima",
    room: ABOVE,
    draw: ({ hat }) =>
      placed(
        hat,
        <>
          <path
            d="M-24 1C-23 -18 -19 -27 -11 -28Q-5 -29 0 -24Q5 -29 11 -28C19 -27 23 -18 24 1Z"
            fill="#fdf0cb"
          />
          <path d="M-22.6 -12C-10 -7 10 -7 22.6 -12L24 1Q0 7 -24 1Z" fill="#241a14" />
          <path d="M-23.4 -6.5Q0 -1.5 23.4 -6.5" fill="none" stroke="#fdf0cb" strokeWidth="2.6" />
          <path
            d="M-50 -7C-38 2 -24 -1 0 -1C24 -1 38 2 50 -7C47 8 26 12 0 12C-26 12 -47 8 -50 -7Z"
            fill="#fdf0cb"
          />
          <path
            d="M-50 -7C-47 8 -26 12 0 12C26 12 47 8 50 -7C47 3 26 7.5 0 7.5C-26 7.5 -47 3 -50 -7Z"
            fill="#241a14"
          />
        </>,
      ),
  },
};

function Headset({ side, hat, ear: [x, y] }: Animal) {
  const cup = (at: number, width: number) => (
    <>
      <rect x={at - width / 2 - 1} y={y - 11} width={width + 2} height="24" rx="6" fill={INK} />
      <rect
        x={at - width / 2 + 1.5}
        y={y - 6}
        width={width - 3}
        height="14"
        rx="3"
        fill="#ff6a3d"
      />
    </>
  );
  const band = side
    ? `M${x} ${y - 6}C${x - 4} ${hat[1] + 6} ${x + 2} ${hat[1] - 6} ${hat[0] + 3} ${hat[1] - 5}`
    : `M${x} ${y}C${x} ${hat[1] - 22} ${100 - x} ${hat[1] - 22} ${100 - x} ${y}`;
  const arm = side
    ? `M${x} ${y + 8}Q${x + 6} ${y + 24} ${x + 22} ${y + 22}`
    : `M${100 - x} ${y + 10}Q${92 - x} ${y + 32} 66 ${y + 32}`;
  return (
    <>
      <g fill="none" stroke={INK} strokeLinecap="round">
        <path d={band} strokeWidth="5.8" />
        <path d={arm} strokeWidth="3.6" />
      </g>
      <circle cx={side ? x + 23 : 64} cy={y + (side ? 22 : 32)} r="4.4" fill="#ff6a3d" />
      {cup(x, side ? 13 : 10)}
      {side ? null : cup(100 - x, 10)}
    </>
  );
}

const ACCENTS = /[\u0300-\u036f]/g;
const wordsOf = (text: string) =>
  text
    .normalize("NFD")
    .replace(ACCENTS, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

const KNOWN = Object.entries(OUTFITS).map(([id, { words }]) => {
  const all = words.split(" ");
  return {
    id,
    whole: new Set(
      all.flatMap((word) => [word, `${word}s`, /[^aeiol]$/.test(word) ? `${word}es` : word]),
    ),
    begins: all.filter((word) => word.endsWith("*")).map((word) => word.slice(0, -1)),
  };
});

/** What goes with a job, by the words that describe it. Its name counts more. Nothing, if they say nothing known. */
export function outfitFor(name: string, about = ""): string {
  const named = wordsOf(name);
  const described = wordsOf(about);
  let best = "none";
  let most = 0;
  for (const { id, whole, begins } of KNOWN) {
    const fits = (word: string) => whole.has(word) || begins.some((one) => word.startsWith(one));
    const score = named.filter(fits).length * 3 + described.filter(fits).length;
    if (score > most) [best, most] = [id, score];
  }
  return best;
}

/** They look around at work, and are half closed while they wait for an answer. */
const Eyes = ({ at, waits, lid }: { at: Animal["eyes"]; waits: boolean; lid: string }) => (
  <g className="eyes">
    {at.map(([x, y, radius]) => (
      <g key={x}>
        <circle cx={x} cy={y} r={radius} fill={CREAM} />
        <circle className="pupil" cx={x + radius * 0.16} cy={y} r={radius * 0.56} fill={INK} />
        {waits ? (
          <path
            d={`M${x - radius - 0.6} ${y}A${radius + 0.6} ${radius + 0.6} 0 0 1 ${x + radius + 0.6} ${y}Z`}
            fill={lid}
          />
        ) : null}
      </g>
    ))}
  </g>
);

const STRAW = "#f0b93e";
const THATCH = "#d6932a";

/** Assistant: the house where the others live. The light in its door comes and goes while it works. */
export const Maloka = ({ waits }: { waits: boolean }) => (
  <>
    <path d="M16 66H84V88Q84 93 79 93H21Q16 93 16 88Z" fill="#b5713a" />
    <path d="M22 70V92M30 70V92M70 70V92M78 70V92" stroke="#8a5126" strokeWidth="2.6" />
    <path d="M37 93V80A13 13 0 0 1 63 80V93Z" fill="#5a3312" />
    <g className="door">
      <path d="M37 93V80A13 13 0 0 1 63 80V93Z" fill="#ffc933" />
      <path d="M43 93V83A7 7 0 0 1 57 83V93Z" fill="#fff1b8" />
    </g>
    <path
      d="M50 9C57 9 60 13 66 17C82 27 93 44 97 62C98 68 94 73 88 72Q83 78 76 73Q70 79 63 73Q57 79 50 73Q43 79 37 73Q30 79 24 73Q17 78 12 72C6 73 2 68 3 62C7 44 18 27 34 17C40 13 43 9 50 9Z"
      fill={STRAW}
    />
    <path
      d="M50 9C57 9 60 13 66 17C71 20 75.5 24 79.5 28.5Q74 34 67 29.5Q59 36 50 30Q41 36 33 29.5Q26 34 20.5 28.5C24.5 24 29 20 34 17C40 13 43 9 50 9Z"
      fill={THATCH}
    />
    <path d="M41 10Q50 1 59 10L57 15Q50 18 43 15Z" fill="#17694a" />
    <path
      d="M14 52L10 62M24 58L22 66M86 52L90 62M76 58L78 66"
      stroke={THATCH}
      strokeWidth="3"
      strokeLinecap="round"
    />
    <Eyes
      at={[
        [38, 48, 9.5],
        [62, 48, 9.5],
      ]}
      waits={waits}
      lid={THATCH}
    />
    <path
      d="M44 60Q50 65.7 56 60"
      fill="none"
      stroke="#5a3312"
      strokeWidth="3.4"
      strokeLinecap="round"
    />
  </>
);

/** One of them. Its colors are --body and --deep. */
export function Character({
  animal,
  outfit,
  waits,
}: {
  animal: Animal;
  outfit: string;
  /** For an answer, with its eyes half closed. */
  waits: boolean;
}) {
  const wears = Object.hasOwn(OUTFITS, outfit) ? OUTFITS[outfit] : undefined;
  return (
    <g transform={outfit === "headset" && animal.side ? undefined : wears?.room}>
      {animal.body}
      <Eyes at={animal.eyes} waits={waits} lid={animal.lid ?? (animal.dark ? "#6b4a3c" : DEEP)} />
      {wears?.draw(animal)}
    </g>
  );
}
