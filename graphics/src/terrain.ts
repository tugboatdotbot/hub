import * as THREE from "three";
import { fbm, groundHeight, TREE_XZ } from "./land";

export { fbm, groundHeight };

// The land as one function of (x, z), used for the ground mesh, for placing every grass blade and for
// standing the tree on the ground. Meters, Y up. The camera stands at the origin looking down -Z.

export const TREE_POS = new THREE.Vector2(TREE_XZ.x, TREE_XZ.y); // x, z

/** A radial grid around the camera: fine near the eye, coarse at the horizon. */
export function groundGeometry(): THREE.BufferGeometry {
  const RINGS = 260, SEGS = 360, R0 = 0.25, R1 = 1400;
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let i = 0; i <= RINGS; i++) {
    const r = i === 0 ? 0 : R0 * Math.pow(R1 / R0, (i - 1) / (RINGS - 1));
    for (let j = 0; j <= SEGS; j++) {
      const a = (j / SEGS) * Math.PI * 2;
      const x = Math.sin(a) * r, z = -Math.cos(a) * r;
      pos.push(x, groundHeight(x, z), z);
      uv.push(x / 3.0, z / 3.0);
    }
  }
  const row = SEGS + 1;
  for (let i = 0; i < RINGS; i++) {
    for (let j = 0; j < SEGS; j++) {
      const a = i * row + j, b = a + 1, c = a + row, d = c + 1;
      idx.push(a, b, c, b, d, c); // counter-clockwise seen from above: faces up
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

export function makeGround(maps: { map: THREE.Texture; normalMap: THREE.Texture; armMap: THREE.Texture }) {
  const geo = groundGeometry();
  for (const t of [maps.map, maps.normalMap, maps.armMap]) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
  }
  maps.map.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshStandardMaterial({
    map: maps.map,
    normalMap: maps.normalMap,
    roughnessMap: maps.armMap,
    aoMap: maps.armMap,
    color: new THREE.Color(0.42, 0.55, 0.28),
    roughness: 1,
    metalness: 0,
  });
  mat.normalScale.set(0.8, 0.8);
  mat.envMapIntensity = 0.6; // keep the grazing sky reflection from turning far fields white
  const mesh = new THREE.Mesh(geo, mat);
  geo.setAttribute("uv1", geo.getAttribute("uv"));
  mesh.receiveShadow = true;
  mesh.name = "ground";
  return mesh;
}
