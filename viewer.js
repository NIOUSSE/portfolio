import {
  Box3, BufferAttribute, BufferGeometry, Color, DirectionalLight, DoubleSide, FragmentsModels,
  HemisphereLight, Mesh, MeshBasicMaterial, OrbitControls, PerspectiveCamera, Plane, RenderedFaces,
  Scene, Vector2, Vector3, WebGLRenderer,
} from "./lib/lib.js";
import { groupOf, groups } from "./groups.js";

const $ = (id) => document.getElementById(id);
const folder = document.body.dataset.building;
const canvas = $("view");

const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
const scene = new Scene();
const camera = new PerspectiveCamera(45, 1, 0.5, 3000);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.95;
controls.minDistance = 2;

const sun = new DirectionalLight(0xfff6e8, 1.5);
sun.position.set(0.7, 1, 0.3);
scene.add(new HemisphereLight(0xf4f8ff, 0x8d8a84, 1.7), sun);

const fragments = new FragmentsModels(new URL("lib/worker.js", import.meta.url).href);
// On a phone everything looks small, and the library would draw most of it as plain boxes.
// A large screen shows the same detail without it, for a third of the memory.
fragments.settings.graphicsQuality = innerWidth < 900 ? 1 : 0;

let model;
let facts;
let box;
let places;

// ---------- Drawing, only while something moves ----------

let awakeUntil = 0;
let frame = 0;

function wake(duration = 800) {
  awakeUntil = Math.max(awakeUntil, performance.now() + duration);
  frame ||= requestAnimationFrame(draw);
}

function draw(now) {
  frame = 0;
  controls.update();
  renderer.render(scene, camera);
  // Through wake: controls.update may already have asked for the next frame.
  if (now < awakeUntil) wake(0);
}

const isOpen = () => location.hash === "#maquette";

function resize() {
  const { clientWidth: width, clientHeight: height } = canvas;
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  // Not "model": it is there a moment before the building can be framed.
  if (places) {
    if (!isOpen()) frameBuilding();
    refresh();
  }
  wake();
}

/** Ask the worker for what the camera now sees, and draw it once it arrives. */
async function refresh() {
  await fragments.update(true);
  wake();
}

controls.addEventListener("change", () => {
  if (model) fragments.update();
  wake();
});
addEventListener("resize", resize);

// ---------- Opening to the whole screen, and back to the page ----------

// The address decides (#maquette), so that the browser's own back button closes the viewer.
addEventListener("hashchange", () => {
  resize();
  if (places && isOpen()) frameBuilding();
});
$("close").addEventListener("click", (event) => {
  event.preventDefault();
  // Replaced, not added: going back must then leave the page, not open the viewer again.
  location.replace("#apercu");
});

// ---------- Loading ----------

async function download(name, onProgress) {
  const response = await fetch(`${folder}/${name}`);
  if (!response.ok) throw new Error(`${name} : ${response.status}`);
  const total = Number(response.headers.get("content-length"));
  const chunks = [];
  let received = 0;
  for await (const chunk of streamOf(response)) {
    chunks.push(chunk);
    received += chunk.length;
    if (total) onProgress(Math.min(received / total, 1));
  }
  return new Uint8Array(await new Blob(chunks).arrayBuffer());
}

// Safari cannot iterate a response body directly.
async function* streamOf(response) {
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    yield value;
  }
}

function frameBuilding() {
  const center = box.getCenter(new Vector3());
  const toCamera = new Vector3(...document.body.dataset.view.split(",").map(Number)).normalize();
  const right = new Vector3(0, 1, 0).cross(toCamera).normalize();
  const up = toCamera.clone().cross(right);
  const tanY = Math.tan((camera.fov * Math.PI) / 360);
  // The closest distance from which every element fits, with some air around and above the tools.
  let distance = 0;
  const offset = new Vector3();
  for (const place of places) {
    offset.subVectors(place, center);
    const across = Math.max(
      (Math.abs(offset.dot(right)) / (tanY * camera.aspect)) * 1.12,
      (Math.abs(offset.dot(up)) / tanY) * 1.35,
    );
    distance = Math.max(distance, across + offset.dot(toCamera));
  }
  controls.target.copy(center);
  controls.maxDistance = distance * 2;
  camera.position.copy(toCamera).multiplyScalar(distance).add(center);
  controls.update();
}

async function start() {
  const bar = $("loader-bar");
  const [bytes, packed] = await Promise.all([
    download("model.frag", (part) => (bar.value = part * 0.7)),
    fetch(`${folder}/info.json`).then((r) => {
      if (!r.ok) throw new Error(`info.json : ${r.status}`);
      return r.json();
    }),
  ]);
  facts = packed;
  $("loader-text").textContent = "Préparation de la 3D…";
  model = await fragments.load(bytes, {
    modelId: folder,
    camera,
    clippingPlanes: planes,
    onProgress: ({ progress }) => (bar.value = 0.7 + progress * 0.3),
  });
  scene.add(model.object);
  model.onViewUpdated.add(() => wake());
  // The ground reaches far beyond: what is framed and cut is the building alone.
  const around = new Set(facts.around);
  const drawn = await model.getItemsIdsWithGeometry();
  fillLayers(drawn);
  const ids = drawn.filter((id) => !around.has(id));
  const boxes = await model.getBoxes(ids);
  box = boxes.reduce((all, one) => all.union(one), new Box3());
  places = boxes.map((one) => one.getCenter(new Vector3()));
  frameBuilding();
  await refresh();
  document.body.dataset.state = "ready";
}

// ---------- Zooming ----------

function pick(x, y) {
  return model.raycast({ camera, mouse: new Vector2(x, y), dom: canvas });
}

/**
 * Zoom towards what is under the fingers, or in the middle of the screen when they point at
 * the sky: otherwise a few pinches go through the building and leave an empty screen.
 */
async function aim(x, y) {
  if (!model) return;
  const under = await pick(x, y);
  controls.zoomToCursor = Boolean(under);
  const hit = under ?? (await pick(innerWidth / 2, innerHeight / 2));
  if (!hit) return;
  const forward = camera.getWorldDirection(new Vector3());
  const depth = hit.point.clone().sub(camera.position).dot(forward);
  controls.target
    .copy(camera.position)
    .addScaledVector(forward, Math.max(depth, controls.minDistance));
}

canvas.addEventListener("wheel", (event) => aim(event.clientX, event.clientY), { passive: true });
canvas.addEventListener(
  "touchstart",
  ({ touches: [a, b] }) => {
    if (b) aim((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2);
  },
  { passive: true },
);

// ---------- Reading an element ----------

const highlight = {
  color: new Color("#0a84ff"),
  renderedFaces: RenderedFaces.TWO,
  opacity: 1,
  transparent: false,
};
let selected = null;

async function select(localId) {
  if (selected !== null) await model.resetHighlight([selected]);
  selected = localId;
  if (localId !== null) await model.highlight([localId], highlight);
  showCard(localId);
  await refresh();
}

function showCard(localId) {
  $("card").hidden = localId === null;
  if (localId === null) return;
  const row = facts.items[localId] ?? [];
  const rows = $("card-rows");
  rows.replaceChildren();
  $("card-title").textContent = row.length ? facts.texts[row[1]] : "Élément sans information";
  for (let i = 2; i < row.length; i += 2) {
    const label = document.createElement("dt");
    const value = document.createElement("dd");
    label.textContent = facts.texts[row[i]];
    value.textContent = facts.texts[row[i + 1]];
    rows.append(label, value);
  }
}

// A click is a press that neither moves nor lasts, with a single finger.
let press = null;
canvas.addEventListener("pointerdown", (event) => {
  // Read once, the help would cover the model.
  $("hint").hidden = true;
  press = event.isPrimary ? { x: event.clientX, y: event.clientY, time: event.timeStamp } : null;
});
canvas.addEventListener("pointerup", async (event) => {
  if (!press || !model || event.button !== 0) return;
  const moved = Math.hypot(event.clientX - press.x, event.clientY - press.y);
  const lasted = event.timeStamp - press.time;
  press = null;
  if (moved > 8 || lasted > 600) return;
  const hit = await pick(event.clientX, event.clientY);
  await select(hit ? hit.localId : null);
});
$("card-close").addEventListener("click", () => select(null));
addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || !isOpen()) return;
  if (selected !== null) select(null);
  else $("close").click();
});

// ---------- Showing and hiding ----------

// Per group: its elements, and whether they are shown.
const layers = new Map();

function fillLayers(ids) {
  for (const group of Object.keys(groups)) layers.set(group, { ids: [], shown: true });
  for (const id of ids) layers.get(groupOf(facts.items[id] ?? [], facts.texts)).ids.push(id);
  for (const [group, label] of Object.entries(groups)) {
    const layer = layers.get(group);
    if (!layer.ids.length) continue;
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.group = group;
    button.textContent = label;
    button.setAttribute("aria-pressed", true);
    button.addEventListener("click", () => toggleLayer(layer, button));
    $("layers").append(button);
  }
}

const shownIds = () => [...layers.values()].flatMap(({ ids, shown }) => (shown ? ids : []));

async function toggleLayer(layer, button) {
  layer.shown = !layer.shown;
  button.setAttribute("aria-pressed", layer.shown);
  // Its card would describe something no longer there.
  if (!layer.shown && layer.ids.includes(selected)) await select(null);
  await model.setVisible(layer.ids, layer.shown);
  if (planes.length) cut();
  await refresh();
}

$("layers-toggle").addEventListener("click", () => {
  $("layers").hidden = !$("layers").hidden;
  $("layers-toggle").setAttribute("aria-expanded", !$("layers").hidden);
});

// ---------- Cutting ----------

// Shared by reference with the model, which skips what is cut away.
const planes = [];
const plane = new Plane();
const directions = { x: new Vector3(-1, 0, 0), y: new Vector3(0, -1, 0), z: new Vector3(0, 0, -1) };
const positions = { x: 0.5, y: Number(document.body.dataset.cut), z: 0.5 };
let axis = "y";
let sectionTimer = 0;
let sectionTurn = 0;

const section = new Mesh(
  new BufferGeometry(),
  new MeshBasicMaterial({ color: 0x3c4148, side: DoubleSide }),
);
section.frustumCulled = false;
section.visible = false;
scene.add(section);

function cut() {
  const at = box.min[axis] + (box.max[axis] - box.min[axis]) * positions[axis];
  plane.set(directions[axis], at);
  planes[0] = plane;
  renderer.clippingPlanes = planes;
  $("cut-position").value = positions[axis];
  $("cut-value").textContent = `${(at - box.min[axis]).toFixed(1).replace(".", ",")} m`;
  section.visible = false;
  clearTimeout(sectionTimer);
  sectionTimer = setTimeout(fillSection, 150);
  fragments.update();
  wake();
}

/** Paint the inside of what the plane cuts, so that walls look solid. */
async function fillSection() {
  const turn = ++sectionTurn;
  const inside = plane.clone();
  inside.constant -= 0.01;
  const { buffer, fillsIndices } = await model.getSection(inside, shownIds());
  if (turn !== sectionTurn || !planes.length) return;
  section.geometry.dispose();
  section.geometry = new BufferGeometry();
  section.geometry.setAttribute("position", new BufferAttribute(buffer, 3));
  section.geometry.setIndex(fillsIndices);
  section.matrixAutoUpdate = false;
  section.matrix.copy(model.object.matrixWorld);
  section.visible = true;
  await refresh();
}

$("cut-toggle").addEventListener("click", () => {
  const on = !planes.length;
  $("cut").hidden = !on;
  $("cut-toggle").setAttribute("aria-pressed", on);
  if (on) return cut();
  planes.length = 0;
  clearTimeout(sectionTimer);
  sectionTurn++;
  section.visible = false;
  refresh();
});
$("cut-position").addEventListener("input", (event) => {
  positions[axis] = Number(event.target.value);
  cut();
});
for (const button of document.querySelectorAll("[data-axis]")) {
  button.addEventListener("click", () => {
    axis = button.dataset.axis;
    for (const other of document.querySelectorAll("[data-axis]")) {
      other.setAttribute("aria-pressed", other === button);
    }
    cut();
  });
}
$("home").addEventListener("click", () => {
  frameBuilding();
  refresh();
});

resize();
start().catch((error) => {
  document.body.dataset.state = "failed";
  $("loader-text").textContent = `La maquette n’a pas pu se charger (${error.message}).`;
  throw error;
});
