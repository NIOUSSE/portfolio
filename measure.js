// Measuring between two points of the model: a line and its length, drawn over the 3D.
import { Vector3 } from "./lib/lib.js";

// Nearer than this on the screen, a corner or an edge attracts the point.
const REACH = 16;

/** `drawing`: an SVG holding a line, two ends and a text. `show`: told the length, or null. */
export function createRuler({ camera, canvas, drawing, show }) {
  const line = drawing.querySelector("line");
  const ends = drawing.querySelectorAll("circle");
  const label = drawing.querySelector("text");
  let points = [];
  let aimed = null;

  function onScreen(point) {
    const seen = point.clone().project(camera);
    return {
      x: ((seen.x + 1) / 2) * canvas.clientWidth,
      y: ((1 - seen.y) / 2) * canvas.clientHeight,
      behind: seen.z > 1,
    };
  }

  /** The corner, or else the edge, of the face that was hit, when it is near enough. */
  function snap({ point, facePoints }) {
    const at = onScreen(point);
    const gap = (other) => {
      const { x, y, behind } = onScreen(other);
      return behind ? Infinity : Math.hypot(x - at.x, y - at.y);
    };
    const nearest = (all) =>
      all.map((one) => ({ one, far: gap(one) })).sort((a, b) => a.far - b.far)[0];
    const corners = [];
    for (let i = 0; i + 2 < (facePoints?.length ?? 0); i += 3) {
      corners.push(new Vector3(...facePoints.slice(i, i + 3)));
    }
    const corner = nearest(corners);
    if (corner?.far < REACH) return corner.one;
    const edge = nearest(
      corners.map((from, i) => {
        const way = corners[(i + 1) % corners.length].clone().sub(from);
        const part = point.clone().sub(from).dot(way) / (way.lengthSq() || 1);
        return from.clone().addScaledVector(way, Math.min(Math.max(part, 0), 1));
      }),
    );
    return edge?.far < REACH ? edge.one : point.clone();
  }

  const length = ([a, b]) => `${a.distanceTo(b).toFixed(2).replace(".", ",")} m`;

  const ruler = {
    /** Show where a click would fall. */
    aim(hit) {
      aimed = hit && points.length < 2 ? snap(hit) : null;
    },
    /** Take a point; the third one starts again. */
    add(hit) {
      if (!hit) return;
      if (points.length === 2) points = [];
      points.push(snap(hit));
      aimed = null;
      show(points.length === 2 ? length(points) : null, points.length);
    },
    clear() {
      points = [];
      aimed = null;
      show(null, 0);
    },
    /** Follow the camera. */
    draw() {
      const shown = aimed ? [...points, aimed] : points;
      const seen = shown.map(onScreen);
      const hidden = seen.some(({ behind }) => behind);
      ends.forEach((end, i) => {
        end.style.display = seen[i] && !hidden ? "" : "none";
        if (seen[i]) Object.entries({ cx: seen[i].x, cy: seen[i].y }).forEach(([k, v]) => end.setAttribute(k, v));
      });
      const whole = seen.length === 2 && !hidden;
      line.style.display = label.style.display = whole ? "" : "none";
      if (!whole) return;
      const [a, b] = seen;
      Object.entries({ x1: a.x, y1: a.y, x2: b.x, y2: b.y }).forEach(([k, v]) => line.setAttribute(k, v));
      label.setAttribute("x", (a.x + b.x) / 2);
      label.setAttribute("y", (a.y + b.y) / 2 - 12);
      label.textContent = length(shown);
    },
  };
  return ruler;
}
