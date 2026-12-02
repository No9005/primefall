// Appended to every rig in tools/rigs/ by export.mjs. It turns the rig's clips into separate layers per frame:
// the figure, the effects behind it and the effects in front of it. The tile and the Squad ring are not drawn.

// The three end-screen clips (docs/design/end-screen); `rim` is a light on the top edges of the figure (gold for the win, red for the defeat, cold for the draw), baked in because a filter would be slow on a phone. Each rig lists the pose of its Hero in END_POSES; the loops are built here from them.
// cheer: arms up, two hops per 880 ms loop, arms and head swing; kneel: head down, kneeling, slow breathing; shrug: shoulders up, hands out, now and then a bigger lift.
function endClips() {
  if (typeof END_POSES === 'undefined') return [];
  const hold = (base, dur) => { const t = {}; for (const k in base) t[k] = [[0, base[k]], [dur, base[k]]]; return t; };
  const at = (base, k) => base[k] === undefined ? REST[k] : base[k];
  const cheer = base => { const d = 880, t = hold(base, d), b = k => at(base, k);
    t.dy = [[0, 0], [220, -2.4, 'out'], [440, 0, 'in'], [660, -2.4, 'out'], [880, 0, 'in']];
    t.armF = [[0, b('armF')], [220, b('armF') + 7], [440, b('armF')], [660, b('armF') - 7], [880, b('armF')]];
    t.armB = [[0, b('armB')], [220, b('armB') - 7], [440, b('armB')], [660, b('armB') + 7], [880, b('armB')]];
    t.head = [[0, b('head')], [220, b('head') - 3], [440, b('head')], [660, b('head') + 3], [880, b('head')]];
    t.stretch = [[0, b('stretch')], [220, b('stretch') + .025], [440, b('stretch')], [660, b('stretch') + .025], [880, b('stretch')]];
    return { id: 'cheer', rim: [255, 232, 160, .9], name: 'Cheer', meta: 'Loop 0,88 s', dur: d, loop: true, still: 0, text: 'Jubel: Arme hoch, zwei Hüpfer pro Durchlauf, Arme und Kopf schwingen mit.', tracks: t }; };
  const kneel = base => { const d = 2400, t = hold(base, d), b = k => at(base, k);
    t.stretch = [[0, b('stretch')], [1200, b('stretch') + .03], [2400, b('stretch')]];
    t.head = [[0, b('head')], [1200, b('head') + 3], [2400, b('head')]];
    t.padDy = [[0, b('padDy')], [1200, b('padDy') + 1], [2400, b('padDy')]];
    t.lean = [[0, b('lean')], [1200, b('lean') + 1.5], [2400, b('lean')]];
    return { id: 'kneel', rim: [255, 100, 70, .75], name: 'Kneel', meta: 'Loop 2,4 s', dur: d, loop: true, still: 0, text: 'Kniet erschöpft, Kopf und Schultern hängen, langsames Atmen.', tracks: t }; };
  const shrug = base => { const d = 2600, t = hold(base, d), b = k => at(base, k);
    t.padDy = [[0, b('padDy')], [900, b('padDy') - 3, 'out'], [1500, b('padDy')], [2600, b('padDy')]];
    t.armB = [[0, b('armB')], [900, b('armB') + 6, 'out'], [1500, b('armB')], [2600, b('armB')]];
    t.head = [[0, b('head')], [900, b('head') - 2, 'out'], [1500, b('head')], [2600, b('head')]];
    t.stretch = [[0, b('stretch')], [1300, b('stretch') + .02], [2600, b('stretch')]];
    return { id: 'shrug', rim: [200, 214, 255, .7], name: 'Shrug', meta: 'Loop 2,6 s', dur: d, loop: true, still: 0, text: 'Schulterzucken: Schultern hoch, eine Hand zur Seite, ab und zu ein größeres Zucken.', tracks: t }; };
  return [cheer(END_POSES.cheer), kneel(END_POSES.kneel), shrug(END_POSES.shrug)];
}
CLIPS.push(...endClips());

const EXPORT_CLIPS = CLIPS.map(c => ({ name: c.id, label: c.name, clip: c, t0: 0, dur: c.dur, loop: !!c.loop, endFrame: !c.loop, still: c.still }))
  .concat([
    { name: 'select_idle', label: 'Hero Select: idle', clip: SEL_IDLE, t0: 0, dur: SEL_IDLE.dur, loop: true, endFrame: false, still: 0 },
    { name: 'select_ready', label: 'Hero Select: ready', clip: SEL_READY, t0: 0, dur: SEL_EXPORT.readyEnd, loop: false, endFrame: false, still: SEL_EXPORT.still },
    { name: 'select_hold', label: 'Hero Select: ready, held', clip: SEL_READY, t0: SEL_EXPORT.readyEnd, dur: SEL_EXPORT.holdDur, loop: true, endFrame: false, still: SEL_EXPORT.readyEnd }
  ]);

const LAYERS = ['figure', 'fx_back', 'fx_front'];
const layerCtx = {};
for (const name of LAYERS) {
  const c = document.createElement('canvas'); c.width = SW; c.height = SH;
  layerCtx[name] = c.getContext('2d', { willReadFrequently: true });
}
const layerKit = { fx_back: fxKit(layerCtx.fx_back), fx_front: fxKit(layerCtx.fx_front) };
const TAU = Math.PI * 2;

// Cloth flutter and cigar smoke run on their own clocks. In a loop they are fitted to the loop length so the last
// frame leads into the first one.
function flutter(pose, t, d) {
  if (!('cape' in pose)) return pose;
  if (d.loop) {
    const a = Math.max(1, Math.round(d.dur / 1634)), b = Math.max(1, Math.round(d.dur / 2073));
    pose.cape += 3 * Math.sin(t / d.dur * a * TAU); pose.sash += 4 * Math.sin(t / d.dur * b * TAU);
  } else { pose.cape += 3 * Math.sin(t / 260); pose.sash += 4 * Math.sin(t / 330); }
  return pose;
}
function smokeTime(t, d) { return d.loop ? t * Math.max(1, Math.round(d.dur / 1500)) * 1500 / d.dur : t; }

// Blends the colour into every solid pixel that has an empty pixel above it (the outline's top row).
function rimLight(ctx, [r, g, b, a]) {
  const img = ctx.getImageData(0, 0, SW, SH), px = img.data, solid = new Uint8Array(SW * SH);
  for (let i = 0; i < SW * SH; i++) solid[i] = px[i * 4 + 3] ? 1 : 0;
  for (let y = 1; y < SH; y++) for (let x = 0; x < SW; x++) {
    const i = y * SW + x; if (!solid[i] || solid[i - SW]) continue;
    const j = i * 4; px[j] = px[j] * (1 - a) + r * a; px[j + 1] = px[j + 1] * (1 - a) + g * a; px[j + 2] = px[j + 2] * (1 - a) + b * a;
  }
  ctx.putImageData(img, 0, 0);
}

function renderLayers(d, i, step) {
  const clip = d.clip, t = d.t0 + i * step, back = layerCtx.fx_back, front = layerCtx.fx_front, figure = layerCtx.figure;
  for (const name of LAYERS) { layerCtx[name].setTransform(1, 0, 0, 1, 0, 0); layerCtx[name].globalAlpha = 1; layerCtx[name].clearRect(0, 0, SW, SH); }
  if (clip.trail && clip.trail(t)) {
    for (const dt of [160, 80]) {
      const tt = d.loop ? ((t - dt - d.t0 + d.dur) % d.dur) + d.t0 : Math.max(d.t0, t - dt);
      const ghost = flutter(poseAt(clip, tt), tt, d); ghost.ghost = 1; drawFigure(ghost);
      back.globalAlpha = dt > 100 ? .22 : .38; back.drawImage(fig, 0, 0); back.globalAlpha = 1;
    }
  }
  const pose = flutter(poseAt(clip, t), t, d), info = drawFigure(pose);
  figure.globalAlpha = pose.alpha; figure.drawImage(fig, 0, 0); figure.globalAlpha = 1;
  if (clip.rim) rimLight(figure, clip.rim);
  if (clip.back) clip.back(layerKit.fx_back, t, info, clip);
  if (typeof CUR !== 'undefined') CUR = front;   // only the Assassin rig draws loose sprites (the flung rifle)
  if (info.cigar && !pose.cigarOff) cigarSmoke(layerKit.fx_front, smokeTime(t, d), info);
  if (clip.front) clip.front(layerKit.fx_front, t, info, clip);
  return {
    shake: clip.shake ? clip.shake(t) : [0, 0],
    ringRed: pose.ringRed > 0,
    ringAlpha: pose.ringA === undefined ? (pose.alpha < .05 ? 0 : 1) : Number(pose.ringA.toFixed(2))
  };
}

return { EXPORT_CLIPS, LAYERS, layerCtx, renderLayers, selRender, SW, SH, OX, OY, FRAME };
