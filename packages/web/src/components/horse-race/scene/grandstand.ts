import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { createSpectatorGeometry, createCrowdMaterial, createFacadeMaterial, createRoofMaterial, createSeatMaterial } from "./stands";
import { createConcreteMaterial } from "./props";
import { createRustyMetalMaterial } from "./rust";
import type { CourseUniforms } from "./surfaceCommon";
import type { TicketThrow } from "./ticketShower";

// The public side of the course: open terraces below the glazed galleries and a
// projecting canopy. The occupied apron is also the source of the ticket throws.
export function createGrandstand(start: number, end: number, front: number, finishX: number, uniforms: CourseUniforms) {
  const group = new THREE.Group();
  const resources: { dispose(): void }[] = [];
  const own = <T extends { dispose(): void }>(item: T) => { resources.push(item); return item; };
  const concrete = own(createConcreteMaterial(uniforms, { color: "#c5c2b5", joints: true, jointSpacing: 3 }));
  const metal = own(createRustyMetalMaterial({ paint: "#afb5b0", rust: 0.12, scale: 1.4, metalness: 0.42, roughness: 0.55 }));
  const fascia = own(createRustyMetalMaterial({ paint: "#d9e1d8", rust: 0.07, scale: 2.3, metalness: 0.1, roughness: 0.55 }));
  const shade = own(createRustyMetalMaterial({ paint: "#485859", rust: 0.1, scale: 1.7, metalness: 0.15, roughness: 0.8 }));
  const glass = own(createFacadeMaterial(uniforms));
  const roof = own(createRoofMaterial());
  const width = end - start;
  const center = (end + start) / 2;

  // Batch fixed pieces by finish so mullions, columns and handrails cost one draw per material.
  const batches = new Map<THREE.Material, THREE.BufferGeometry[]>();
  function box(mat: THREE.Material, x: number, y: number, z: number, w: number, h: number, d: number, pitch = 0) {
    const geometry = new THREE.BoxGeometry(w, h, d).rotateX(pitch).translate(x, y, z);
    const batch = batches.get(mat);
    if (batch) batch.push(geometry);
    else batches.set(mat, [geometry]);
  }
  box(concrete, center, -0.13, front + 4, width + 8, 0.28, 9);
  const rowDepth = 1.02, rowRise = 0.52, spacing = 0.72;
  const terraces = [
    { front, bottom: 0, rows: 13 },
    { front: front - 14, bottom: 8.4, rows: 9 },
  ];
  for (const deck of terraces) {
    const seats = own(createSeatMaterial({
      start, front: deck.front, rowDepth, rowRise, seatSpacing: spacing, blockLength: 18, aisleWidth: 1.25,
    }));
    for (let r = 0; r < deck.rows; r++) {
      const h = (r + 1) * rowRise;
      box(seats, center, deck.bottom + h / 2, deck.front - r * rowDepth, width, h, rowDepth + 0.01);
    }
    box(fascia, center, deck.bottom + 0.16, deck.front + 0.6, width + 0.4, 0.45, 0.24);
    box(metal, center, deck.bottom + 1.28, deck.front + 0.6, width, 0.065, 0.075);
    for (let x = start + 1; x < end; x += 2.35) {
      box(metal, x, deck.bottom + 0.74, deck.front + 0.6, 0.055, 1.06, 0.065);
    }
  }
  const back = front - 25;
  box(glass, center, 12.7, back - 7.3, width, 25.4, 14.6);
  for (const y of [7.7, 13.6, 18.2, 22.6]) {
    box(fascia, center, y, back + 0.6, width + 1.1, 0.52, 2.4);
    box(shade, center, y - 0.36, back + 0.75, width, 0.18, 1.7);
  }
  box(glass, center, 21.05, back + 1.2, width - 9, 2.7, 3, -0.12);
  // The canopy edge is thin. Tapered trusses can be read against the dark soffit.
  box(roof, center, 23.6, back + 10, width + 3, 0.54, 26, -0.085);
  box(fascia, center, 24.63, back + 22.95, width + 3, 0.52, 0.35);
  for (let x = start + 3; x < end; x += 9) {
    box(metal, x, 17, back + 0.8, 0.34, 13, 0.5);
    box(shade, x, 22.72, back + 11, 0.3, 0.46, 22.8, -0.14);
    for (let section = 0; section < 4; section++) {
      box(metal, x, 22.05 + section * 0.7, back + 3 + section * 5, 0.13, 0.14, 5.3, -0.23);
    }
  }
  // Lower-level concourse behind the front seating, with recessed entry bays.
  for (let x = start + 3; x < end; x += 18) {
    box(concrete, x, 4.15, front - 14, 0.65, 8.3, 1.3);
    box(shade, x + 4, 7.35, front - 13.8, 3.5, 1.4, 0.42);
  }
  // Uprights and paired rails break the occupied terraces into circulation aisles.
  for (const deck of terraces) {
    const depth = (deck.rows - 1) * rowDepth;
    const rise = (deck.rows - 1) * rowRise;
    for (let x = start + 0.7; x < end; x += 18) {
      box(metal, x, deck.bottom + 1.05 + rise / 2, deck.front - depth / 2,
        0.065, 0.07, Math.hypot(depth, rise), Math.atan2(rise, depth));
      for (let row = 0; row < deck.rows; row += 4) {
        box(metal, x, deck.bottom + 0.73 + row * rowRise, deck.front - row * rowDepth, 0.05, 0.8, 0.05);
      }
    }
  }
  box(metal, center, 1.04, front + 6.35, width + 1, 0.065, 0.065);
  box(shade, center, 0.51, front + 6.35, width + 1, 0.035, 0.05);
  for (let x = start; x <= end; x += 2.45) box(metal, x, 0.54, front + 6.35, 0.055, 1.08, 0.065);
  for (const [mat, parts] of batches) {
    const geometry = own(mergeGeometries(parts));
    parts.forEach(g => g.dispose());
    const mesh = new THREE.Mesh(geometry, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  const person = own(createSpectatorGeometry());
  const crowdUniforms = { uTime: { value: 0 }, uAmp: { value: 0.02 }, uFinishSeconds: { value: -100 } };
  const crowdMaterial = own(createCrowdMaterial(crowdUniforms));
  const positions: THREE.Matrix4[] = [], colors: THREE.Color[] = [];
  const phases: number[] = [], energies: number[] = [], throwsAt: number[] = [], throwers: TicketThrow[] = [];
  const palette = ["#323a47","#292c28","#665748","#695953","#9b8267","#435367","#8b928b","#c6bba4","#ac6254","#577585","#d8d5c8"];
  const pose = new THREE.Object3D();
  function fan(x: number, y: number, z: number, at = 1000) {
    const h = 0.98 + Math.random() * 0.20;
    pose.position.set(x, y + h, z);
    pose.rotation.y = (Math.random() - 0.5) * 0.55;
    pose.scale.set(h * (0.84 + Math.random() * 0.3), h, h);
    pose.updateMatrix();
    positions.push(pose.matrix.clone());
    colors.push(new THREE.Color(palette[Math.floor(Math.random() * palette.length)]));
    phases.push(Math.random() * Math.PI * 2);
    energies.push(0.3 + Math.random());
    throwsAt.push(at);
    if (at < 100) throwers.push({ x: x + 0.17, y: y + 1.48 * h, z: z + 0.12, at });
  }
  for (const deck of terraces) {
    for (let row = 0; row < deck.rows; row++) {
      for (let along = spacing / 2; along < width; along += spacing) {
        if (along % 18 < 1.25 || Math.random() > 0.81) continue;
        const jitter = (Math.random() - 0.5) * 0.19;
        const seated = Math.random() < 0.62 ? 0.32 : 0;
        fan(start + along + jitter + (row % 2) * 0.13, deck.bottom + rowRise * (row + 1) - seated,
          deck.front - row * rowDepth + (Math.random() - 0.5) * 0.24);
      }
    }
  }
  for (let line = 0; line < 3; line++) {
    for (let x = start + 1; x < end - 1; x += 0.71) {
      if (Math.random() < 0.15) continue;
      const off = x - finishX;
      const throws = off > -64 && off < 45 && Math.random() < 0.43;
      const release = -1.15 + Math.random() * 3.45 + Math.abs(off) * 0.004;
      fan(x + (Math.random() - 0.5) * 0.23, 0.05, front + 2.6 + line * 1.38 + Math.random() * 0.48, throws ? release : 1000);
    }
  }
  person.setAttribute("aPhase", new THREE.InstancedBufferAttribute(new Float32Array(phases), 1));
  person.setAttribute("aEnergy", new THREE.InstancedBufferAttribute(new Float32Array(energies), 1));
  person.setAttribute("aThrowAt", new THREE.InstancedBufferAttribute(new Float32Array(throwsAt), 1));
  const people = own(new THREE.InstancedMesh(person, crowdMaterial, positions.length));
  positions.forEach((m, i) => { people.setMatrixAt(i, m); people.setColorAt(i, colors[i]); });
  group.add(people);
  return { group, crowdUniforms, throwers, dispose: () => resources.forEach(r => r.dispose()) };
}
