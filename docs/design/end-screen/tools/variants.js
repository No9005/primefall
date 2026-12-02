const POSE = {
  v: {
    max:   { armF: -168, armB: 160, head: -12, stretch: 1.06, padDy: -2, padL: 8, padR: -8, armFront: 1 },
    tilly: { armF: -160, armB: 150, head: -14, stretch: 1.05, core: 1.8, pony: 14, g1: 60, g2: 90, g3: 30, claw: 1, padDy: -1 },
    kit:   { armF: -168, armB: 150, head: -12, stretch: 1.05, hood: 0, cape: 14, armFront: 1 }
  },
  dA: {
    max:   { armF: 12, armB: 4, head: 16, lean: 6, crouch: 3, padDy: 2, padL: -12, padR: 12, grey: .22, cigarOff: 1 },
    tilly: { armF: 10, armB: 0, head: 16, lean: 6, crouch: 3, core: .3, g1: -120, g2: 150, g3: 40, claw: .1, grey: .22, pony: -10 },
    kit:   { armF: 12, armB: 2, head: 16, lean: 6, crouch: 3, grey: .22, cape: 2, hood: 0 }
  },
  dB: {
    max:   { armF: 40, armB: -30, head: 26, lean: 10, crouch: 7, padDy: 3, padL: -14, padR: 14, grey: .35, cigarOff: 1, armFront: 1 },
    tilly: { armF: 30, armB: -10, head: 24, lean: 9, crouch: 7, core: .15, g1: -120, g2: 150, g3: 40, claw: .1, grey: .35, pony: -20 },
    kit:   { armF: 40, armB: -30, head: 24, lean: 9, crouch: 7, grey: .35, cape: 0, hood: 0 }
  }
};
// A draw: neither side won. Upright, spent, a shrug; nobody cheers and nobody is down.
POSE.n = {
  max:   { armF: -8, armB: 40, head: 6, lean: 2, crouch: 1, padDy: -5, padL: 10, padR: -10, armFront: 1 },
  tilly: { armF: -6, armB: 44, head: 8, lean: 1, crouch: 1, core: .7, pony: 4, g1: -120, g2: 150, g3: 40, claw: .3, padDy: -4 },
  kit:   { armF: -10, armB: 40, head: 8, lean: 2, crouch: 1, cape: 6, hood: 0 }
};
const lineup = (set, y, dx, flipRight = true) => [
  { hero: 'controller', pose: set.tilly, x: 160 - dx, y, flip: false },
  { hero: 'assassin', pose: set.kit, x: 160 + dx, y, flip: flipRight },
  { hero: 'bruiser', pose: set.max, x: 160, y: y + 3, flip: false }   // the player's Hero in the middle, a little in front
];
const sparksGold = (g, u) => { for (let i = 0; i < 70; i++) { const x = 20 + u.rnd() * 280, y = 14 + u.rnd() * 120, big = u.rnd() < .25; u.rect(g, x, y, big ? 2 : 1, big ? 2 : 1, u.rnd() < .4 ? '#fff4c8' : u.rnd() < .5 ? '#ffd070' : '#ffb040'); } };
const VARIANTS = {
  vA: { // the light is back: the whole room warm and bright
    void: '#0c0a14', ring: 1, text: .4, guideDead: false, beam: 1, seed: 11,
    ambient: '#8e8aa4', vignette: .5,
    lights: [
      { x: 160, y: 84, color: '#ffe2a0', alpha: .85, scale: 2.1 },
      { x: 160, y: 118, color: '#ffeccc', alpha: .6, scale: 1.9 },
      { x: 60, y: 80, color: '#ffc870', alpha: .35, scale: 1.3 }, { x: 260, y: 80, color: '#ffc870', alpha: .35, scale: 1.3 }
    ],
    lampLight: { color: '#ffd070', alpha: .7, scale: .9 }, lampGlow: .9, lampGlowColor: '#ffd070',
    coreGlow: [{ color: '#fff6d0', alpha: .55, scale: .8 }, { color: '#ffd878', alpha: .25, scale: 1.6 }], orbWhite: .6,
    rays: { n: 9, color: [255, 224, 150], a: .09, reach: 150 },
    extra: sparksGold, heroTint: 'rgba(255,214,150,.10)', heroRim: true, rimRGB: [255, 238, 190], rimA: .65,
    heroes: lineup(POSE.v, 140, 52)
  },
  vB: { // backlight: the core blazes behind them, hard rim light
    void: '#07060d', ring: 1, text: .35, guideDead: false, beam: 1, seed: 12,
    ambient: '#3a3656', vignette: 1,
    lights: [
      { x: 160, y: 80, color: '#fff0c0', alpha: .8, scale: 2.0 },
      { x: 160, y: 112, color: '#ffc870', alpha: .7, scale: 1.8 }
    ],
    lampLight: { color: '#ffd070', alpha: .45, scale: .8 }, lampGlow: .7, lampGlowColor: '#ffd070',
    coreGlow: [{ color: '#ffffff', alpha: .7, scale: .75 }, { color: '#ffe090', alpha: .3, scale: 1.5 }], orbWhite: 1,
    rays: { n: 14, color: [255, 236, 170], a: .3, reach: 190 },
    extra: sparksGold, heroTint: 'rgba(40,30,50,.35)', heroRim: true, rimRGB: [255, 232, 160], rimA: .95,
    heroes: lineup(POSE.v, 140, 52)
  },
  dA: { // the current is gone: standing, spent, in the dark
    void: '#05050a', ring: .25, text: .25, guideDead: true, beam: 0, seed: 21,
    ambient: '#1a1d2e', vignette: 1,
    lights: [
      { x: 160, y: 84, color: '#4a3a88', alpha: .35, scale: 1.2 },
      { x: 160, y: 124, color: '#7a8cc8', alpha: .6, scale: 1.5 }
    ],
    lampLight: { color: '#ff4a3a', alpha: .75, scale: .8 }, lampGlow: .9, lampGlowColor: '#ff3a2a',
    orbDark: '#0b0a14',
    heroTint: 'rgba(14,20,50,.2)', heroRim: false,
    extra: (g, u) => { for (let i = 0; i < 18; i++) u.rect(g, 20 + u.rnd() * 280, 20 + u.rnd() * 120, 1, 1, u.rnd() < .5 ? '#6a7298' : '#9a5a48'); },
    heroes: lineup(POSE.dA, 140, 50)
  },
  dB: { // alarm: red light, kneeling, sparks and smoke
    void: '#040307', ring: .2, text: .2, guideDead: true, beam: 0, seed: 22,
    ambient: '#15121c', vignette: 1,
    lights: [
      { x: 160, y: 70, color: '#ff3020', alpha: .75, scale: 2.2 },
      { x: 160, y: 124, color: '#ff4a30', alpha: .55, scale: 1.6 }
    ],
    lampLight: { color: '#ff3a2a', alpha: .9, scale: 1.0 }, lampGlow: 1, lampGlowColor: '#ff3a2a',
    orbDark: '#0b0a14',
    heroTint: 'rgba(40,10,20,.2)', heroRim: true, rimRGB: [255, 90, 64], rimA: .8,
    extra: (g, u) => {
      for (let i = 0; i < 26; i++) { const x = 40 + u.rnd() * 240, y = 20 + u.rnd() * 110; u.rect(g, x, y, 1, 1, u.rnd() < .5 ? '#ff8a2a' : '#ffd070'); }
      for (let i = 0; i < 9; i++) { const x = 70 + u.rnd() * 180, y = 30 + u.rnd() * 90, w = 16 + u.rnd() * 22; u.rect(g, x, y, w, 5, 'rgba(60,40,50,.18)'); u.rect(g, x + 3, y - 2, w - 6, 3, 'rgba(70,46,56,.14)'); }
    },
    heroes: lineup(POSE.dB, 140, 50)
  }
};
const ROOM = { ceil: '#2b3044', strip: '#7580a0', floorA: '#566079', floorB: '#4d566e', floorRust: '#5e5262', grout: '#2e3449', wall: '#475069', seam: '#2b3248', beam: '#6c7794', beamLo: '#323a52', recess: '#2a3044', hazA: '#e0aa2e', hazB: '#1c1b24', side: '#3d465e', sideHi: '#566079', lamp: '#fff0c0', fog: '#8a86a6', fogA: .4, stencil: '#9c7c2c' };
const noGrey = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v]).filter(([k]) => k !== 'grey'));
const POSE2 = { dB: { max: noGrey(POSE.dB.max), tilly: noGrey(POSE.dB.tilly), kit: noGrey(POSE.dB.kit) } };
VARIANTS.vF = {
  frontal: true, room: ROOM, void: '#07060d', text: 0, ring: 0, seed: 12, vignette: .8, zoneY: 120, zoneTint: [255, 214, 140], orbY: 62,
  ambient: '#4c4868', beam: 1, beamColor: 'rgba(255,232,170,A)',
  orb: ['#ffc860', '#ffe49a', '#fff4d0', '#ffffff'],
  lights: [{ x: 160, y: 62, color: '#fff0c0', alpha: .85, scale: 2.3 }, { x: 160, y: 122, color: '#ffc870', alpha: .85, scale: 1.9 }, { x: 40, y: 70, color: '#ffc870', alpha: .3, scale: 1.2 }, { x: 280, y: 70, color: '#ffc870', alpha: .3, scale: 1.2 }],
  lampLight: { color: '#ffd070', alpha: .4, scale: .5 }, lampGlow: .6, lampGlowColor: '#ffd070',
  coreGlow: [{ color: '#ffffff', alpha: .6, scale: .7 }, { color: '#ffe090', alpha: .3, scale: 1.4 }],
  rays: { n: 14, color: [255, 236, 170], a: .22, reach: 190 },
  extra: sparksGold, heroRim: true, rimRGB: [255, 232, 160], rimA: .9,
  heroes: lineup(POSE.v, 134, 54)
};
VARIANTS.dF = {
  frontal: true, room: ROOM, void: '#040307', text: 0, ring: 0, seed: 22, vignette: .8, zoneY: 120, zoneTint: [120, 40, 50], orbY: 62, orbDead: true, clawOpen: 25,
  ambient: '#1c1824', beam: 0,
  lights: [{ x: 160, y: 120, color: '#ff3a28', alpha: .6, scale: 1.7 }, { x: 160, y: 56, color: '#7a60b0', alpha: .22, scale: 1.2 }],
  lampLight: { color: '#ff3020', alpha: .55, scale: .55 }, lampGlow: .8, lampGlowColor: '#ff3a2a',
  heroRim: true, rimRGB: [255, 100, 70], rimA: .75,
  extra: (g, u) => {
    for (let i = 0; i < 22; i++) { const x = 156 + u.rnd() * 10 + (i % 5) * (u.rnd() - .5) * 8, y = 48 + u.rnd() * 70; u.rect(g, x, y, 1, 1, u.rnd() < .5 ? '#ff8a2a' : '#ffd070'); }
    for (let i = 0; i < 9; i++) { const x = 80 + u.rnd() * 160, y = 60 + u.rnd() * 60, w = 16 + u.rnd() * 22; u.rect(g, x, y, w, 5, 'rgba(60,40,50,.18)'); u.rect(g, x + 3, y - 2, w - 6, 3, 'rgba(70,46,56,.14)'); }
  },
  heroes: lineup(POSE2.dB, 134, 54)
};

VARIANTS.nF = {   // draw: the core stuck half-lit, the hall in neutral cold light
  frontal: true, room: ROOM, void: '#07060d', text: 0, ring: 0, seed: 31, vignette: .9, zoneY: 120, zoneTint: [150, 165, 200], orbY: 62, clawOpen: 10,
  ambient: '#2c2e44', beam: .35, beamColor: 'rgba(170,190,255,A)',
  orb: ['#5a6ea4', '#8aa0d4', '#c4d4ff', '#eef3ff'],
  lights: [{ x: 160, y: 62, color: '#a8bcf0', alpha: .6, scale: 1.7 }, { x: 160, y: 122, color: '#9aaee0', alpha: .55, scale: 1.7 }],
  lampLight: { color: '#e0b060', alpha: .3, scale: .5 }, lampGlow: .5, lampGlowColor: '#e0b060',
  coreGlow: [{ color: '#d8e4ff', alpha: .35, scale: .6 }],
  extra: (g, u) => { for (let i = 0; i < 24; i++) u.rect(g, 20 + u.rnd() * 280, 14 + u.rnd() * 120, 1, 1, u.rnd() < .5 ? '#c4d4ff' : '#8aa0d4'); },
  heroRim: true, rimRGB: [200, 214, 255], rimA: .7,
  heroes: lineup(POSE.n, 134, 54)
};

// The halls without Heroes, for the game's end scene (make-end-art.py): the Heroes, the sparks and the smoke are live there. The contact shadows stay in the picture.
const hallShadows = (g, u) => { for (const [x, y] of [[106, 134], [160, 137], [214, 134]]) { g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(x - 15, y - 2, 30, 4); g.fillRect(x - 11, y - 4, 22, 8); g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(x - 11, y - 3, 22, 6); } };
for (const [hall, from] of [['hallV', 'vF'], ['hallD', 'dF'], ['hallN', 'nF']]) VARIANTS[hall] = Object.assign({}, VARIANTS[from], { heroes: [], extra: undefined, after: hallShadows });
