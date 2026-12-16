// A smaller copy of the existing CC0 jacaranda. This deliberately handles just the
// packed, indexed geometry of this asset. Refuse a different layout rather than
// producing a plausible looking tree with bad indices or texture coordinates.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { strict as assert } from "node:assert";

const parts = { branches: 35_000, trunk: 12_000, leaves: 125_000 };
const formats = { 5121: Uint8Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const sizes = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

export async function tabletTree(src, dest, simplifier) {
  await simplifier.ready;
  const g = JSON.parse(readFileSync(join(src, "jacaranda_tree_2k.gltf"), "utf8"));
  assert.equal(g.buffers.length, 1);
  assert.equal(g.buffers[0].uri, "jacaranda_tree.bin");
  const raw = readFileSync(join(src, g.buffers[0].uri));
  assert.equal(raw.length, g.buffers[0].byteLength);
  const chunks = [];
  const written = new Set();
  let bytes = 0, triangles = 0;

  function source(index) {
    const a = g.accessors[index], view = g.bufferViews[a.bufferView];
    assert(!written.has(a.bufferView) && !a.sparse && !a.byteOffset && !view.byteStride && view.buffer === 0);
    const Type = formats[a.componentType];
    assert.equal(view.byteLength, a.count * sizes[a.type] * Type.BYTES_PER_ELEMENT);
    return new Type(raw.buffer, raw.byteOffset + (view.byteOffset ?? 0), a.count * sizes[a.type]);
  }

  function store(index, data) {
    const a = g.accessors[index], view = g.bufferViews[a.bufferView], width = sizes[a.type];
    assert(!written.has(a.bufferView) && data.length > 0 && data.length % width === 0);
    written.add(a.bufferView);
    a.count = data.length / width;
    if (a.min || a.max) {
      a.min = Array(width).fill(Infinity);
      a.max = Array(width).fill(-Infinity);
      for (let i = 0; i < data.length; i++) {
        const k = i % width;
        a.min[k] = Math.min(a.min[k], data[i]);
        a.max[k] = Math.max(a.max[k], data[i]);
      }
    }
    assert.equal(bytes % 4, 0);
    view.byteOffset = bytes;
    view.byteLength = data.byteLength;
    chunks.push(Buffer.from(data.buffer, data.byteOffset, data.byteLength));
    bytes += data.byteLength;
  }

  assert.equal(g.meshes.length, 1);
  const primitives = g.meshes[0].primitives;
  assert.deepEqual(primitives.map(p => g.materials[p.material].name), Object.keys(parts).map(k => "jacaranda_tree_" + k));
  for (const p of primitives) {
    const part = g.materials[p.material].name.slice("jacaranda_tree_".length);
    const indices = source(p.indices), pos = source(p.attributes.POSITION);
    assert(indices instanceof Uint32Array && pos instanceof Float32Array && (p.mode ?? 4) === 4);
    const goal = parts[part] * 3;
    // Keep the trunk silhouette and UV seams. The thousands of separate little
    // leaf meshes can share nearby vertices at this viewing distance.
    const [small] = part === "leaves"
      ? simplifier.simplifySloppy(indices, pos, 3, null, goal, 0.04)
      : simplifier.simplify(indices, pos, 3, goal, 0.04, ["Permissive", "Prune"]);
    const [remap, count] = simplifier.compactMesh(small); // rewrites indices in place
    store(p.indices, small);
    triangles += small.length / 3;
    for (const index of Object.values(p.attributes)) {
      const old = source(index), width = sizes[g.accessors[index].type];
      assert.equal(old.length / width, pos.length / 3);
      const out = new old.constructor(count * width);
      for (let i = 0; i < remap.length; i++) {
        const to = remap[i];
        if (to === 0xffffffff) continue;
        assert(to < count);
        for (let k = 0; k < width; k++) out[to * width + k] = old[i * width + k];
      }
      store(index, out);
    }
  }
  assert.equal(written.size, g.bufferViews.length);
  assert(bytes < 10_000_000 && triangles < 150_000, "Tree exceeds the tablet budget");
  g.buffers[0].byteLength = bytes;
  writeFileSync(join(dest, g.buffers[0].uri), Buffer.concat(chunks));
  writeFileSync(join(dest, "jacaranda_tree_2k.gltf"), JSON.stringify(g));
  return { triangles, bytes, images: g.images.map(i => i.uri) };
}
