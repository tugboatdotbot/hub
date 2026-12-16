import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { groundHeight, TREE_POS } from "./terrain";

// The hero tree: Poly Haven's jacaranda_tree (CC0), a stand-in until the hero is chosen. Every mesh's world
// transform is baked into its geometry so object space is world space, which keeps the wind shader simple.

export const TREE_SCALE = 0.82; // 19.3 m as modeled -> about 15.8 m
export const TREE_YAW = THREE.MathUtils.degToRad(35);

export type TreeUniforms = {
  uTime: { value: number };
  uWaveTime: { value: number };
  uSway: { value: THREE.Vector2 }; // world-space sway direction * amount, from breeze + gusts
  uTreeBase: { value: number };
  uTreeHeight: { value: number };
  uSunView: { value: THREE.Vector3 };
  /** Light transmitted by leaves. Defaults to 1 if no sun colour is provided. */
  uBackLight?: { value: THREE.Vector3 };
};

/** The wind on the tree, in three layers: the whole crown leaning with the breeze and gusts (uSway, a heavy damped
 *  body worked out on the CPU); each limb moving on its own, a wave rolling through the crown downwind; and the
 *  leaves fluttering, fast and small in a breeze and much more in a gust. Every term is a smooth function of
 *  position (no cells), so a leaf never tears from its neighbour. Shared by the colour and the shadow passes. */
function windGlsl(leaves: boolean): string {
  return /* glsl */ `
  float hgt = clamp((transformed.y - uTreeBase) / uTreeHeight, 0.0, 1.0);
  float bendW = hgt * hgt;
  float slow = sin(uWaveTime * 0.55 + transformed.x * 0.04) * 0.6 + sin(uWaveTime * 0.93 + transformed.z * 0.05) * 0.4;
  vec2 sway = uSway * (0.55 + 0.45 * slow);
  transformed.xz += sway * bendW * 0.55;
  transformed.y -= dot(sway, sway) * bendW * 0.08;
  // limbs: a wave rolling through the crown with the wind, each region of the crown its own rhythm
  float wl = length(uSway);
  vec2 wd = wl > 1e-4 ? uSway / wl : vec2(1.0, 0.0);
  float bph = dot(transformed.xz, wd) * 0.35 - uWaveTime * 1.7;
  float br = sin(bph + sin(dot(transformed, vec3(0.31, 0.23, 0.27))) * 3.0) * 0.6
           + sin(uWaveTime * 1.1 + dot(transformed, vec3(0.19, 0.37, 0.29)) * 2.0) * 0.4;
  float limb = (0.05 + 0.45 * wl) * bendW;
  transformed.xz += wd * br * limb;
  transformed.y += br * limb * 0.25;
  ${leaves ? `// leaves: a flutter, quick and small, three times larger in a gust
  float lp = dot(transformed, vec3(4.1, 5.3, 3.7));
  float lq = dot(transformed, vec3(-3.3, 4.6, 5.9));
  float gust = 0.35 + 1.6 * wl;
  vec3 flutter = vec3(sin(uWaveTime * 7.3 + lp), sin(uWaveTime * 9.1 + lq) * 0.7, cos(uWaveTime * 8.2 + lp * 0.7 + lq * 0.3));
  transformed += flutter * 0.035 * gust * (0.3 + 0.7 * hgt);` : ""}`;
}

export async function loadTree(url: string, u: TreeUniforms) {
  const gltf = await new GLTFLoader().loadAsync(url);
  const root = gltf.scene;
  const base = groundHeight(TREE_POS.x, TREE_POS.y);
  root.scale.setScalar(TREE_SCALE);
  root.rotation.y = TREE_YAW;
  root.position.set(TREE_POS.x, base - 0.12, TREE_POS.y);
  root.updateMatrixWorld(true);

  const group = new THREE.Group();
  group.name = "tree";
  const meshes: THREE.Mesh[] = [];
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh);
  });
  for (const m of meshes) {
    m.geometry.applyMatrix4(m.matrixWorld);
    m.position.set(0, 0, 0);
    m.rotation.set(0, 0, 0);
    m.scale.set(1, 1, 1);
    m.updateMatrix();
    group.add(m);
    m.castShadow = true;
    m.receiveShadow = true;
    const mat = m.material as THREE.MeshStandardMaterial;
    const leaves = /leaves/i.test(mat.name);
    // The leaves are modeled shapes, not alpha cards; the exported BLEND mode only costs sorting.
    mat.transparent = false;
    mat.depthWrite = true;
    mat.side = THREE.DoubleSide;
    if (leaves) {
      mat.color.multiplyScalar(1.15);
    }
    const header = `uniform float uTime;
uniform float uWaveTime;
uniform vec2 uSway;
uniform float uTreeBase;
uniform float uTreeHeight;
`;
    const bend = (s: string) => s.replace("#include <begin_vertex>", `#include <begin_vertex>
${windGlsl(leaves)}`);
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, { uBackLight: { value: new THREE.Vector3(1, 1, 1) } }, u);
      shader.vertexShader = header + bend(shader.vertexShader);
      if (leaves) {
        shader.fragmentShader =
          `uniform vec3 uSunView;
uniform vec3 uBackLight;
` +
          shader.fragmentShader.replace(
            "#include <emissivemap_fragment>",
            /* glsl */ `#include <emissivemap_fragment>
  float back = pow(max(dot(-normalize(vViewPosition), uSunView), 0.0), 4.0);
  totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.85, 0.55) * back * 1.2 * uBackLight;`,
          );
      }
    };
    // the shadow is drawn by its own depth material: the same bending, or the shade on the grass would stand still
    // while the leaves move
    const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
    depth.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, u);
      shader.vertexShader = header + bend(shader.vertexShader);
    };
    m.customDepthMaterial = depth;
  }
  const box = new THREE.Box3().setFromObject(group);
  u.uTreeBase.value = box.min.y + 1.5;
  u.uTreeHeight.value = box.max.y - box.min.y;
  return { group, box };
}
