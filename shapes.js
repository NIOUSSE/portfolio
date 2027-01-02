// The shapes of the building, read once from the 3D file: they cast the shadows and stop the visitor.
import {
  BufferAttribute, BufferGeometry, DoubleSide, Group, InstancedMesh, MeshBasicMaterial, MeshBVH,
} from "./lib/lib.js";

/**
 * Each shape of the elements `ids`, with every place where it stands.
 * `kindOf` tells the group of an element, and whether a visitor walks through it.
 */
export async function readShapes(model, ids, kindOf) {
  const [samples, materials] = await Promise.all([model.getSamples(), model.getMaterials()]);
  const shapes = new Map();
  for (let start = 0; start < ids.length; start += 500) {
    for (const parts of await model.getItemsGeometry(ids.slice(start, start + 500))) {
      for (const { localId, sampleId, representationId, positions, indices, transform } of parts) {
        if (!positions) continue;
        const { group, open } = kindOf(localId);
        const clear = materials.get(samples.get(sampleId).material).a < 255;
        // A few shapes share a number without being the same: their size tells them apart.
        const key = [group, open, clear, representationId, positions.length].join();
        if (!shapes.has(key)) shapes.set(key, { group, open, clear, positions, indices, places: [] });
        shapes.get(key).places.push(transform);
      }
    }
  }
  return [...shapes.values()];
}

/** What casts the shadows: everything but glass. It is drawn for the sun only, never on the screen. */
export function shadowCasters(shapes, clippingPlanes) {
  const casters = new Group();
  const material = new MeshBasicMaterial({
    colorWrite: false, depthWrite: false, side: DoubleSide, clippingPlanes, clipShadows: true,
  });
  for (const { group, clear, positions, indices, places } of shapes) {
    // Leaves let some light through in the model, and still give shade.
    if (clear && group !== "outside") continue;
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(positions, 3));
    geometry.setIndex(new BufferAttribute(indices, 1));
    const caster = new InstancedMesh(geometry, material, places.length);
    places.forEach(({ elements }, i) => caster.instanceMatrix.array.set(elements, i * 16));
    caster.castShadow = true;
    caster.userData.group = group;
    casters.add(caster);
  }
  casters.visible = false;
  return casters;
}

/** What stops the visitor, glass included, as a single mesh that answers in microseconds. */
export function obstacles(shapes) {
  const solid = shapes.filter(({ open }) => !open);
  const sum = (count) => solid.reduce((all, shape) => all + count(shape) * shape.places.length, 0);
  const points = new Float32Array(sum(({ positions }) => positions.length));
  const index = new Uint32Array(sum(({ indices }) => indices.length));
  let p = 0;
  let i = 0;
  for (const { positions, indices, places } of solid) {
    for (const { elements: m } of places) {
      const first = p / 3;
      for (let k = 0; k < positions.length; k += 3) {
        const [x, y, z] = [positions[k], positions[k + 1], positions[k + 2]];
        points[p++] = m[0] * x + m[4] * y + m[8] * z + m[12];
        points[p++] = m[1] * x + m[5] * y + m[9] * z + m[13];
        points[p++] = m[2] * x + m[6] * y + m[10] * z + m[14];
      }
      for (const k of indices) index[i++] = first + k;
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(points, 3));
  geometry.setIndex(new BufferAttribute(index, 1));
  return new MeshBVH(geometry);
}
