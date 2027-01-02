import type { ReactNode } from "react";

/** Places of Colombia, drawn with the colors of the theme: see .company-background in simple.css. The sky is left to the page. */
export const SCENES: Record<string, { name: string; draw: () => ReactNode }> = {
  cocora: { name: "Cocora", draw: Cocora },
  amazon: { name: "Amazon", draw: Amazon },
  paramo: { name: "Páramo", draw: Paramo },
  tayrona: { name: "Tayrona", draw: Tayrona },
  llanos: { name: "Llanos", draw: Llanos },
};

/** All of them stand at the foot of the page, which shows more sky when it is taller. */
export const Scene = ({ name }: { name: string }) => (
  <svg
    viewBox="0 0 1600 900"
    preserveAspectRatio="xMidYMax slice"
    aria-hidden
    className="size-full"
  >
    <g className="scene-stars">
      {STARS.map(([x, y, r]) => (
        <circle key={x} cx={x} cy={y} r={r} />
      ))}
    </g>
    {SCENES[name]?.draw()}
  </svg>
);

const STARS = [
  [90, 210, 2],
  [205, 90, 2.5],
  [330, 260, 1.5],
  [420, 130, 2],
  [560, 60, 1.5],
  [1010, 80, 2],
  [1130, 190, 1.5],
  [1240, 70, 2.5],
  [1385, 300, 2],
  [1480, 130, 2],
  [1555, 240, 1.5],
] as const;

/** The leaves of a palm around 0,0, each a curve out and back. */
const leaves = (length: number, angles: readonly number[], fall: number) =>
  angles
    .map((angle) => {
      const turn = (angle * Math.PI) / 180;
      const x = Math.cos(turn) * length;
      const y = -Math.sin(turn) * length * 0.7;
      const tip = `${Math.round(x)} ${Math.round(y + length * fall)}`;
      const over = `${Math.round(x * 0.6)} ${Math.round(y - length * 0.16)}`;
      const under = `${Math.round(x * 0.5)} ${Math.round(y + length * 0.12)}`;
      return `M0 0Q${over} ${tip}Q${under} 0 0Z`;
    })
    .join("");

const WAX = leaves(46, [-25, 5, 35, 65, 90, 115, 145, 175, 205], 0.34);
const COCONUT = leaves(120, [-20, 12, 45, 80, 115, 150, 185, 205], 0.42);
const MORICHE = leaves(34, [-40, -10, 20, 50, 75, 105, 130, 160, 190, 220], 0.12);

const Palm = ({ x, y, tall, size = 1 }: { x: number; y: number; tall: number; size?: number }) => (
  <g transform={`translate(${x} ${y}) scale(${size})`}>
    <path d={`M-3 0Q0 ${-tall / 2}-1.5 ${-tall}h3Q4 ${-tall / 2} 4 0Z`} />
    <path d={WAX} transform={`translate(0 ${-tall})`} />
  </g>
);

function Cocora() {
  return (
    <>
      <circle className="scene-sun" cx="1262" cy="285" r="56" />
      <path
        className="scene-far"
        d="M0 640Q130 520 250 560T470 500Q590 430 700 520T940 540Q1080 450 1210 520T1420 500Q1520 470 1600 540V900H0Z"
      />
      <path
        className="scene-mid"
        d="M0 720Q180 590 360 650T690 670Q860 590 1020 660T1330 630Q1480 580 1600 660V900H0Z"
      />
      <g className="scene-mid">
        <Palm x={610} y={670} tall={62} size={0.8} />
        <Palm x={655} y={675} tall={90} size={0.8} />
        <Palm x={1000} y={660} tall={70} size={0.8} />
      </g>
      <path className="scene-near" d="M0 770Q260 660 520 745T1010 760Q1300 670 1600 760V900H0Z" />
      <g className="scene-tall">
        <Palm x={135} y={745} tall={330} />
        <Palm x={215} y={735} tall={250} />
        <Palm x={330} y={735} tall={300} />
        <Palm x={1265} y={735} tall={270} />
        <Palm x={1390} y={740} tall={350} />
        <Palm x={1470} y={745} tall={230} />
      </g>
      <path className="scene-front" d="M0 840Q380 770 800 835T1600 820V900H0Z" />
    </>
  );
}

/** The tops of trees from one side to the other. */
const canopy = (from: number, tops: readonly number[], foot = 900) => {
  const step = 1600 / tops.length;
  return `M0 ${foot}V${from}${tops
    .map(
      (top, n) => `Q${Math.round((n + 0.5) * step)} ${top} ${Math.round((n + 1) * step)} ${from}`,
    )
    .join("")}V${foot}Z`;
};

function Amazon() {
  return (
    <>
      <circle className="scene-sun" cx="335" cy="300" r="56" />
      <path
        className="scene-far"
        d={canopy(590, [520, 545, 500, 540, 515, 550, 505, 535, 500, 545, 510, 540, 520, 505])}
      />
      <path
        className="scene-mid"
        d={canopy(650, [560, 590, 540, 600, 570, 610, 575, 590, 550, 580, 545])}
      />
      <path
        className="scene-water"
        d="M760 655Q900 668 860 690T640 735Q520 770 760 805T1010 900H300Q380 830 330 790T560 705Q740 680 700 655Z"
      />
      {/* A maloka on the bank, with its fire lit. */}
      <path className="scene-front" d="M1040 745 1190 585 1340 745Z" />
      <path className="scene-tall" d="M1075 745H1305V790H1075Z" />
      <path className="scene-sun" d="M1165 790V752Q1190 728 1215 752V790Z" />
      <path className="scene-near" d="M0 900V700Q60 640 130 690T270 740Q360 770 330 810T290 900Z" />
      <path
        className="scene-near"
        d="M1600 900V690Q1540 640 1480 700T1380 780Q1200 770 1040 790T900 840Q960 860 1010 900Z"
      />
      <g className="scene-tall">
        <Palm x={105} y={760} tall={250} size={1.3} />
        <Palm x={1500} y={770} tall={300} size={1.3} />
        <Palm x={1420} y={780} tall={170} size={1.2} />
      </g>
      <path
        className="scene-front"
        d="M0 900V820Q80 770 150 830T300 900ZM1600 900V800Q1500 790 1450 845T1300 900Z"
      />
      <g className="scene-sun">
        <Bird x={1235} y={330} size={1.2} />
        <Bird x={1300} y={370} size={0.9} />
      </g>
    </>
  );
}

const Bird = ({ x, y, size }: { x: number; y: number; size: number }) => (
  <path
    transform={`translate(${x} ${y}) scale(${size})`}
    d="M0 0Q-14-20-38-16Q-18-8-6 8Q-2 14 2 8Q14-10 36-14Q12-20 0 0Z"
  />
);

const ROSETTE = leaves(64, [-8, 12, 32, 52, 72, 90, 108, 128, 148, 168, 188], 0);

/** Frailejón: it only grows up here. */
const Frailejon = ({ x, y, tall, size = 1 }: Parameters<typeof Palm>[0]) => (
  <g transform={`translate(${x} ${y}) scale(${size})`}>
    <path
      className="scene-front"
      d={`M-17 0Q-22 ${-tall / 2}-15 ${-tall}H15Q22 ${-tall / 2} 17 0Z`}
    />
    <g transform={`translate(0 ${-tall})`}>
      <path className="scene-tall" d="M-22-30Q-26-70-34-92M4-30Q4-80 2-106M24-30Q30-66 40-84" />
      <g className="scene-sun">
        <circle cx="-34" cy="-94" r="7" />
        <circle cx="2" cy="-108" r="7" />
        <circle cx="40" cy="-86" r="7" />
      </g>
      <path className="scene-tall" d={ROSETTE} />
      <path className="scene-front" d="M-40 2Q0 34 40 2Q0 14-40 2Z" />
    </g>
  </g>
);

function Paramo() {
  return (
    <>
      <circle className="scene-sun" cx="1262" cy="270" r="50" />
      <path
        className="scene-far"
        d="M0 560 110 470 190 520 325 395 430 510 510 570 640 600 800 630 960 600 1070 580 1160 520 1275 425 1370 520 1480 450 1600 540V900H0Z"
      />
      <path
        className="scene-mid"
        d="M0 690Q200 610 400 660T820 680Q1040 610 1240 660T1600 650V900H0Z"
      />
      <path
        className="scene-water"
        d="M520 745Q660 712 830 724T1110 752Q1000 792 800 790T520 745Z"
      />
      <path
        className="scene-near"
        d="M0 760Q220 700 430 745Q560 800 800 802T1160 752Q1380 700 1600 750V900H0Z"
      />
      <Frailejon x={420} y={775} tall={70} size={0.6} />
      <Frailejon x={1180} y={780} tall={90} size={0.6} />
      <Frailejon x={1265} y={790} tall={60} size={0.7} />
      <Frailejon x={140} y={840} tall={170} size={1.15} />
      <Frailejon x={290} y={850} tall={90} />
      <Frailejon x={1440} y={845} tall={190} size={1.15} />
      <path className="scene-front" d="M0 840Q300 790 640 850T1180 850Q1400 800 1600 830V900H0Z" />
    </>
  );
}

function Tayrona() {
  return (
    <>
      <circle className="scene-sun" cx="345" cy="285" r="56" />
      {/* The Sierra Nevada, with snow above the sea. */}
      <path
        className="scene-far"
        d="M560 690Q820 650 980 590T1170 470L1235 400 1275 440 1335 365 1410 455 1470 420Q1540 500 1600 530V690Z"
      />
      <path
        className="scene-snow"
        d="M1196 442 1235 400 1275 440 1335 365 1390 431 1358 424 1334 446 1304 424 1274 468 1238 436Z"
      />
      <path className="scene-mid" d="M860 690Q1060 620 1230 640T1600 590V690Z" />
      <path className="scene-water" d="M0 682H1600V900H0Z" />
      <path
        className="scene-mid"
        d="M140 730h250q20 5 0 10H140q-20-5 0-10ZM620 764h330q20 5 0 10H620q-20-5 0-10ZM360 800h200q20 5 0 10H360q-20-5 0-10Z"
      />
      <path
        className="scene-near"
        d="M1030 800Q1040 720 1130 715T1230 770Q1260 690 1370 685T1500 760Q1540 720 1600 720V900H1000Z"
      />
      <path
        className="scene-front"
        d="M1600 900V800Q1420 790 1250 830T900 900ZM0 900V800Q160 800 300 845T560 900Z"
      />
      <g className="scene-tall">
        <path d="M250 835Q270 640 372 470L385 477Q304 660 286 840Z" />
        <path d={COCONUT} transform="translate(379 474) scale(.85)" />
        <path d="M345 855Q380 740 345 640L357 637Q404 740 374 858Z" />
        <path d={COCONUT} transform="translate(351 639) scale(.6)" />
      </g>
    </>
  );
}

function Llanos() {
  return (
    <>
      <circle className="scene-sun" cx="1030" cy="690" r="112" />
      <path
        className="scene-far"
        d={canopy(655, [625, 640, 615, 640, 630, 645, 620, 640, 625, 642], 700)}
      />
      <path className="scene-mid" d="M0 655H1600V900H0Z" />
      <path
        className="scene-water"
        d="M560 720Q800 690 1040 706T1440 722Q1260 752 1000 750T560 720Z"
      />
      <g className="scene-tall">
        <Moriche x={290} y={745} tall={210} />
        <Moriche x={365} y={740} tall={150} />
        <Moriche x={425} y={745} tall={185} />
        <Moriche x={1330} y={750} tall={170} />
      </g>
      <path className="scene-near" d="M0 745Q300 720 620 750T1180 765Q1400 735 1600 750V900H0Z" />
      <g className="scene-tall">
        <Chiguiro x={700} y={800} />
        <Chiguiro x={830} y={806} size={0.62} />
      </g>
      <path className="scene-front" d="M0 835Q400 790 800 838T1600 820V900H0Z" />
      <g className="scene-tall">
        <Bird x={1215} y={330} size={0.9} />
        <Bird x={1275} y={295} size={0.7} />
        <Bird x={1320} y={340} size={0.6} />
      </g>
    </>
  );
}

const Moriche = ({ x, y, tall }: { x: number; y: number; tall: number }) => (
  <g transform={`translate(${x} ${y})`}>
    <path d={`M-4 0V${-tall}H4V0Z`} />
    <path d={MORICHE} transform={`translate(0 ${-tall}) scale(1.5)`} />
  </g>
);

/** A capybara, as they are called there. */
const Chiguiro = ({ x, y, size = 1 }: { x: number; y: number; size?: number }) => (
  <path
    transform={`translate(${x} ${y}) scale(${size})`}
    d="M-52 0V-22Q-62-34-56-52Q-46-74-8-74Q14-74 26-82Q28-92 36-92Q42-92 42-84Q62-82 68-70Q72-56 62-50Q50-46 40-44Q36-30 30-24V0H18V-20H-32V0Z"
  />
);
