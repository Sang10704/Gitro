import * as T from 'three';
import type { CueId } from '../types/game';
import { bladeSection } from './SignatureCues';

const palette: Partial<Record<CueId, number>> = {
  tube: 0xe1faff,
  flux: 0x5ceaff,
  katana: 0xff5862,
  carbon: 0x42e6ff,
  silverbolt: 0xd9f4ff,
  goldpearl: 0xffbe52,
  platcrystal: 0xc8afff,
  diamondice: 0x79deff,
  mastercrimson: 0xff3543,
};

// One continuous strip in cue space. No retained positions from previous frames.
function profile(id: CueId) {
  const positions: number[] = [],
    sections: number[] = [],
    indices: number[] = [];
  const steps = 112;
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    let z = 0.025 + u * 1.425,
      y = 0,
      rx = 0,
      ry = 0,
      gain = 1;
    switch (id) {
      case 'katana': {
        const blade = bladeSection(u);
        z = blade.z;
        y = (blade.top + blade.bottom) / 2;
        rx = 0.005;
        ry = (blade.top - blade.bottom) / 2;
        break;
      }
      case 'tube':
        z = 0.082 + 1.322 * u;
        rx = 0.0132;
        break;
      case 'flux':
        z = 0.052 + 0.985 * u;
        rx = z < 0.46 ? 0.011 + (0.003 * (z - 0.052)) / 0.408 : 0.014 + (0.007 * (z - 0.46)) / 0.577;
        break;
      case 'carbon':
        rx = 0.0064 + 0.006 * z;
        gain = 0.26 + 0.74 * Math.exp(-((Math.min(Math.abs(z - 0.756), Math.abs(z - 1.323)) / 0.105) ** 2));
        break;
      default:
        rx = Math.min(0.0148, 0.0063 + 0.0074 * Math.min(z, 0.56) + 0.0056 * Math.max(0, z - 0.56));
        gain = 0.78 + 0.22 * Math.cos((z - 0.55) * 8.8);
    }
    gain *= T.MathUtils.smoothstep(Math.min(u, 1 - u), 0, 0.036);
    for (const side of [-1, 1]) {
      positions.push(0, y, z);
      sections.push(rx, ry || rx, side, gain);
    }
    const j = 2 * i;
    if (i) indices.push(j - 2, j - 1, j, j, j - 1, j + 1);
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  g.setAttribute('section', new T.Float32BufferAttribute(sections, 4));
  g.setIndex(indices);
  g.computeBoundingSphere();
  g.boundingSphere!.radius += 0.04;
  return g;
}

function makeHalo(id: CueId, color: number) {
  const material = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    forceSinglePass: true,
    toneMapped: false,
    uniforms: {
      tint: { value: new T.Color(color) },
      strength: { value: 0 },
      falloff: { value: id === 'flux' || id === 'tube' ? 0.008 : 0.006 },
    },
    vertexShader: `
      attribute vec4 section;
      uniform float falloff;
      varying vec3 edge;
      void main(){
        vec4 p=modelViewMatrix*vec4(position,1.);
        vec3 axis=normalize(modelViewMatrix[2].xyz);
        vec3 eye=isOrthographic ? vec3(0.,0.,1.) : normalize(-p.xyz);
        vec3 lateral=cross(eye,axis);
        float facing=length(lateral);
        lateral/=max(facing,.00001);
        vec2 weights=vec2(dot(lateral,modelViewMatrix[0].xyz),dot(lateral,modelViewMatrix[1].xyz));
        float radius=length(weights*section.xy);
        float width=falloff*length(weights);
        float offset=section.z*(radius+2.4*width);
        p.xyz+=lateral*offset+cross(axis,lateral)*radius*.52;
        edge=vec3(offset,radius,section.w*smoothstep(.005,.09,facing));
        edge.xy/=max(width,.000001);
        gl_Position=projectionMatrix*p;
      }`,
    fragmentShader: `
      uniform vec3 tint;
      uniform float strength;
      varying vec3 edge;
      void main(){
        float d=abs(edge.x)-edge.y;
        float glow=exp(-1.35*d*d)*smoothstep(-.75,0.,d);
        gl_FragColor=vec4(tint,glow*strength*edge.z);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new T.Mesh(profile(id), material);
  mesh.name = 'stroke-light';
  return mesh;
}
const effects = new WeakMap<T.Object3D, ReturnType<typeof makeHalo>>();

export function drawStroke(
  cue: T.Object3D,
  id: CueId,
  ms: number,
  reduced: boolean,
  pull: number,
  thrust: number,
  dip: number,
) {
  const color = palette[id];
  if (!color) return;
  let mesh = effects.get(cue);
  if (reduced) {
    if (mesh) mesh.visible = false;
    return;
  }
  if (!mesh) {
    mesh = makeHalo(id, color);
    cue.add(mesh);
    effects.set(cue, mesh);
  }
  mesh.visible = true;
  const power = T.MathUtils.clamp(Math.max(pull / 0.85, thrust), 0, 1);
  const base = id === 'tube' || id === 'flux' ? 0.5 : 0.39;
  mesh.material.uniforms.strength.value = (base + 0.025 * Math.sin(ms * 0.0017) + 0.21 * power) * (1 - dip);
}

export function disposeStroke(cue?: T.Object3D) {
  if (!cue) return;
  const mesh = effects.get(cue);
  if (mesh) {
    mesh.removeFromParent();
    mesh.geometry.dispose();
    mesh.material.dispose();
    effects.delete(cue);
  }
}
