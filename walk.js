// Walking through the building: a body that walls stop, that climbs steps and falls when nothing holds it.
import { Box3, Line3, Ray, Vector3 } from "./lib/lib.js";

const EYES = 1.65;
const RADIUS = 0.25;
// What a foot can climb at once; what is lower does not stop the body.
const STEP = 0.45;
const HEAD = 1.75;
const WALK = 2.4;
const RUN = 6;
const GRAVITY = 9.8;
const FEET = [[0, 0], [0.15, 0], [-0.15, 0], [0, 0.15], [0, -0.15]];

// Places on the keyboard, not letters: ZQSD in France is WASD elsewhere.
const keys = {
  KeyW: [0, 1], KeyS: [0, -1], KeyA: [-1, 0], KeyD: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1],
};
const turns = { ArrowLeft: 1, ArrowRight: -1 };

/** `walls`: what shapes.js made of the building. The body starts where `place` puts it. */
export function createWalker(camera, walls) {
  const held = new Set();
  const stick = { x: 0, y: 0 };
  const feet = new Vector3();
  const start = new Vector3();
  const look = { yaw: 0, pitch: 0 };
  let eyes = 0;
  let falling = 0;

  const ray = new Ray();
  const down = new Vector3(0, -1, 0);
  const up = new Vector3(0, 1, 0);
  /** The height of the floor under the feet, if it is within reach of a step. */
  function floor() {
    let highest = -Infinity;
    for (const [x, z] of FEET) {
      ray.set(new Vector3(feet.x + x, feet.y + STEP, feet.z + z), down);
      const hit = walls.raycastFirst(ray, 2);
      if (hit && hit.distance < STEP * 2) highest = Math.max(highest, hit.point.y);
    }
    return highest;
  }

  const body = new Line3();
  const around = new Box3();
  const onWall = new Vector3();
  const onBody = new Vector3();
  /** Push the body out of the walls, sideways only. */
  function leaveWalls() {
    body.start.set(feet.x, feet.y + STEP + RADIUS, feet.z);
    body.end.set(feet.x, feet.y + HEAD - RADIUS, feet.z);
    around.setFromPoints([body.start, body.end]).expandByScalar(RADIUS);
    walls.shapecast({
      intersectsBounds: (box) => box.intersectsBox(around),
      intersectsTriangle: (triangle) => {
        const distance = triangle.closestPointToSegment(body, onWall, onBody);
        if (distance >= RADIUS) return;
        const push = onBody.sub(onWall).setY(0);
        const length = push.length();
        if (length < 1e-4) return;
        push.multiplyScalar((RADIUS - distance) / length);
        body.start.add(push);
        body.end.add(push);
      },
    });
    feet.x = body.start.x;
    feet.z = body.start.z;
  }

  function see() {
    camera.position.set(feet.x, eyes, feet.z);
    camera.rotation.set(look.pitch, look.yaw, 0, "YXZ");
  }

  const walker = {
    feet,
    look,
    stick,
    /** Stand with the eyes at `eye`, looking at `target`. */
    place(eye, target) {
      feet.copy(eye).setY(eye.y - EYES);
      const ground = floor();
      if (ground > -Infinity) feet.y = ground;
      start.copy(feet);
      const way = target.clone().sub(eye);
      look.yaw = Math.atan2(-way.x, -way.z);
      look.pitch = Math.atan2(way.y, Math.hypot(way.x, way.z));
      eyes = feet.y + EYES;
      falling = 0;
      see();
    },
    turn(x, y) {
      look.yaw -= x;
      look.pitch = Math.min(Math.max(look.pitch - y, -1.5), 1.5);
      see();
    },
    /** Hold or release a key; tells whether it is one of ours. */
    press(code, on) {
      if (!(code in keys || code in turns || code.startsWith("Shift"))) return false;
      held[on ? "add" : "delete"](code);
      return true;
    },
    /** Is there a roof or a ceiling overhead? */
    isInside() {
      ray.set(camera.position, up);
      return Boolean(walls.raycastFirst(ray, 2));
    },
    release() {
      held.clear();
      stick.x = stick.y = 0;
    },
    /** Live through `seconds`; tells whether anything moved. */
    step(seconds) {
      let [x, y, turning] = [stick.x, stick.y, 0];
      for (const code of held) {
        x += keys[code]?.[0] ?? 0;
        y += keys[code]?.[1] ?? 0;
        turning += turns[code] ?? 0;
      }
      look.yaw += turning * 1.8 * seconds;
      const length = Math.max(Math.hypot(x, y), 1);
      const fast = held.has("ShiftLeft") || held.has("ShiftRight") || Math.hypot(stick.x, stick.y) > 0.95;
      const speed = (fast ? RUN : WALK) / length;
      const [sin, cos] = [Math.sin(look.yaw), Math.cos(look.yaw)];
      // In slices shorter than the body, or a slow computer would go through a wall.
      const slices = Math.max(Math.ceil(seconds * 60), 1);
      const slice = seconds / slices;
      const before = feet.clone();
      const seen = eyes;
      for (let i = 0; i < slices; i++) {
        feet.x += (x * cos - y * sin) * speed * slice;
        feet.z += (-x * sin - y * cos) * speed * slice;
        leaveWalls();
        const ground = floor();
        // Falling, the feet stop on the floor; standing, they follow it down a step.
        if (ground > -Infinity && (!falling || feet.y - falling * slice <= ground)) {
          feet.y = ground;
          falling = 0;
        } else {
          falling += GRAVITY * slice;
          feet.y -= falling * slice;
        }
        eyes += (feet.y + EYES - eyes) * (falling ? 1 : 1 - Math.exp(-14 * slice));
      }
      // Off the edge of the ground: back to where the visit began.
      if (feet.y < start.y - 30) {
        feet.copy(start);
        eyes = feet.y + EYES;
        falling = 0;
      }
      see();
      return Boolean(turning) || Math.abs(seen - eyes) > 1e-4 || before.distanceToSquared(feet) > 1e-9;
    },
  };
  return walker;
}
