export const gestures = ["clap", "camera", "cheer", "coat", "paper", "cap"] as const;
export type Gesture = (typeof gestures)[number];

export interface RaceViewer {
  x: number;
  z: number;
  terraceY?: number;
  infield?: boolean;
  phase: number;
  energy: number;
  yaw: number;
  gesture: Gesture;
  throwAt: number;
}

// Unlike the seats, the apron has no fixed pitch. Let groups gather at
// the rail, with the next line filling the gaps between their shoulders.
export function apronSpot(x: number, line: number, across: number, depth: number) {
  const cluster = 0.69 * x + 2.41 * line;
  const shift = 0.204 * Math.sin(cluster) + 0.044 * Math.sin(1.42 * x + line);
  const z =
    line === 2
      ? 5.58 + (depth - 0.5) * 0.32 + 0.16 * Math.cos(cluster)
      : line === 1
        ? 4.02 + depth * 0.48 + 0.13 * Math.sin(1.8 * x + line)
        : 2.55 + (depth - 0.5) * 0.45 + 0.29 * Math.cos(cluster);
  return { x: x + shift + (across - 0.5) * 0.08 + (line === 1 ? 0.32 : 0), z };
}

// Each 4×4 sheet has the same layout of hairstyles and expressions.
// Select the actual person before batching, not a sheet per row or camera.
export const portraitsPerSheet = 16;
const bothSheets = (tiles: number[]) => tiles.concat(tiles.map(i => i + portraitsPerSheet));
const quiet = bothSheets([0, 1, 2, 3, 4, 5, 6, 8, 9, 12, 13, 15]);
const cheering = bothSheets([7, 8, 10, 11, 13, 14]);
const longCoat = bothSheets([1, 4, 6, 8, 14]);
// Several different portraits share a crop of grey hair, a dark bob,
// or the same wide open mouth. These read as twins at broadcast size.
const profile = [0, 1, 2, 3, 1, 0, 1, 4, 5, 6, 4, 7, 0, 3, 7, 6];

/** The terrace and the apron are populated separately. Resolve clumps
 * of identical papers across the two once, before grouping by mesh. */
export function spaceReaders(viewers: RaceViewer[]) {
  const result = viewers.slice();
  const indices = viewers.map((_, i) => i).sort((a, b) => viewers[a].x - viewers[b].x);
  const options = ["cap", "camera", "clap", "cheer"] as const;
  const range = 2.15;
  let start = 0;
  for (const [slot, i] of indices.entries()) {
    const reader = viewers[i];
    if (reader.gesture !== "paper" || reader.throwAt < 100) continue;
    while (reader.x - viewers[indices[start]].x > range) start++;
    let clustered = false;
    const nearest = { cap: range ** 2, camera: range ** 2, clap: range ** 2, cheer: range ** 2 };
    for (let j = start; j < indices.length; j++) {
      const other = result[indices[j]];
      if (other.x - reader.x > range) break;
      if (indices[j] === i) continue;
      const d = (reader.x - other.x) ** 2 + 0.21 * (reader.z - other.z) ** 2;
      if (other.gesture === "paper") clustered ||= j < slot && d < range ** 2;
      else {
        const style = other.gesture === "coat" ? "cap" : other.gesture;
        nearest[style] = Math.min(nearest[style], d);
      }
    }
    if (clustered) {
      const gesture = options.reduce((a, b) => (nearest[b] > nearest[a] ? b : a));
      result[i] = { ...reader, gesture };
    }
  }
  return result;
}

/** Maximise the separation of lookalikes in the telephoto view. Rows
 * behind the rail project closer together than neighbours along it. */
export function assignRaceLooks(viewers: RaceViewer[], shades: readonly string[], random: () => number) {
  const looks = new Map<RaceViewer, { face: number; coat: number }>();
  const neighbours: RaceViewer[] = [];
  // A lens looking across the rail can see ten phone users in one row.
  // Search past the full group before reusing a face at the far edge.
  const span = 8;
  const faces = new Float32Array(2 * portraitsPerSheet),
    coats = new Float32Array(shades.length);
  const similar = new Float32Array(profile.length);
  const tones = new Float32Array(shades.length);
  const palette = shades.map((_, i) => i);
  // Compare the displayed colours once per palette. Cream and white can
  // look like identical jackets in a telephoto shot even on different fans.
  const rgb = shades.map(hex => parseInt(hex.slice(1), 16));
  const related = rgb.map(a =>
    palette.filter(i => {
      const b = rgb[i];
      const r = (a >> 16) - (b >> 16);
      const g = ((a >> 8) & 255) - ((b >> 8) & 255);
      const blue = (a & 255) - (b & 255);
      return r * r + g * g + blue * blue < 52 * 52;
    })
  );
  function choose(ids: number[], distances: Float32Array, resemblance: Float32Array, groups?: number[]) {
    const offset = Math.floor(random() * ids.length);
    let best = ids[offset];
    let bestScore = -Infinity;
    for (let i = 0; i < ids.length; i++) {
      const id = ids[(offset + i) % ids.length];
      const distance = distances[id];
      const group = groups ? groups[id % portraitsPerSheet] : id;
      // Separate lookalikes in the same row without giving up the
      // distance advantage of a portrait used far across the stand.
      const score = distance + (groups ? 1.4 : 4) * resemblance[group];
      if (score > bestScore) {
        best = id;
        bestScore = score;
      }
    }
    return best;
  }
  for (const viewer of [...viewers].sort((a, b) => a.x - b.x)) {
    while (neighbours.length && viewer.x - neighbours[0].x > span) neighbours.shift();
    faces.fill(span * span);
    similar.fill(5);
    tones.fill(5);
    coats.fill(span * span);
    for (const other of neighbours) {
      const dz = (viewer.z - other.z) ** 2;
      const d = (viewer.x - other.x) ** 2 + 0.42 * dz;
      if (d >= span * span) continue;
      const { face, coat } = looks.get(other)!;
      faces[face] = Math.min(faces[face], d);
      const group = profile[face % portraitsPerSheet];
      const proximity = (d - 0.21 * dz) * (other.gesture === viewer.gesture ? 0.56 : 1);
      similar[group] = Math.min(similar[group], proximity);
      coats[coat] = Math.min(coats[coat], d);
    }
    const vocal = viewer.gesture === "cheer" || viewer.gesture === "clap";
    const candidates = viewer.gesture === "coat" ? longCoat : vocal && viewer.energy > 0.54 ? cheering : quiet;
    const face = choose(candidates, faces, similar, profile);
    const hair = profile[face % portraitsPerSheet];
    // A similar haircut can be unavoidable in the front row. Check the
    // clothes against the *selected* face before issuing the jacket.
    for (let i = neighbours.length - 1; i >= 0; i--) {
      const other = neighbours[i],
        dx = viewer.x - other.x;
      if (dx > 3) break;
      const d = dx * dx + 0.21 * (viewer.z - other.z) ** 2;
      const proximity = d * (other.gesture === viewer.gesture ? 0.56 : 1);
      if (proximity >= 5) continue;
      const look = looks.get(other)!;
      const twin = d < 4 && profile[look.face % portraitsPerSheet] === hair;
      for (const shade of related[look.coat]) tones[shade] = Math.min(tones[shade], twin ? -10 : proximity);
    }
    looks.set(viewer, { face, coat: choose(palette, coats, tones) });
    neighbours.push(viewer);
  }
  return looks;
}

function ease(value: number, a: number, b: number) {
  const f = Math.max(0, Math.min(1, (value - a) / (b - a)));
  return f * f * (3 - 2 * f);
}

/** Poses are sampled from race time, so replaying or seeking to the same
 * frame leaves sleeves, hands, eyelids and jaws in the same positions. */
export function sampleRaceViewer(
  viewer: RaceViewer,
  time: number,
  leadX: number,
  leadZ: number,
  excitement: number,
  upsetTime: number,
  pose: Float32Array,
  expression: Float32Array,
  slot: number
) {
  const { x, z, phase, energy, yaw, gesture, infield } = viewer;
  const lens = gesture === "camera",
    phone = gesture === "cap" || gesture === "coat";
  const paper = gesture === "paper";
  // Photographers follow the leader. Some bettors keep watching a horse a
  // few lengths behind and only start to react as it comes level with them.
  const delayed = Math.sin(phase * 3.27);
  const cheering = gesture === "cheer" || gesture === "clap";
  const favourite = cheering ? 1 + 16 * (0.5 + 0.5 * delayed) ** 2 : 3.5 + 11 * energy + 1.5 * delayed;
  const dx = leadX - x - (lens ? 0 : favourite);
  // From the pavilion, the far edge of the home straight is over 100 m
  // away. React to the time left until the horse draws level, but pan
  // through the actual, much smaller angle seen from that distance.
  const side = infield ? -1 : 1;
  const depth = side * (leadZ - z);
  const dz = Math.max(8, depth);
  const distance = infield ? Math.hypot(dx, 0.22 * dz, Math.max(0, 50 - depth) * 3.1) : Math.hypot(dx, dz);
  const near = 1 - ease(distance, 27, lens ? 153 : 121);
  const lift = 1 - ease(distance, 33 + 12 * energy, lens ? 102 : 75);
  const scan = Math.sin(time * (0.72 + 0.16 * energy) + phase);
  const check = ease(Math.sin(0.96 * time + phase * 1.82), 0.74, 0.96) * (1 - near);
  const localYaw = infield ? yaw - Math.PI : yaw;
  const tracking = Math.max(-1.26, Math.min(1.26, Math.atan2(side * dx, dz) - localYaw));
  // The crowd reacts in small bursts. Some fans follow the leader all the
  // way through, others put their phone down or study a ticket after it passes.
  const release = 2 + 19 * energy + 6 * delayed;
  const passed = ease(dx, release, release + 12 + 7 * energy);
  // Those shooting the winner lower the camera to review the burst.
  // Others pan on to follow the field. Keep the eyepiece against the
  // face throughout a burst, rather than hovering at a random height.
  const review = lens ? 1 - ease(energy, 0.32, 0.48) : paper || phone ? 1 - ease(energy, 0.49, 0.78) : 0;
  const watching = 1 - passed * review;
  const action = lift * (0.58 + 0.42 * Math.min(1, excitement)) * watching;
  const beat = time + phase * 0.71;
  const cadence = beat * (2.07 + 1.82 * energy) + 0.71 * scan;
  const pulse = Math.sin(cadence);
  const anticipation = action * (0.52 + 0.48 * pulse);
  const shout = ease(Math.sin(beat * (5.2 + 2.8 * energy) + delayed * pulse), -0.53, 0.82);
  const sinceThrow = upsetTime - viewer.throwAt;
  const toss = ease(sinceThrow, -0.45, -0.034) * (1 - ease(sinceThrow, 0.16, 0.81));
  const enthusiasm = ease(energy, 0.07, 0.63);
  const reaction = (cheering ? 0.24 + 0.76 * enthusiasm : lens ? 0.08 : 0.45) * action;
  const attention = near * watching;
  // The last part of looking down at a screen is eye movement. Keep
  // the chin above the raised winter collar even between bursts.
  const glance =
    (paper || phone ? 0.37 + 0.066 * check : 0.04 + 0.12 * check) * (1 - attention) +
    (lens ? 0.44 * passed * review : 0);
  const ready = 0.22 * Math.sin(1.3 * time + phase) + 0.07 * scan;
  // Heads lead the body very slightly as each viewer picks up a
  // different runner. A camera held to the eye steadies the head.
  const look = lens ? 0 : near * (0.021 + 0.03 * energy) * Math.sin(4.2 * beat + scan);
  pose[slot] = (tracking + look) * attention + ready * (1 - attention);
  // Some rise out of a lean and call with their chin up. Others keep
  // their eyes level, especially when a camera is pressed to the face.
  const call = cheering ? reaction * (0.063 + 0.088 * energy) * shout : 0.085 * reaction * shout;
  pose[slot + 1] = glance - call + 0.028 * scan + 0.33 * look;
  let secondArm = 0;
  if (gesture === "clap") {
    // Rest with the palms almost together between bursts, rather than
    // freezing at the widest point in the cycle.
    const rhythm = Math.cos(beat * (13.25 + 6.31 * energy) + 0.67 * scan + 0.51 * pulse);
    const active = lift * ease(anticipation, 0.035, 0.31);
    const waiting = 0.78 + 0.17 * delayed;
    const contact = ease(rhythm, -0.91, 0.84);
    pose[slot + 2] = (waiting + (contact - waiting) * active) * (1 - toss);
  } else if (gesture === "cheer") {
    // Some call early down the straight, others wait until their runner
    // reaches the rail. Relax the trailing hand first after the pass.
    const eager = 0.5 + 0.5 * Math.sin(phase * 2.31);
    const start = -15 - 42 * eager;
    const attack = ease(dx, start, start + 14);
    const settle = 1 - ease(dx, release, release + 8 + 17 * eager);
    const urge = attack * reaction;
    // A short thrust, a held fist and a slower drop. The other hand
    // may stay tucked over the chest for a whole burst of shouting.
    // Tie the arm beat to an individual, not just to their energy.
    // Neighbours with the same cadence need not raise the same hand
    // as the horse passes. Leave the gaze on the original runner.
    const timing = Math.sin(x * 4.22 + z * 2.68 + phase * 0.91);
    const cycle = cadence + 1.78 * timing + 0.46 * Math.sin(beat * 1.58 + delayed);
    const peak = ease(Math.sin(cycle + 0.29 * Math.sin(cycle)), -0.65, 0.89);
    const reply = ease(Math.sin(cycle - 0.71 - 0.62 * eager), -0.43, 0.82);
    const height = 0.65 + 0.22 * energy + 0.125 * delayed;
    const punch = urge * settle * (0.12 + (height - 0.12) * peak);
    const answer = urge * settle * settle * reply * ease(energy, 0.28, 0.87) * (0.43 + 0.21 * eager);
    const left = Math.sin(phase * 5.3) + 0.61 * timing < -0.19;
    pose[slot + 2] = toss + (1 - toss) * (left ? answer : punch);
    secondArm = left ? punch : answer;
  } else if (phone) {
    // A phone can shoot over a neighbour's shoulder or just above
    // chest level. The wrist settles after aiming.
    const framing = 0.44 + 0.53 * ease(delayed, -0.9, 0.74) + 0.03 * scan;
    pose[slot + 2] = Math.max(framing * lift * watching, check * 0.19);
    pose[slot + 1] += 0.23 * (1 - framing) * attention;
  } else {
    // Some keep the racecard just below eye level, others let the
    // folded paper drop to their belt while they watch the finish.
    pose[slot + 2] = paper
      ? attention * (0.82 + 0.14 * delayed + 0.04 * scan)
      : Math.max(lift * watching, check * 0.19);
  }
  // Spine pitch in radians. Photographers settle into a braced stance,
  // while the front row leans in between calls and recoils on a shout.
  const brace = lens ? (0.11 + 0.16 * energy) * lift * watching : 0;
  const lean = cheering ? 0.27 * anticipation - 0.17 * reaction * shout : 0.093 * anticipation;
  pose[slot + 3] =
    0.046 + 0.051 * delayed + 0.032 * scan + brace + lean + (lens ? 0 : 0.101 * action) - (cheering ? 0.128 * toss : 0);
  const blinkPeriod = 2.47 + 2.89 * energy;
  const blinkTime = (time + phase) % blinkPeriod;
  // The upper lid sweeps down quickly and reopens more slowly.
  // Keep a short closed interval even when the frame rate drops.
  expression[slot] = ease(blinkTime, 0, 0.071) * (1 - ease(blinkTime, 0.109, 0.225 + 0.031 * energy));
  // A smile lingers between calls. Quiet observers still blink, but
  // only a few call out as the horses draw level.
  const vocal = cheering ? 1.0 : 0.13 + 0.38 * energy;
  expression[slot + 1] = reaction * vocal * (0.07 + 0.93 * shout) * (0.35 + 0.65 * ease(pulse, -0.7, 0.5));
  expression[slot + 2] = reaction * (0.37 + energy * 0.63) * (0.81 + 0.19 * scan);
  // Some photographers drop into a low stance as they raise the lens.
  // They have neither a second fist nor a ticket to throw, so the same
  // attribute can drive knee flexion without lowering the hands alone.
  const crouch = lens && !infield ? 0.81 * ease(delayed, -0.38, 0.78) * lift * watching : 0;
  expression[slot + 3] = gesture === "clap" ? toss : lens ? crouch : secondArm;
}
