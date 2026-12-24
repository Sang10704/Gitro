import { createServer } from 'vite';
import { MeshoptSimplifier } from 'meshoptimizer';
import { writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const vite = await createServer({configFile:false,server:{middlewareMode:true,hmr:false},optimizeDeps:{noDiscovery:true}});
const {sculptHand} = await vite.ssrLoadModule('/scripts/pointer-sculpt.ts');
await vite.close();
await MeshoptSimplifier.ready;
const g=sculptHand();
const p=g.attributes.position, n=g.attributes.normal, c=g.attributes.color;
const vertices=[], xyz=[], indices=[], lookup=new Map();
for(let i=0;i<p.count;i++){
  const v=[p.getX(i),p.getY(i),p.getZ(i)];
  const key=v.map(a=>Math.round(a*1e7)).join(',');
  if(!lookup.has(key)){
    lookup.set(key,vertices.length);
    vertices.push(i);
    xyz.push(...v);
  }
  indices.push(lookup.get(key));
}
const [tris]=MeshoptSimplifier.simplify(new Uint32Array(indices),new Float32Array(xyz),3,5400*3,.004);
const ids=[...new Set(tris)];
const remap=new Map(ids.map((id,i)=>[id,i]));
const data=Buffer.alloc(ids.length*10+tris.length*2);
let tip=Infinity;
for(const id of ids) tip=Math.min(tip,p.getZ(vertices[id]));
assert.ok(tip<.0004);
let first=Infinity;
for(const id of ids){
  const i=vertices[id];
  if(p.getZ(i)===tip)first=Math.min(first,i);
}
for(const [k,id] of ids.entries()){
  const i=vertices[id], offset=k*10;
  for(let j=0;j<3;j++){
    data.writeInt16LE(i===first?0:Math.round(xyz[id*3+j]*1e5),offset+2*j);
    data.writeInt8(Math.round(n.array[3*i+j]*127),offset+6+j);
  }
  data[offset+9]=Math.round(c.getX(i)*255);
}
tris.forEach((id,k)=>data.writeUInt16LE(remap.get(id),ids.length*10+k*2));
console.log(ids.length,tris.length/3,tip);
writeFileSync('src/assets/PointerHand.generated.ts',`// Generated with node scripts/bake-pointer.mjs
export const count = ${ids.length};
export const packed = '${data.toString('base64')}';
`);
