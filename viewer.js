import {
  Box3, BufferAttribute, BufferGeometry, CircleGeometry, Color, DoubleSide, FragmentsModels, Mesh,
  MeshBasicMaterial, MeshLambertMaterial, LinearToneMapping, OrbitControls, PerspectiveCamera, Plane,
  RenderedFaces, Scene, Sphere, Vector2, Vector3, WebGLRenderer,
} from "./lib/lib.js";
import { createDaylight } from "./daylight.js";
import { categoryOf, groupOf, groups } from "./groups.js";
import { createRuler } from "./measure.js";
import { obstacles, readShapes, shadowCasters } from "./shapes.js";
import { createWalker } from "./walk.js";

const $ = (id) => document.getElementById(id);
const canvas = $("view");
const small = innerWidth < 900;
const touch = matchMedia("(hover: none)").matches;
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The building on the screen, from its entry in buildings.js and its folder. */
export async function show(building, folder) {
  const renderer = new WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.toneMapping = LinearToneMapping;
  renderer.localClippingEnabled = true;
  renderer.shadowMap.enabled = true;
  // The building does not move: its shadows are drawn again only when the sun or a cut does.
  renderer.shadowMap.autoUpdate = false;
  const scene = new Scene();
  const camera = new PerspectiveCamera(45, 1, 0.5, 3000);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.maxPolarAngle = Math.PI * 0.95;
  controls.minDistance = 2;

  const fragments = new FragmentsModels(new URL("lib/worker.js", import.meta.url).href);
  // On a phone everything looks small, and the library would draw most of it as plain boxes.
  // A large screen shows the same detail without it, for a third of the memory.
  fragments.settings.graphicsQuality = small ? 1 : 0;

  let mode = "page";
  let model;
  let facts;
  let box;
  let places;
  let daylight;
  let casters;
  let shapes;
  let walker;

  // ---------- Drawing, only while something moves ----------

  let awakeUntil = 0;
  let frame = 0;
  let last = 0;
  let slow = 0;

  function wake(duration = 800) {
    awakeUntil = Math.max(awakeUntil, performance.now() + duration);
    frame ||= requestAnimationFrame(draw);
  }

  function draw(now) {
    frame = 0;
    // After a pause, the time spent asleep does not count.
    const seconds = Math.min((now - last) / 1000, 0.1);
    last = now;
    // Shadows weigh on a slow computer: it does without them.
    slow = seconds > 0.045 ? slow + 1 : 0;
    if (slow > 40 && daylight?.sun.castShadow) $("shadows").click();
    if (flight) fly(now);
    else if (mode === "walk") walk(seconds);
    else if (mode === "page") sway(now);
    else controls.update();
    if (casters) casters.visible = renderer.shadowMap.needsUpdate;
    renderer.render(scene, camera);
    ruler.draw();
    // Through wake: controls.update may already have asked for the next frame.
    if (now < awakeUntil) wake(0);
  }

  function resize() {
    const { clientWidth: width, clientHeight: height } = canvas;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    shift();
    camera.updateProjectionMatrix();
    // Not "model": it is there a moment before the building can be framed.
    if (places) {
      if (mode === "page") frameBuilding();
      refresh();
    }
    wake();
  }

  /** In the page, the building leaves room for the title. */
  function shift() {
    const { clientWidth: width, clientHeight: height } = canvas;
    if (mode !== "page") return camera.clearViewOffset();
    const aside = width > height ? 0.1 : 0;
    camera.setViewOffset(width, height, -width * aside, height * 0.07, width, height);
  }

  /** Ask the worker for what the camera now sees, and draw it once it arrives. */
  async function refresh() {
    await fragments.update(true);
    wake();
  }

  function castShadows() {
    renderer.shadowMap.needsUpdate = true;
    wake();
  }

  function moved() {
    if (model) fragments.update();
    wake();
  }

  controls.addEventListener("change", moved);
  new ResizeObserver(resize).observe(canvas);

  // ---------- The page, the model in full screen, the visit on foot ----------

  const modes = { "#maquette": "orbit", "#visite": "walk" };
  // Where a visit asked from the list of views begins.
  let wanted = null;

  // The address decides, so that the browser's own back button closes the viewer.
  async function readAddress() {
    const next = modes[location.hash] ?? "page";
    if (next === mode) return;
    const before = mode;
    if (before === "walk") leaveWalk();
    mode = next;
    document.body.dataset.mode = mode;
    for (const link of document.querySelectorAll("[data-mode-link]")) {
      link.toggleAttribute("aria-current", link.dataset.modeLink === mode);
    }
    controls.enabled = mode === "orbit";
    if (mode !== "orbit") {
      openTool(null);
      uncut();
      await select(null);
    }
    if (!places) return;
    camera.fov = mode === "walk" ? 68 : 45;
    camera.near = mode === "walk" ? 0.08 : 0.5;
    resize();
    if (mode === "walk") await startWalk();
    else if (before === "walk" && mode === "orbit" && !wanted) $("home").click();
    else if (!wanted) frameBuilding();
    wanted = null;
    hint();
    await refresh();
  }

  addEventListener("hashchange", readAddress);
  for (const link of document.querySelectorAll("#close, [data-mode-link]")) {
    link.addEventListener("click", (event) => {
      event.preventDefault();
      // Replaced, not added: going back must then leave the viewer, not change the way of looking.
      location.replace(link.getAttribute("href"));
    });
  }

  function hint() {
    $("hint").hidden = mode === "walk" && !touch;
    $("hint").textContent =
      mode === "walk"
        ? "À gauche, le pouce avance. À droite, il regarde. Toucher un élément pour le lire."
        : touch
          ? "Un doigt pour tourner, deux pour zoomer. Toucher un élément pour le lire."
          : "Glisser pour tourner, molette pour zoomer, cliquer sur un élément pour le lire.";
  }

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

  // The 3D file moves the building, and lays the heights upright: where its own places end up.
  const origin = new Vector3();
  const toScene = ([x, y, z]) => new Vector3(x, z, -y).add(origin);

  /** See the whole building from `way`, or from the side chosen for it. */
  function wholeView(way = building.view) {
    const center = box.getCenter(new Vector3());
    const toCamera = new Vector3(...way).normalize();
    const right = new Vector3(0, 1, 0).cross(toCamera).normalize();
    const up = toCamera.clone().cross(right);
    const tanY = Math.tan((45 * Math.PI) / 360);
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
    return { eye: toCamera.multiplyScalar(distance).add(center), at: center, distance };
  }

  function frameBuilding() {
    const { eye, at, distance } = wholeView();
    controls.maxDistance = distance * 2;
    daylight.setHaze(distance);
    controls.target.copy(at);
    camera.position.copy(eye);
    camera.lookAt(at);
    controls.update();
  }

  const kinds = new Map();
  function kindOf(id) {
    if (!kinds.has(id)) {
      const row = facts.items[id] ?? [];
      const group = groupOf(row, facts.texts);
      // A visitor goes through doors, plants and people, and under the networks.
      const category = categoryOf(row, facts.texts);
      const open = group === "networks" || /^(Portes|Plantes|Environnement)/.test(category);
      kinds.set(id, { group, open, category });
    }
    return kinds.get(id);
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
      onProgress: ({ progress }) => (bar.value = 0.7 + progress * 0.2),
    });
    const shade = (tile) => (tile.receiveShadow = true);
    for (const tile of model.tiles.values()) shade(tile);
    model.tiles.onItemSet.add(({ value }) => shade(value));
    scene.add(model.object);
    origin.fromArray(await model.getCoordinates());
    model.onViewUpdated.add(() => wake());
    // The ground reaches far beyond: what is framed and cut is the building alone.
    const around = new Set(facts.around);
    const drawn = await model.getItemsIdsWithGeometry();
    fillLayers(drawn);
    const ids = drawn.filter((id) => !around.has(id));
    const boxes = await model.getBoxes(ids);
    box = boxes.reduce((all, one) => all.union(one), new Box3());
    places = boxes.map((one) => one.getCenter(new Vector3()));
    const { center, radius } = box.getBoundingSphere(new Sphere());
    daylight = createDaylight(scene, {
      center, radius: radius * 1.3, front: new Vector3(...building.view), mapSize: small ? 2048 : 4096,
    });
    if (building.ground !== undefined) layGround(center, radius, building.ground + origin.y);
    shapes = await readShapes(model, drawn.filter((id) => kindOf(id).group !== "networks"), kindOf);
    casters = shadowCasters(shapes, planes);
    scene.add(casters);
    setHour();
    fillViews();
    mode = "page";
    frameBuilding();
    resize();
    await refresh();
    document.body.dataset.state = "ready";
    // The address may already ask for the model or the visit.
    await readAddress();
  }

  /** A plain ground for a building that has none of its own. */
  function layGround(center, radius, height) {
    const ground = new Mesh(
      new CircleGeometry(radius * 12, 64).rotateX(-Math.PI / 2),
      new MeshLambertMaterial({ color: 0x7f9c5f }),
    );
    ground.position.set(center.x, height, center.z);
    ground.receiveShadow = true;
    ground.updateMatrixWorld();
    scene.add(ground);
    shapesOfGround.push({
      group: "outside", open: false, clear: false, places: [ground.matrixWorld],
      positions: ground.geometry.attributes.position.array, indices: ground.geometry.index.array,
    });
  }
  const shapesOfGround = [];

  // ---------- Moving the eye by itself ----------

  let flight = null;

  /** Glide to a point of view, then settle there. */
  function flyTo(eye, at, fov, settle) {
    const way = camera.getWorldDirection(new Vector3());
    const from = { eye: camera.position.clone(), fov: camera.fov };
    from.at = from.eye.clone().addScaledVector(way, from.eye.distanceTo(at) || 1);
    flight = { from, eye, at, fov, settle, began: performance.now(), lasts: still ? 1 : 1500 };
    wake(flight.lasts + 800);
  }

  function fly(now) {
    const { from, eye, at, fov, settle, began, lasts } = flight;
    const part = Math.min(Math.max((now - began) / lasts, 0), 1);
    const eased = part < 0.5 ? 4 * part ** 3 : 1 - (2 - 2 * part) ** 3 / 2;
    camera.position.lerpVectors(from.eye, eye, eased);
    camera.lookAt(new Vector3().lerpVectors(from.at, at, eased));
    camera.fov = from.fov + (fov - from.fov) * eased;
    camera.updateProjectionMatrix();
    fragments.update();
    if (part < 1) return;
    flight = null;
    settle();
    refresh();
  }

  // In the page, the building turns a little from side to side, while it is on the screen.
  let swaying = false;
  const turn = { began: 0, angle: 0 };

  function sway(now) {
    if (!swaying) return;
    turn.began ||= now;
    const angle = 0.22 * Math.sin((now - turn.began) / 9000);
    const { target } = controls;
    camera.position.sub(target).applyAxisAngle(new Vector3(0, 1, 0), angle - turn.angle).add(target);
    camera.lookAt(target);
    turn.angle = angle;
    moved();
  }
  new IntersectionObserver(([{ isIntersecting }]) => {
    swaying = isIntersecting && !still && !touch;
    wake();
  }).observe($("apercu"));

  // ---------- Walking ----------

  async function startWalk() {
    if (!walker) {
      document.body.dataset.state = "building";
      $("gate").hidden = true;
      // Long enough to be seen: the largest building takes a second or two.
      await new Promise((resolve) => setTimeout(resolve, 60));
      walker = createWalker(camera, obstacles([...shapes, ...shapesOfGround]));
      shapes = null;
      document.body.dataset.state = "ready";
    }
    const [, eye, at] = wanted ?? building.visit[0];
    walker.place(toScene(eye), toScene(at));
    $("gate").hidden = touch;
  }

  function leaveWalk() {
    renderer.toneMappingExposure = 1;
    walker?.release();
    document.exitPointerLock?.();
    openDoors([]);
  }

  /** As eyes do, get used to the shade of a room, and to the daylight outside. */
  function adapt(seconds) {
    const wanted = mode === "walk" && walker.isInside() ? 1.55 : 1;
    const missing = wanted - renderer.toneMappingExposure;
    if (Math.abs(missing) < 0.01) return;
    renderer.toneMappingExposure += missing * (1 - Math.exp(-3 * seconds));
    wake();
  }

  function walk(seconds) {
    if (!walker) return;
    adapt(seconds);
    if (!walker.step(seconds)) return;
    openDoors(doors.filter(({ at }) => at.distanceTo(walker.feet) < 1.9));
    moved();
  }

  // The doors nearby disappear, and come back behind the visitor.
  const doors = [];
  let opened = [];
  async function openDoors(near) {
    const shut = opened.filter((door) => !near.includes(door)).map(({ id }) => id);
    const open = near.filter((door) => !opened.includes(door)).map(({ id }) => id);
    opened = near;
    if (open.length) await model.setVisible(open, false);
    if (shut.length && layers.get("inside").shown) await model.setVisible(shut, true);
    if (open.length || shut.length) await refresh();
  }

  const locked = () => document.pointerLockElement === canvas;

  async function lock() {
    if (touch) return;
    openTool(null);
    try {
      await canvas.requestPointerLock();
    } catch {
      // Chrome refuses for a second after Échap: the invitation stays on the screen for another click.
    }
  }

  $("enter").addEventListener("click", lock);
  document.addEventListener("pointerlockchange", () => {
    $("gate").hidden = locked() || mode !== "walk";
    $("enter").textContent = "Reprendre la visite";
    $("sight").hidden = !locked();
    if (!locked()) walker?.release();
  });
  document.addEventListener("mousemove", (event) => {
    if (!locked()) return;
    walker.turn(event.movementX * 0.0022, event.movementY * 0.0022);
    moved();
  });
  addEventListener("keydown", (event) => {
    if (mode !== "walk" || event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.target.matches("input") || !walker?.press(event.code, true)) return;
    event.preventDefault();
    wake();
  });
  addEventListener("keyup", (event) => walker?.press(event.code, false));
  addEventListener("blur", () => walker?.release());

  // On a touch screen: the left thumb walks, the other one looks around.
  const thumbs = { walk: null, look: null };
  const REACH = 52;
  canvas.addEventListener("pointerdown", (event) => {
    if (mode !== "walk" || locked()) return;
    const use = touch && event.clientX < innerWidth * 0.45 ? "walk" : "look";
    if (thumbs[use]) return;
    thumbs[use] = { id: event.pointerId, x: event.clientX, y: event.clientY };
    canvas.setPointerCapture(event.pointerId);
    if (use === "walk") {
      $("stick").style.translate = `${event.clientX - 60}px ${event.clientY - 60}px`;
      $("stick").dataset.held = "";
    }
  });
  canvas.addEventListener("pointermove", (event) => {
    if (mode !== "walk" || locked()) return;
    const { walk: left, look: right } = thumbs;
    if (left?.id === event.pointerId) {
      const [x, y] = [event.clientX - left.x, event.clientY - left.y];
      const length = Math.max(Math.hypot(x, y), REACH);
      walker.stick.x = x / length;
      walker.stick.y = -y / length;
      $("stick").firstElementChild.style.translate = `${(x / length) * REACH}px ${(y / length) * REACH}px`;
      wake();
    } else if (right?.id === event.pointerId) {
      // The view follows the finger, as if it held the building.
      walker.turn((right.x - event.clientX) * 0.005, (right.y - event.clientY) * 0.005);
      Object.assign(right, { x: event.clientX, y: event.clientY });
      moved();
    }
  });
  for (const end of ["pointerup", "pointercancel"]) {
    canvas.addEventListener(end, (event) => {
      if (thumbs.look?.id === event.pointerId) thumbs.look = null;
      if (thumbs.walk?.id !== event.pointerId) return;
      thumbs.walk = null;
      walker.release();
      delete $("stick").dataset.held;
      $("stick").style.translate = $("stick").firstElementChild.style.translate = "";
    });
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
    if (!model || mode !== "orbit") return;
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

  // ---------- Reading an element, or measuring ----------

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
    if (model) await refresh();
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

  const ruler = createRuler({
    camera,
    canvas,
    drawing: $("ruler"),
    show(length, count) {
      $("measure-value").textContent = length ?? "";
      $("measure-help").textContent =
        count === 1
          ? "Choisir le second point."
          : "Cliquer sur deux points de la maquette. Le point s’accroche aux angles et aux arêtes.";
    },
  });
  const measuring = () => tool === "measure";

  // A click is a press that neither moves nor lasts, with a single finger.
  let press = null;
  canvas.addEventListener("pointerdown", (event) => {
    // Read once, the help would cover the model.
    $("hint").hidden = true;
    press = event.isPrimary ? { x: event.clientX, y: event.clientY, time: event.timeStamp } : null;
  });
  canvas.addEventListener("pointerup", async (event) => {
    if (!press || !places || event.button !== 0) return;
    const moved = Math.hypot(event.clientX - press.x, event.clientY - press.y);
    const lasted = event.timeStamp - press.time;
    press = null;
    if (moved > 8 || lasted > 600) return;
    if (mode === "walk" && !touch && !locked() && !measuring()) return lock();
    const at = locked() ? [innerWidth / 2, innerHeight / 2] : [event.clientX, event.clientY];
    const hit = await pick(...at);
    if (measuring()) {
      ruler.add(hit);
      return wake();
    }
    await select(hit ? hit.localId : null);
  });
  let aiming = false;
  canvas.addEventListener("pointermove", async (event) => {
    if (!measuring() || aiming || event.buttons || touch) return;
    aiming = true;
    ruler.aim(await pick(event.clientX, event.clientY));
    aiming = false;
    wake();
  });
  $("card-close").addEventListener("click", () => select(null));
  addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || mode === "page") return;
    if (selected !== null) select(null);
    else if (tool) openTool(null);
    else $("close").click();
  });

  // ---------- The tools: one panel at a time ----------

  let tool = null;

  function openTool(name) {
    tool = name;
    for (const button of document.querySelectorAll("[data-tool]")) {
      const open = button.dataset.tool === name;
      button.setAttribute("aria-expanded", open);
      $(button.dataset.tool).hidden = !open;
    }
    ruler.clear();
    if (name) $("hint").hidden = true;
    if (name === "cut" && !planes.length) cut();
    wake();
  }
  for (const button of document.querySelectorAll("[data-tool]")) {
    button.addEventListener("click", () => openTool(tool === button.dataset.tool ? null : button.dataset.tool));
  }

  function addButton(list, label, onClick) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", () => onClick(button));
    list.append(button);
    return button;
  }

  // ---------- Views ----------

  function fillViews() {
    for (const [label, eye, at] of building.views ?? []) {
      addButton($("views-outside"), label, () => lookFrom(toScene(eye), toScene(at)));
    }
    for (const view of building.visit) addButton($("views-inside"), view[0], () => walkTo(view));
    addButton($("floors-list"), "Tout le bâtiment", () => uncut()).setAttribute("aria-pressed", true);
    for (const [label, height] of building.floors.toReversed()) {
      addButton($("floors-list"), label, (button) => showFloor(height, button));
    }
  }

  function lookFrom(eye, at) {
    if (mode === "walk") {
      // Without framing the building first: the eye leaves from where the visitor stands.
      wanted = true;
      location.replace("#maquette");
    }
    controls.enabled = false;
    flyTo(eye, at, 45, () => {
      controls.target.copy(at);
      controls.enabled = mode === "orbit";
    });
  }

  function walkTo(view) {
    const [, eye, at] = view;
    flyTo(toScene(eye), toScene(at), 68, () => {
      wanted = view;
      if (mode === "walk") startWalk().then(() => (wanted = null));
      else location.replace("#visite");
    });
  }

  $("home").addEventListener("click", () => {
    const { eye, at } = wholeView();
    lookFrom(eye, at);
  });

  // ---------- Showing and hiding ----------

  // Per group: its elements, and whether they are shown.
  const layers = new Map();

  function fillLayers(ids) {
    for (const group of Object.keys(groups)) layers.set(group, { ids: [], shown: true });
    for (const id of ids) layers.get(kindOf(id).group).ids.push(id);
    for (const [group, label] of Object.entries(groups)) {
      const layer = layers.get(group);
      if (!layer.ids.length) continue;
      const button = addButton($("layers-list"), label, () => toggleLayer(group, button));
      button.dataset.group = group;
      button.setAttribute("aria-pressed", true);
    }
    const found = ids.filter((id) => kindOf(id).category === "Portes");
    model.getBoxes(found).then((boxes) => {
      boxes.forEach((one, i) => doors.push({ id: found[i], at: one.getCenter(new Vector3()).setY(one.min.y) }));
    });
  }

  const shownIds = () => [...layers.values()].flatMap(({ ids, shown }) => (shown ? ids : []));

  async function toggleLayer(group, button) {
    const layer = layers.get(group);
    layer.shown = !layer.shown;
    button.setAttribute("aria-pressed", layer.shown);
    for (const caster of casters.children) {
      if (caster.userData.group === group) caster.visible = layer.shown;
    }
    // Its card would describe something no longer there.
    if (!layer.shown && layer.ids.includes(selected)) await select(null);
    await model.setVisible(layer.ids, layer.shown);
    if (planes.length) cut();
    castShadows();
    await refresh();
  }

  // ---------- Cutting ----------

  // Shared by reference with the model, which skips what is cut away.
  const planes = [];
  const plane = new Plane();
  const directions = { x: new Vector3(-1, 0, 0), y: new Vector3(0, -1, 0), z: new Vector3(0, 0, -1) };
  const positions = { x: 0.5, y: building.cut, z: 0.5 };
  let axis = "y";
  let sectionTimer = 0;
  let sectionTurn = 0;

  const section = new Mesh(
    new BufferGeometry(),
    new MeshBasicMaterial({ color: 0x2c3138, side: DoubleSide }),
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
    // Heights are told from the ground floor, not from the bottom of the foundations.
    const from = axis === "y" ? building.floors[0][1] + origin.y : box.min[axis];
    $("cut-value").textContent = `${(at - from).toFixed(1).replace(".", ",")} m`;
    markFloor(null);
    section.visible = false;
    clearTimeout(sectionTimer);
    sectionTimer = setTimeout(fillSection, 150);
    fragments.update();
    wake();
  }

  function uncut() {
    markFloor($("floors-list").firstElementChild);
    if (!planes.length) return;
    planes.length = 0;
    clearTimeout(sectionTimer);
    sectionTurn++;
    section.visible = false;
    castShadows();
    refresh();
  }

  /** Paint the inside of what the plane cuts, so that walls look solid. */
  async function fillSection() {
    const turn = ++sectionTurn;
    const inside = plane.clone();
    inside.constant -= 0.01;
    castShadows();
    // A tree sliced flat would show a dark disc.
    const cuttable = shownIds().filter((id) => kindOf(id).category !== "Plantes");
    const { buffer, fillsIndices } = await model.getSection(inside, cuttable);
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

  function setAxis(name) {
    axis = name;
    for (const button of document.querySelectorAll("[data-axis]")) {
      button.setAttribute("aria-pressed", button.dataset.axis === axis);
    }
  }

  function markFloor(chosen) {
    for (const button of $("floors-list").children) button.setAttribute("aria-pressed", button === chosen);
  }

  /** Take away what is above a floor: cut at the height of a chest, and look from above. */
  function showFloor(height, button) {
    setAxis("y");
    positions.y = (height + 1.5 + origin.y - box.min.y) / (box.max.y - box.min.y);
    cut();
    markFloor(button);
    const [x, , z] = building.view;
    const flat = Math.hypot(x, z);
    const { eye, at } = wholeView([x / flat, 1.5, z / flat]);
    lookFrom(eye, at);
  }

  $("cut-off").addEventListener("click", () => {
    uncut();
    openTool(null);
  });
  $("cut-position").addEventListener("input", (event) => {
    positions[axis] = Number(event.target.value);
    cut();
  });
  for (const button of document.querySelectorAll("[data-axis]")) {
    button.addEventListener("click", () => {
      setAxis(button.dataset.axis);
      cut();
    });
  }

  // ---------- Sun ----------

  function setHour() {
    const hour = Number($("sun-hour").value);
    $("sun-value").textContent = `${Math.floor(hour)} h ${String((hour % 1) * 60).padStart(2, "0")}`;
    daylight.setHour(hour);
    castShadows();
  }
  $("sun-hour").addEventListener("input", setHour);
  $("shadows").addEventListener("click", () => {
    daylight.sun.castShadow = !daylight.sun.castShadow;
    $("shadows").setAttribute("aria-pressed", daylight.sun.castShadow);
    castShadows();
  });

  ruler.clear();
  resize();
  // For the tests, where the visitor stands and where it should; for outils/shoot_views.cjs, the camera.
  window.viewer = { building, camera, controls, renderer, flyTo, toScene, get walker() { return walker; } };
  await start();
}
