// The sun and its shadows, the sky and the haze that hides the end of the ground.
import {
  Color, DirectionalLight, DoubleSide, Fog, HemisphereLight, Mesh, ShaderMaterial, SphereGeometry, Vector3,
} from "./lib/lib.js";

// From high to low sun.
const colors = {
  light: [new Color("#fff3e0"), new Color("#ffa257")],
  zenith: [new Color("#7ba7d4"), new Color("#56709a")],
  horizon: [new Color("#e4edf4"), new Color("#f6cfa6")],
};

/** The sky is drawn around the eye, behind everything, and no cut reaches it. */
function createDome() {
  const material = new ShaderMaterial({
    uniforms: {
      zenith: { value: new Color() },
      horizon: { value: new Color() },
      light: { value: new Color() },
      sun: { value: new Vector3() },
    },
    vertexShader: `
      varying vec3 way;
      void main() {
        way = position;
        gl_Position = (projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0)).xyww;
      }`,
    fragmentShader: `
      uniform vec3 zenith, horizon, light, sun;
      varying vec3 way;
      void main() {
        vec3 to = normalize(way);
        vec3 color = mix(horizon, zenith, pow(max(to.y, 0.0), 0.55));
        float near = max(dot(to, sun), 0.0);
        color += light * (0.25 * pow(near, 12.0) + 0.9 * smoothstep(0.9994, 0.9998, near)) * step(0.0, to.y);
        gl_FragColor = vec4(color, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    side: DoubleSide,
    depthWrite: false,
    fog: false,
  });
  const dome = new Mesh(new SphereGeometry(1, 48, 24), material);
  dome.frustumCulled = false;
  dome.renderOrder = -1;
  return dome;
}

/**
 * `center` and `radius`: the ground the shadows cover. `front`: the direction the building faces,
 * around which the sun turns; where north lies is not said anywhere on the site.
 */
export function createDaylight(scene, { center, radius, front, mapSize }) {
  const sun = new DirectionalLight();
  const sky = new HemisphereLight();
  // Two faint lights, from either side: without them, two walls in the shade look like one.
  const sides = [new DirectionalLight(0xfff1de, 0.55), new DirectionalLight(0xdde9ff, 0.25)];
  const dome = createDome();
  scene.add(sun, sun.target, sky, ...sides, ...sides.map(({ target }) => target), dome);
  scene.fog = new Fog(0xffffff);

  sun.castShadow = true;
  sun.shadow.mapSize.set(mapSize, mapSize);
  sun.shadow.normalBias = 0.06;
  Object.assign(sun.shadow.camera, {
    left: -radius, right: radius, top: radius, bottom: -radius, near: 1, far: radius * 4,
  });
  sun.target.position.copy(center);
  const facing = Math.atan2(front.x, front.z);
  sides.forEach((side, i) => {
    side.position.setFromSphericalCoords(1, 1.3, facing + (i ? -0.9 : 0.8)).add(center);
    side.target.position.copy(center);
  });

  return {
    sun,
    /** Set the time, from 7 to 21 hours. */
    setHour(hour) {
      const part = (hour - 7) / 14;
      const height = Math.sin(Math.PI * (0.05 + 0.9 * part));
      const low = 1 - Math.min(Math.max((height - 0.1) / 0.7, 0), 1);
      const mix = (name) => colors[name][0].clone().lerp(colors[name][1], low);
      const way = new Vector3().setFromSphericalCoords(
        1, Math.PI / 2 - height, facing + (0.5 - part) * 4,
      );
      sun.position.copy(way).multiplyScalar(radius * 2).add(center);
      sun.color.copy(mix("light"));
      sun.intensity = 2.1 - 0.6 * low;
      sky.color.copy(mix("zenith").lerp(new Color("#ffffff"), 0.6));
      sky.groundColor.set("#aaa499");
      sky.intensity = 1.6 - 0.4 * low;
      scene.fog.color.copy(mix("horizon"));
      const { uniforms } = dome.material;
      uniforms.zenith.value.copy(mix("zenith"));
      uniforms.horizon.value.copy(mix("horizon"));
      uniforms.light.value.copy(mix("light"));
      uniforms.sun.value.copy(way);
    },
    /** The haze starts behind the building, seen from `distance`. */
    setHaze(distance) {
      scene.fog.near = distance + radius;
      scene.fog.far = distance + radius * 4.5;
    },
  };
}
