import assert from 'node:assert/strict';
import {createServer} from 'vite';
const vite = await createServer({configFile:false,server:{middlewareMode:true,hmr:false},optimizeDeps:{noDiscovery:true}});
const {AvatarTracks,avatarInterval} = await vite.ssrLoadModule('/src/network/AvatarTracks.ts');
await vite.close();
const tracks = new AvatarTracks();
const pose = i => ({x:i*.54,z:0,mode:'walk',seq:i,sentAtMs:i*300,speed:1.8,
  yaw:i%2 ? -3.13 : 3.13,aimAngle:0,tipX:0,tipY:0,elevationDeg:0,pullback:0});
tracks.push('b',{...pose(0),x:-1,mode:'idle'},0,.095);
let next=0, prev=0, peak=0;
for(let f=0;f<390;f++){
  const now=f/60;
  if(next<18 && now>=next*.30+.035*Math.sin(next*2)) tracks.push('a',pose(next++),now,.25);
  const a=tracks.sample(now,1/60).get('a');
  assert.ok(Math.abs(a.yaw)>3);
  peak=Math.max(peak,Math.abs(a.x-prev));
  prev=a.x;
  if(next===5) assert.equal(tracks.push('a',pose(3),now,.25),false);
}
assert.ok(peak<.1 && Math.abs(prev-pose(17).x)<.001);
assert.equal(tracks.visual.get('a').mode,'idle');
assert.equal(tracks.visual.get('b').x,-1);
tracks.delete('a');
assert.equal(tracks.visual.size,1);
const count = interval=>Math.ceil(600/Math.ceil(interval*60));
console.log({peak,player:[count(.095),count(avatarInterval(false,false,true,true))],
  viewer:[count(.18),count(avatarInterval(true,false,true,true))]});
