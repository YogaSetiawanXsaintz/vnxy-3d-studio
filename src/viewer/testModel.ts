import * as THREE from 'three';

/**
 * A simple procedural mannequin used ONLY to test the viewer (rotate, zoom, framing).
 * It is real 3D geometry built in the browser — it is NOT an AI result.
 */
export function buildTestMannequin(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'VNXY_Test_Mannequin';

  const body = new THREE.MeshStandardMaterial({ color: 0x1fb7c9, roughness: 0.45, metalness: 0.15 });
  const joint = new THREE.MeshStandardMaterial({ color: 0x24dcb0, roughness: 0.35, metalness: 0.25 });
  const face = new THREE.MeshStandardMaterial({ color: 0x0b1222, roughness: 0.6 });

  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, name: string, rz = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.z = rz;
    m.name = name;
    root.add(m);
    return m;
  };

  // Head + visor
  add(new THREE.SphereGeometry(0.22, 32, 20), body, 0, 1.62, 0, 'Head');
  add(new THREE.BoxGeometry(0.28, 0.08, 0.05), face, 0, 1.64, 0.2, 'Visor');
  add(new THREE.CylinderGeometry(0.07, 0.08, 0.1, 16), joint, 0, 1.38, 0, 'Neck');
  // Torso + hips
  add(new THREE.CapsuleGeometry(0.22, 0.38, 8, 20), body, 0, 1.06, 0, 'Torso');
  add(new THREE.BoxGeometry(0.42, 0.16, 0.24), joint, 0, 0.78, 0, 'Hips');
  // Arms
  for (const s of [-1, 1]) {
    const side = s < 0 ? 'Right' : 'Left';
    add(new THREE.SphereGeometry(0.075, 16, 12), joint, 0.3 * s, 1.27, 0, `${side}Shoulder`);
    add(new THREE.CapsuleGeometry(0.06, 0.26, 6, 12), body, 0.36 * s, 1.08, 0, `${side}UpperArm`, 0.18 * s);
    add(new THREE.SphereGeometry(0.06, 16, 12), joint, 0.41 * s, 0.9, 0, `${side}Elbow`);
    add(new THREE.CapsuleGeometry(0.05, 0.24, 6, 12), body, 0.44 * s, 0.72, 0, `${side}Forearm`, 0.08 * s);
    add(new THREE.SphereGeometry(0.06, 16, 12), joint, 0.46 * s, 0.54, 0, `${side}Hand`);
  }
  // Legs
  for (const s of [-1, 1]) {
    const side = s < 0 ? 'Right' : 'Left';
    add(new THREE.CapsuleGeometry(0.085, 0.3, 6, 12), body, 0.12 * s, 0.53, 0, `${side}Thigh`);
    add(new THREE.SphereGeometry(0.075, 16, 12), joint, 0.12 * s, 0.33, 0, `${side}Knee`);
    add(new THREE.CapsuleGeometry(0.07, 0.24, 6, 12), body, 0.12 * s, 0.17, 0, `${side}Shin`);
    add(new THREE.BoxGeometry(0.12, 0.06, 0.22), joint, 0.12 * s, 0.03, 0.04, `${side}Foot`);
  }
  return root;
}
