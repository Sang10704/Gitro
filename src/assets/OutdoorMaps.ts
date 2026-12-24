import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { MapDefinition } from '../scene/MapConfig';

const tau = 2*Math.PI;
const outdoorTextureCache = new Map<string, Promise<T.Texture>>();

function loadCachedOutdoorTexture(loader: T.TextureLoader, name: string, low: boolean): Promise<T.Texture> {
  const key = `${name}:${low ? 'low' : 'high'}`;
  const existing = outdoorTextureCache.get(key);
  if (existing) return existing;
  const pending = loader.loadAsync('./assets/maps/outdoor/' + name + '.webp').then((tex) => {
    if (name !== 'clouds') tex.colorSpace = T.SRGBColorSpace;
    tex.wrapS = tex.wrapT = T.RepeatWrapping;
    tex.anisotropy = low ? 2 : 4;
    return tex;
  }).catch((err) => {
    outdoorTextureCache.delete(key);
    throw err;
  });
  outdoorTextureCache.set(key, pending);
  return pending;
}

export async function buildOutdoor(def: MapDefinition, low = false) {
  const root = new T.Group();
  root.name = 'map_env_' + def.id;
  const roof = def.id === 'modern', grass = def.id === 'football';
  const X = def.roomHalfX+.42, Z = def.roomHalfZ+.42;
  let seed = 4207;
  const random = () => (seed = seed*16807 % 2147483647)/2147483647;
  const loader = new T.TextureLoader();
  const textures = new Map<string,T.Texture>();
  const names = ['timber','clouds',...(roof ? ['cement','parapet','facade0','facade1','facade2','facade3'] : grass ? ['meadow','cement'] : ['culm'])];
  await Promise.all(names.map(async name => {
    const tex = await loadCachedOutdoorTexture(loader, name, low);
    textures.set(name,tex);
  }));
  const surface = (name?:string) => new T.MeshStandardMaterial({
    map: name ? textures.get(name)! : null, vertexColors:true, roughness:.94,
    bumpMap: name && name !== 'clouds' ? textures.get(name)! : null,
    bumpScale: name === 'cement' ? .025 : name === 'timber' ? .012 : name === 'meadow' ? .018 : .01
  });
  const wood = surface('timber'), solid = surface(), ground = roof || grass ? surface('cement') : wood;
  const batches = new Map<T.Material,T.BufferGeometry[]>();
  function add(geo:T.BufferGeometry, mat:T.Material, tint:T.ColorRepresentation, x:number,y:number,z:number,
               u=1,v=1,rx=0,ry=0,rz=0) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    const uv = g.getAttribute('uv');
    const colors = new Float32Array(uv.count*3);
    const c = new T.Color(tint);
    const offset = mat instanceof T.MeshBasicMaterial ? 0 : random();
    const row = (mat as T.MeshStandardMaterial).map === textures.get('timber') ? random() : 0;
    for(let i=0;i<uv.count;i++){
      c.toArray(colors,i*3);
      uv.setXY(i,uv.getX(i)*u+offset,uv.getY(i)*v+row);
    }
    g.setAttribute('color',new T.BufferAttribute(colors,3));
    g.rotateX(rx).rotateZ(rz).rotateY(ry).translate(x,y,z);
    if (!batches.has(mat)) batches.set(mat,[]);
    batches.get(mat)!.push(g);
  }
  function box(m:T.Material,c:T.ColorRepresentation,x:number,y:number,z:number,w:number,h:number,d:number,ry=0,rx=0){
    add(new T.BoxGeometry(w,h,d),m,c,x,y,z,Math.max(w,d)/2,Math.max(h,d)/2,rx,ry);
  }
  function pole(m:T.Material,c:T.ColorRepresentation,x:number,y:number,z:number,r:number,h:number,axis:'x'|'y'|'z'='y'){
    const geo = new T.CylinderGeometry(r,r,h,10);
    const uv = geo.getAttribute('uv');
    for(let i=0;i<uv.count;i++) uv.setXY(i,uv.getY(i),uv.getX(i));
    add(geo,m,c,x,y,z,h/2,r*2,axis==='z'?Math.PI/2:0,0,axis==='x'?Math.PI/2:0);
  }
  // A single directional sky, with the cloud bank continuing below the island.
  const sky = new T.ShaderMaterial({
    side:T.BackSide,depthWrite:false,
    uniforms:{cloud:{value:textures.get('clouds')},dusk:{value:roof?1:0}},
    vertexShader:`varying vec3 dir;
      void main(){dir=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`varying vec3 dir;uniform sampler2D cloud;uniform float dusk;
    void main(){
      vec3 d=normalize(dir);
      float h=max(d.y,0.);
      vec3 sun=normalize(vec3(-.52,.35-.23*dusk,-.86));
      float s=max(0.,dot(d,sun));
      vec3 horizon=mix(vec3(.69,.86,.96),vec3(1.,.62,.42),dusk);
      vec3 top=mix(vec3(.038,.25,.59),vec3(.115,.19,.34),dusk);
      vec3 col=mix(horizon,top,smoothstep(0.,.85,pow(h,.67)));
      vec2 uv=d.xz/(abs(d.y)+.13)*.095;
      float n=texture2D(cloud,uv).r*.8+texture2D(cloud,uv*3.).r*.2;
      float a=smoothstep(.43,.76,n)*smoothstep(.002,.14,abs(d.y));
      col=mix(col,mix(vec3(.74,.79,.86),vec3(1.,.87,.77),dusk)*(.69+.5*n),a);
      col+=vec3(1.,.69,.38)*(pow(s,12.)*.29+pow(s,180.)*.65+smoothstep(.99987,.99994,s)*2.);
      gl_FragColor=vec4(col,1.);
      #include <colorspace_fragment>
    }`
  });
  const dome=new T.Mesh(new T.SphereGeometry(145,36,22),sky);
  dome.renderOrder=5;
  root.add(dome);
  const sun = new T.DirectionalLight(roof ? '#ffce9c' : '#fff5dd',roof?1.25:1.6);
  sun.position.set(-5,roof?4:9,-8);
  root.add(sun);

  const z0=def.sofa.z, seat=def.sofa.seatY;
  const dark=0x343634;
  const wash=()=>new T.Color().setScalar(.64+random()*.36);
  const vec=(x:number,y:number,z:number)=>new T.Vector3(x,y,z);
  function bend(m:T.Material,c:number,r:number,points:number[][],segments=16){
    const path=new T.CatmullRomCurve3(points.map(([x,y,z])=>vec(x,y,z)));
    add(new T.TubeGeometry(path,segments,r,8),m,c,0,0,0,2,.28);
  }
  if(roof){
    const metal=0x777f81, rust=0x775340;
    // Bake weathering, occlusion and long sunset shadows into the slab vertices.
    const slab=new T.PlaneGeometry(X*2,Z*2,144,112);
    slab.rotateX(-Math.PI/2);
    const p=slab.getAttribute('position'),colors=[];
    for(let i=0;i<p.count;i++){
      const x=p.getX(i),z=p.getZ(i);
      const dx=x-.54*z;
      const weather=Math.sin(4*x+Math.cos(z*7))+Math.sin(9*z+x)+Math.cos(x+z*2);
      let light=.82+.035*weather+.035*random();
      light*=1-.63*Math.exp(-Math.min(X-Math.abs(x),Z-Math.abs(z))*3.5);
      const stain=Math.max(0,Math.sin(x*1.7+weather*.45)+Math.cos(2.2*z)-1.16);
      light*=1-.22*stain;
      // Soft projections of the water tower, stair head and condensers.
      for(const [cx,cz,w,d] of [[-4.98,-3.88,1.2,1.22],[5.53,-4.23,1.42,1.58],[-5.93,3.54,.86,1.86],[4.72,4.61,1.64,.59],[0,z0,1.18,.42]]){
        const f=Math.max(z-cz,0);
        const e=Math.max(Math.abs(dx-cx+.54*cz)-w,Math.abs(z-cz)-d,0);
      light*=1-.42*Math.exp(-e*4);
      light*=1-.22*Math.exp(-Math.max(Math.abs(dx-cx+.54*cz)-w,0)*6-Math.max(0,f-d*2.3)*3-Math.max(0,cz-z)*5);
      }
      colors.push(light,light*.955,light*.89);
    }
    slab.setAttribute('color',new T.Float32BufferAttribute(colors,3));
    const uv=slab.getAttribute('uv');
    for(let i=0;i<uv.count;i++)uv.setXY(i,uv.getX(i)*4.5,uv.getY(i)*3.5);
    const floor=new T.Mesh(slab,ground);
    floor.receiveShadow=true;
    root.add(floor);
    box(ground,0x928e85,0,-.2,0,X*2,.38,Z*2);
    // Ribbed stainless water tank on a bolted steel frame, intake and overflow.
    const tx=-4.98,tz=-3.88;
    const steel=new T.MeshStandardMaterial({vertexColors:true,metalness:.55,roughness:.43});
    for(const a of [-1,1]){
      for(const b of [-1,1]){
        const x=tx+a*.68,z=tz+b*.68;
        box(ground,0x989089,x,.092,z,.33,.184,.33);
        box(steel,metal,x,.55,z,.078,.87,.078);
        bend(steel,metal,.023,[[x,.21,z],[tx-a*.68,.94,z]],1);
      }
      box(steel,metal,tx,.95,tz+a*.68,1.74,.11,.1);
      box(steel,metal,tx+a*.68,.95,tz,.1,.11,1.74);
    }
    pole(steel,0xbec8c9,tx,1.98,tz,.897,1.94);
    for(let i=0;i<15;i++)pole(steel,i===7?0x35556a:0xa1adae,tx,1.06+i*.13,tz,.921,i===7?.19:.048);
    add(new T.SphereGeometry(.895,32,10).scale(1,.23,1),steel,0xc4c3b8,tx,2.94,tz);
    pole(steel,dark,tx,3.15,tz,.39,.085);
    bend(solid,0x778887,.04,[[tx,3.23,tz],[tx,3.42,tz],[tx+1,3.42,tz],[tx+1.06,3.29,tz],[tx+1.06,.24,tz],[tx+1.04,.12,tz],[tx+.93,.08,tz],[tx+.93,.08,-Z]]);
    // Concrete stairwell, louvred steel door and patched flashing.
    box(ground,0xaaa399,5.56,1.38,-4.23,2.94,2.76,2.78);
    box(ground,0x868278,5.56,2.81,-4.23,3.24,.16,3.04);
    box(solid,0x383e41,5.34,1.13,-2.82,1.23,2.26,.094);
    box(solid,0x58605d,5.34,1.11,-2.76,1.1,2.17,.05);
    for(let i=0;i<9;i++)box(solid,dark,5.34,.22+.046*i,-2.72,.76,.026,.065,0,.45);
    pole(steel,metal,5.73,1.02,-2.685,.045,.11,'z');
    box(steel,dark,5.34,2.45,-2.74,.6,.14,.19);
    box(solid,0xffe4b8,5.34,2.43,-2.63,.51,.064,.042);
    for(let j=0;j<2;j++){
      const x=6.5+j*.14;
      pole(steel,rust,x,1.35,-2.76,.048,2.7);
      for(let k=0;k<3;k++)pole(steel,metal,x,.3+k,-2.76,.062,.05);
    }
    pole(steel,metal,4.6,4.21,-3.9,.029,3.2);
    for(let i=0;i<6;i++)pole(steel,metal,4.6,5.55,-3.45-i*.19,.015,.45+i*.09,'x');
    pole(steel,metal,4.6,5.55,-3.92,.019,1.17,'z');
    bend(solid,dark,.012,[[4.61,5.53,-3.92],[4.67,4.07,-3.87],[4.73,3,-3.82],[5.94,2.92,-3.21]]);
    // HVAC units with recessed fan grilles.
    for(const x of [4.02,5.38]){
      const z=4.65;
      box(ground,0xaba39c,x,.1,z,1.24,.2,.77);
      box(solid,0xb3b3a6,x,.66,z,1.17,.93,.61);
      pole(solid,0x272e32,x+.115,.66,z-.31,.377,.04,'z');
      for(let k=1;k<=8;k++) add(new T.TorusGeometry(.045*k,.006,4,32),steel,metal,x+.115,.66,z-.34);
      for(let k=-1;k<=1;k++)box(steel,metal,x+.115+k*.18,.66,z-.36,.016,.655,.02);
      for(let k=0;k<14;k++)box(solid,dark,x-.4,.37+.04*k,z-.308,.18,.016,.015);
    }
    for(let i=0;i<3;i++){
      const x=-6.24+i*.42;
      pole(steel,metal,x,.49,3.5,.147,.98);
      pole(steel,rust,x,.87,3.5,.166,.064);
      pole(steel,dark,x,1.06,3.5,.07,.17);
      add(new T.CylinderGeometry(.082,.237,.14,16),steel,metal,x,1.19,3.5);
    }
    // Weather-streaked parapet and individual capstones outside the walk bounds.
    const renderWall=surface('parapet');
    for(const side of [-1,1])for(const axis of [0,1]){
      const length=axis?Z:X, yaw=axis?Math.PI/2:0;
      const x=axis?side*(X-.075):0,z=axis?0:side*(Z-.075);
      add(new T.BoxGeometry(length*2,.93,.15),renderWall,0xe0dedb,x,.455,z,length*.48,1,0,yaw);
      box(ground,0x696962,x,.061,z,length*2,.14,.24,yaw);
      const count=Math.ceil(length*1.6);
      for(let i=0;i<count;i++){
        const u=length*((2*i+1)/count-1);
        box(ground,wash(),x+(axis?0:u),.949,z+(axis?u:0),2*length/count-.009,.062,.217,yaw);
      }
    }
    // Isolate layout randomness from the foreground details and seat alignment.
    const seatSeed=seed;
    // Offset rows keep the skyline open toward the setting sun.
    const facades=[0,1,2,3].map(i=>new T.MeshBasicMaterial({map:textures.get('facade'+i),vertexColors:true}));
    const plaster=[0xbbad98,0xc0b2a3,0xb3a899,0xa58d79,0xadaeaa,0x93a0a5];
    for(let i=-7;i<=7;i++)for(let j=-7;j<=7;j++){
      const x=i*12+(random()-.5)*3,z=j*12+(random()-.5)*3,r=Math.hypot(x,z);
      if(r<17||r>90||random()<.14)continue;
      const tower=r>37&&random()<.23, office=tower&&random()<.57;
      const style=office?1:random()<.44?3:0;
      const w=5.6+random()*5,d=6.3+random()*4;
      const corridor=z<0&&Math.abs(x-.6*z)<.35*r;
      const midRise=r<47?Math.min(5,(r-32)*.34):9;
      const top=Math.min((tower?6+random()*17:r<29?-11+random()*9:-9+random()*16),
        corridor?(.052*r-1.4):tower&&r>52?21:midRise);
      const floors=Math.ceil((top+30)/2.98),h=floors*2.98;
      const paint=new T.Color(plaster[Math.floor(random()*6)]);
      const yaw=(Math.abs(j)%3===0?.18:-.09);
      const sides=[facades[2],facades[style]];
      for(let face=0;face<6;face++){
        if(face===2||face===3)continue;
        const wall=new T.PlaneGeometry(face<2?d:w,h);
        const a=[Math.PI/2,-Math.PI/2,0,0,0,Math.PI][face];
        const normal=vec(Math.sin(a),0,Math.cos(a)).applyAxisAngle(vec(0,1,0),yaw);
        const tint=paint.clone().multiplyScalar(.38+.58*Math.max(0,-normal.x*.58-normal.z*.82)+random()*.13);
        add(wall,sides[face<2&&!office?0:1],tint,x+normal.x*(face<2?w:d)/2,top-h/2,z+normal.z*(face<2?w:d)/2,
          Math.max(1,Math.round((face<2?d:w)/(office?4.5:3.35)))/8,floors/12,0,a+yaw);
      }
      box(ground,paint,x,top,z,w+.15,.24,d+.15,yaw);
      if(tower||random()>.46)box(ground,paint,x,top+.68,z,w*.39,1.36,d*.42,yaw);
      if(tower&&random()<.65){
        pole(steel,metal,x,top+3,z,.056,6);
        box(steel,dark,x,top+1.52,z,w*.28,.37,d*.28,yaw);
      } else if(r<45){
        pole(steel,0x9ca6a3,x+w*.33,top+.81,z,.57,1.48);
        for(const y of [.21,.86,1.43])pole(steel,metal,x+w*.33,top+y,z,.59,.06);
      }
      if(!office&&r<46){
        for(let k=1;k<=Math.min(7,floors);k++){
          const dir=z<0?1:-1;
          box(ground,paint,x+Math.sin(yaw)*dir*d*.5,top-k*2.98,z+Math.cos(yaw)*dir*d*.5,w+.11,.125,.74,yaw);
        }
      }
    }
    // Distant silhouettes fill gaps between nearer apartment roofs.
    for(let i=0;i<112;i++){
      const a=i*tau/112,r=77+random()*9;
      const view=Math.abs(Math.cos(a)-.6*Math.sin(a));
      const h=25+random()*6+(view>.26&&random()<.11?4:0);
      const x=r*Math.cos(a),z=r*Math.sin(a),w=4+random()*5;
      add(new T.BoxGeometry(w,h,5),facades[i%3],0xbeb6b0,x,h*.5-24,z,.5,1,0,-a);
      box(ground,0x948b85,x,h-23.4,z,w*.6,1.2,3,-a);
    }
    // Drain grates, cable conduit and rain stains at the wall junction.
    for(const side of [-1,1]){
      for(const x of [-2.62,2.64]){
        box(solid,0x3a3834,x,.005,side*(Z-.42),.3,.01,.24);
        for(let i=-4;i<=4;i++)box(steel,metal,x+i*.032,.013,side*(Z-.42),.014,.013,.227);
      }
      for(let i=-2;i<=2;i++){
        const x=i*2.64;
        box(ground,0xb6aea4,x,.47,side*(Z-.165),.19,.94,.1);
      }
    }
    for(let i=0;i<2;i++){
      const y=.26+i*.078;
      bend(steel,i?metal:rust,.022,[[-3.9,y,-Z+.26],[1.58,y,-Z+.26],[2.5,y,-Z+.26],[3.05,y,-Z+.26],[4.1,y,-Z+.26]]);
      for(let j=0;j<11;j++)pole(steel,dark,-3.81+j*.765,y,-Z+.26,.034,.036,'x');
    }
    seed=seatSeed;
    // Two independently skewed stacks. Upper planks stay at the rig's seat height.
    for(const side of [-1,1]) for(let i=0;i<3;i++){
      const angle=(random()-.5)*(i===2?.085:.27);
      const x=side*(.575+(i===2?0:random()*.09)),z=z0+(random()-.5)*.138;
      const board=(u:number,v:number,w:number,h:number,d:number,y:number)=>{
        const color=new T.Color(0xdac7a4).multiplyScalar(.49+random()*.68);
        box(wood,color,x+Math.cos(angle)*u+Math.sin(angle)*v,y+i*seat/3,
          z+Math.cos(angle)*v-Math.sin(angle)*u,w,h,d,angle);
      };
      for(const u of [-.467,0,.467]){
        board(u,0,.123,.022,.775,.011);
        for(const v of [-.311,0,.311])board(u,v,.125,.083,.119,.063);
        board(u,0,.135,.018,.764,.113);
      }
      for(let j=-3;j<=3;j++){
        board((random()-.5)*.028,j*.11,1.103,.025,.094+random()*.01,seat/3-.0125);
        if(i===2) for(const u of [-.47,.47])pole(solid,dark,x+u+angle*j*.11,seat,z+j*.11-angle*u,.007,.007);
      }
    }
  } else if(grass){
    const turf=surface('meadow');
    // Keep the playable rectangle level. Roll the outer turf down into a broken cliff.
    const hills=[[-4.93,-3.86,1.04,1.38],[4.96,-3.95,.76,1.27],[5.36,3.9,.94,1.17],[-5.3,3.9,.63,1.14]];
    function height(x:number,z:number){
      const edge=Math.max(Math.abs(x)-X,Math.abs(z)-Z);
      let h=0;
      for(const [u,v,a,r] of hills){
        const s=Math.hypot(x-u,z-v)/(r*1.7);
        h+=a*Math.max(0,1-s*s)**2;
      }
      const rim=Math.min(1,Math.max(0,edge+.46));
      return h*(.91+.068*Math.sin(x*4+z)+.076*Math.cos(z*3.6-x))+
        rim*(.17+.12*Math.cos(2.4*x+z)+.11*Math.sin(z*3-x))-
        Math.max(0,edge-.58)**2*1.66;
    }
    const surfaceMesh=new T.PlaneGeometry((X+1.65)*2,(Z+1.65)*2,low?74:132,low?62:108);
    surfaceMesh.rotateX(-Math.PI/2);
    const p=surfaceMesh.getAttribute('position'), uv=surfaceMesh.getAttribute('uv'), colors=[];
    const shadeAt=(x:number,z:number)=>{
      let shade=.91+.055*Math.cos(1.6*x+Math.sin(2*z))+.035*Math.sin(3*z-x);
      for(const [u,v] of hills){
        const dist=(x-u-.86)**2+(z-v-1.2)**2;
        shade*=1-.38*Math.exp(-dist*.58);
      }
      return shade;
    };
    for(let i=0;i<p.count;i++){
      const x=p.getX(i),z=p.getZ(i),h=height(x,z),b=shadeAt(x,z);
      p.setY(i,h);
      colors.push(b*(1+.12*Math.sin(x+z)),b,b*.88);
      uv.setXY(i,x*.36,z*.36);
    }
    surfaceMesh.setAttribute('color',new T.Float32BufferAttribute(colors,3));
    surfaceMesh.computeVertexNormals();
    const field=new T.Mesh(surfaceMesh,turf);
    field.receiveShadow=true;
    root.add(field);
    add(new T.ConeGeometry(7.82,9,19).scale(1,1,.88),ground,0x787976,0,-4.88,0,7,7,Math.PI);
    for(let i=0;i<44;i++){
      const a=tau*i/44,dx=Math.sin(a),dz=Math.cos(a),r=Math.min(X/Math.abs(dx),Z/Math.abs(dz));
      add(new T.DodecahedronGeometry(1.15).scale(1,1+random()*1.9,1),ground,0x757b6c,dx*r,-3.1,dz*r,1,2,0,a);
    }
    const pos:number[]=[], rgb:number[]=[];
    for(let i=0;i<(low?7200:21600);i++){
      const x=(random()*2-1)*(X+1),z=(random()*2-1)*(Z+1),y=height(x,z);
      const tall=y>.04||Math.abs(x)>X-.37||Math.abs(z)>Z-.37;
      const h=(.53+random()*.73)*(tall?.18:.038);
      const b=shadeAt(x,z)*(.62+random()*.42);
      for(let j=0;j<4;j++){
        const a=random()*tau,dx=Math.sin(a)*.012,dz=Math.cos(a)*.012;
        const u=x+random()*.053,v=z+random()*.053;
        pos.push(u-dx,y-.014,v-dz,u+dx,y-.014,v+dz,u+h*(.06+random()*.49),y+h*(.43+random()*.57),v+h*.24);
        rgb.push(.055*b,.095*b,.022*b,.075*b,.13*b,.03*b,.27*b,.39*b,.09*b);
      }
    }
    const g=new T.BufferGeometry();
    g.setAttribute('position',new T.Float32BufferAttribute(pos,3));
    g.setAttribute('color',new T.Float32BufferAttribute(rgb,3));
    root.add(new T.Mesh(g,new T.MeshBasicMaterial({side:T.DoubleSide,vertexColors:true})));
    // Bent trunks and forked limbs carry clusters of individual leaf sprays.
    const foliage:number[]=[], leafColor:number[]=[];
    function crown(x:number,y:number,z:number,r:number){
      const n=low?160:360;
      for(let k=0;k<n;k++){
        const a=random()*tau,dist=Math.sqrt(random()),u=Math.cos(a)*dist,v=Math.sin(a)*dist;
        const dy=(random()*2-1)*Math.sqrt(1-dist*dist);
        const l=(low?.40:.27)*r*(.58+random()*.75);
        const cx=x+u*r,cy=y+dy*r*.68,cz=z+v*r;
        const light=(.21+random()*.57)*(.82+dy*.55-u*.13-v*.25);
        const angle=random()*tau,s=Math.sin(angle)*l,c=Math.cos(angle)*l;
        foliage.push(cx-s,cy,cz-c,cx+s,cy+l*.28,cz+c,cx+c,cy+l,cz-s);
        for(const k of [.62,.78,1.12])leafColor.push(light*k*.24,light*k*.38,light*k*.10);
      }
    }
    for(const [x,z,h] of hills){
      const y=height(x,z)-.12,scale=h+.28;
      const bark=0x715344;
      bend(wood,bark,.166*scale,[[x,y,z],[x-.14,y+.85*scale,z],[x+.14,y+1.64*scale,z-.05],[x+.04,y+2.17*scale,z+.08]]);
      for(let i=0;i<11;i++){
        const a=i*2.4,dist=(1.29-i*.08)*scale;
        const u=x+Math.sin(a)*dist,v=z+Math.cos(a)*dist,w=y+scale*(1.8+.147*i+random()*.37);
        bend(wood,bark,.065*scale,[[x,y+(1.1+.09*i)*scale,z],[(x+u)*.5,w-.65,v*.5+z*.5],[u,w,v]],5);
        crown(u,w,v,scale*(.72+random()*.43));
      }
      for(let i=0;i<15;i++){
        const a=i*2.4,u=x+Math.sin(a)*1.16,v=z+Math.cos(a)*1.16;
        const r=.12+random()*.29;
        add(new T.DodecahedronGeometry(r).scale(1.2,.86,1),ground,0x909386,u,height(u,v)-r*.28,v,.33,.36,0,a);
        if(i%3===0)crown(u,height(u,v)+r,v,r*1.35);
      }
    }
    const leaves=new T.BufferGeometry();
    leaves.setAttribute('position',new T.Float32BufferAttribute(foliage,3));
    leaves.setAttribute('color',new T.Float32BufferAttribute(leafColor,3));
    const spray=document.createElement('canvas');
    spray.width=spray.height=128;
    const brush=spray.getContext('2d')!;
    for(let i=0;i<52;i++){
      const a=random()*tau,dist=Math.sqrt(random());
      const u=64+Math.cos(a)*dist*40,v=68+Math.sin(a)*dist*45;
      const b=.7+random()*.3;
      brush.fillStyle='rgb('+[255*b,255*b,208*b].join(',')+')';
      brush.beginPath();
      brush.ellipse(u,v,5+random()*4,10+random()*7,a+.65,0,tau);
      brush.fill();
    }
    const leafMap=new T.CanvasTexture(spray);
    leafMap.colorSpace=T.SRGBColorSpace;
    const leafUV=new Float32Array(foliage.length/3*2);
    for(let i=0;i<leafUV.length;i+=6)leafUV.set([-.55,-.16,1.55,-.16,.5,1.83],i);
    leaves.setAttribute('uv',new T.BufferAttribute(leafUV,2));
    root.add(new T.Mesh(leaves,new T.MeshBasicMaterial({map:leafMap,alphaTest:.37,side:T.DoubleSide,vertexColors:true})));
    // Curved cast-iron arms return into the seat supports, with broad timber hand rests.
    for(const x of [-.935,.935]){
      for(const s of [-1,1]){
        bend(solid,dark,.039,[[x,.03,z0+s*.31],[x,.24,z0+s*.22],[x,.38,z0+s*.24]]);
        box(solid,dark,x,.023,z0+s*.31,.124,.046,.19);
      }
      bend(solid,dark,.043,[[x,.38,z0+.31],[x,.38,z0-.2],[x,.44,z0-.31],[x,1.01,z0-.43]]);
      bend(solid,dark,.032,[[x,.375,z0+.24],[x,.62,z0+.29],[x,.685,z0+.21],[x,.69,z0-.26],[x,.74,z0-.37]]);
      box(wood,0xcbb79d,x,.728,z0-.016,.117,.043,.496);
      for(const dz of [-.264,.232])pole(wood,0xcbb79d,x,.728,z0+dz,.058,.043);
    }
    for(let i=-2;i<=2;i++) box(wood,wash(),0,seat-.026,z0+i*.123,2.15,.052,.113);
    for(let i=0;i<4;i++){
      box(wood,wash(),0,.534+i*.136,z0-.284-i*.029,2.15,.12,.057,0,-.21);
      for(const x of [-.935,.935])pole(solid,dark,x,.534+i*.136,z0-.255-i*.029,.013,.013,'z');
    }
  } else {
    root.add(ocean(X,Z,low,root));
    // Vary both diameters and spacing. Normalize the bundle so the last cane
    // always finishes at the same physical edge as the collision bounds.
    const cane=surface('culm');
    cane.roughness=.67;
    const tie=0x554031;
    const sizes=Array.from({length:53},()=>({width:.118+random()*.073,gap:.018+random()**2*.051}));
    const scale=2*Z/sizes.reduce((s,b)=>s+b.width+b.gap,0);
    let start=-Z;
    const colors=[0xc0bca0,0xb4b283,0x9f915f,0xaca487,0xe0c39f,0x82745c,0xded4b9,0x847f56];
    for(const [i,{width,gap}] of sizes.entries()){
      const r=width*scale*.5,z=start+r+gap*scale*.5;
      start+=(width+gap)*scale;
      const left=-X-random()*.26,right=X+random()*.28;
      const phase=random()*tau;
      const tilt=(random()-.5)*.014;
      const top=(random()-.5)*.018;
      const taper=(random()-.5)*.15;
      const tint=new T.Color(colors[Math.floor(random()*colors.length)]);
      const sides=low?8:12;
      const rings:number[][]=[[left,.96],[left+.022,1]];
      for(let u=left+.34+random()*.39;u<right-.14;u+=.56+random()*.51){
        rings.push([u-.043,1],[u-.012,1.057],[u+.009,1.06],[u+.029,1]);
      }
      rings.push([right-.015,1],[right,.94]);
      const p:number[]=[],uv:number[]=[],indices:number[]=[],rgb:number[]=[];
      const row=random()*.75;
      for(const [k,[x,bulge]] of rings.entries()){
        const rad=r*(1+taper*x/X)*bulge;
        const y=top-r+tilt*x/X+.009*Math.sin(.97*x+phase);
        const v=z+.008*Math.sin(x*.77+phase);
        const joint=bulge>1?(k%4===3?.53:.86):1;
        for(let j=0;j<=sides;j++){
          const a=tau*j/sides;
          p.push(x,y+Math.cos(a)*rad,v+Math.sin(a)*rad);
          uv.push(x*.278+phase,row+j/sides*.25);
          const b=joint*(.72+.28*Math.cos(a))*(1-.26*(Math.abs(x)/X)**6);
          rgb.push(tint.r*b,tint.g*b,tint.b*b);
          if(j<sides&&k>0){
            const n=k*(sides+1)+j,m=n-sides-1;
            indices.push(m,m+1,n,n,m+1,n+1);
          }
        }
        if(k===0||k===rings.length-1){
          pole(solid,0x584329,x,y,v,rad*.86,.004,'x');
          pole(solid,0x261f19,x+Math.sign(x)*.003,y,v,rad*.69,.003,'x');
        }
      }
      const tube=new T.BufferGeometry();
      tube.setIndex(indices);
      tube.setAttribute('position',new T.Float32BufferAttribute(p,3));
      tube.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
      tube.setAttribute('color',new T.Float32BufferAttribute(rgb,3));
      tube.computeVertexNormals();
      if(!batches.has(cane))batches.set(cane,[]);
      batches.get(cane)!.push(tube.toNonIndexed());
      for(const side of [-1,1]){
        const x=side*(X-.125);
        if(i%2===0)for(const offset of [-.021,.021]){
          bend(wood,tie,.013,[[x-.13,-.12,z+offset],[x-.092,.024,z+offset],[x,.067,z+offset],[x+.092,.024,z+offset],[x+.12,-.18,z+offset]],8);
        }
      }
    }
    for(const side of [-1,1]){
      pole(cane,0x93714e,side*(X-.125),-.036,0,.092,2*Z+.24,'z');
      pole(cane,0xb79863,0,-.026,side*(Z-.08),.089,2*X+.13,'x');
    }
    for(let i=-5;i<=5;i++){
      const x=i*(X-.135)/5;
      pole(cane,0x907852,x,-.269,0,.122,2*Z+.19,'z');
      for(const side of [-1,1]){
        pole(solid,0x4c3724,x,-.269,side*(Z+.096),.097,.005,'z');
        for(let j=-2;j<=2;j++){
          const u=x+j*.031;
          bend(wood,tie,.015,[[u,-.236,side*(Z-.21)],[u,.043,side*(Z-.16)],[u,.081,side*(Z-.08)],[u,.048,side*Z],[u,-.37,side*(Z+.04)]],9);
        }
      }
    }
    for(const x of [-.96,0,.96]){
      for(const dz of [-.245,.245]) pole(wood,0xffed99,x,.2,z0+dz,.047,.4);
      pole(wood,0xffe599,x,.34,z0,.049,.72,'z');
      pole(wood,0xffdc84,x,.64,z0-.31,.043,.73);
      for(const dz of [-.245,.245])pole(solid,0x61472e,x,.32,z0+dz,.051,.08);
    }
    for(let i=0;i<14;i++){
      const y=i<9?seat-.035:.54+(i-9)*.093,z=i<9?z0+(i-4)*.073:z0-.255;
      pole(wood,0xffef9f,0,y,z,.035,2.24,'x');
      for(let k=-2;k<=2;k++) pole(wood,0xc6be75,k*.44+(i%3)*.052,y,z,.038,.019,'x');
    }
  }

  const shade = new T.Mesh(new T.PlaneGeometry(3.1,1.52),new T.ShaderMaterial({
    transparent:true,depthWrite:false,
    vertexShader:`varying vec2 p;void main(){p=uv*2.-1.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`varying vec2 p;void main(){vec2 d=max(abs(p)-vec2(.62,.27),0.);gl_FragColor=vec4(.04,.025,.02,.65*exp(-dot(d,d)*17.));}`
  }));
  shade.rotation.x=-Math.PI/2;
  shade.position.set(0,.006,z0+.06);
  root.add(shade);
  for(const [mat,geos] of batches){
    const mesh=new T.Mesh(mergeGeometries(geos),mat);
    mesh.receiveShadow=mat instanceof T.MeshStandardMaterial;
    root.add(mesh);
  }
  return root;
}

// Keep physics and aiming in the deck frame. Ocean, coastline and sky move
// together in the opposite frame, with the wake anchored to the bamboo.
function ocean(x:number,z:number,low:boolean,root:T.Group) {
  const clock={value:0};
  const n=low?84:158;
  const geo=new T.PlaneGeometry(2,2,n,n);
  geo.rotateX(-Math.PI/2);
  const pos=geo.getAttribute('position');
  const spread=(u:number)=>u*(12+96*u**6);
  for(let i=0;i<pos.count;i++)pos.setXYZ(i,spread(pos.getX(i)),0,spread(pos.getZ(i)));
  const mat=new T.ShaderMaterial({
    transparent:true,
    uniforms:{t:clock,edge:{value:new T.Vector2(x,z)}},
    vertexShader:`
      varying vec3 wp; uniform float t; uniform vec2 edge;
      void main(){
        wp=position;
        vec2 p=wp.xz+vec2(.42,-.24)*t;
        vec2 q=abs(wp.xz)-edge;
        float d=length(max(q,0.));
        float crest=sin(dot(p,vec2(1.19,.72))+t*1.48+.46*sin(p.y*1.47));
        float roll=.105*crest+.064*sin(p.y*1.72-p.x*.72-t*1.93)+.025*sin(dot(p,vec2(3.87,-2.7))+t*2.7);
        float crash=exp(-d*2.4)*pow(max(0.,crest),3.);
        wp.y=-.227+roll+.185*crash;
        // A travelling crest overtops the windward side every few swells.
        // Below the deck, small ripples remain visible through the gaps.
        float inset=max(0.,-q.x);
        float along=.19*wp.z+.084*wp.x;
        float incoming=smoothstep(.0,.9,wp.x/edge.x);
        float surge=pow(max(0.,cos(.63*t-3.42+.39*sin(t*.24)-along)),4.);
        surge*=incoming;
        float pulse=sin(2.24*t-1.9*inset+.59*wp.z+.33*wp.x);
        float runup=surge*(.345+.094*pulse+.045*crest)*exp(-.49*inset);
        float under=-.181+.33*roll+.036*sin(1.7*t+wp.z);
        wp.y=mix(under,wp.y,smoothstep(-.08,.3,max(q.x,q.y)))+runup*exp(-d*2.1);
        wp.y+=smoothstep(1.,15.,d)*(.038*sin(.85*t)*wp.x+.022*cos(.61*t)*wp.z)*.19;
        gl_Position=projectionMatrix*viewMatrix*vec4(wp,1.);
      }`,
    fragmentShader:`
      varying vec3 wp;uniform float t;uniform vec2 edge;
      float hash(vec2 p){
        vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));
        q+=dot(q,q.yzx+33.33);
        return fract((q.x+q.y)*q.z);
      }
      float noise(vec2 p){
        vec2 i=floor(p),u=fract(p);u=u*u*(3.-2.*u);
        return mix(mix(hash(i),hash(i+vec2(1,0)),u.x),mix(hash(i+vec2(0,1)),hash(i+1.),u.x),u.y);
      }
      void main(){
        vec2 p=wp.xz+vec2(.42,-.24)*t;
        float dist=length(cameraPosition-wp);
        vec3 v=normalize(cameraPosition-wp);
        vec2 q=p*vec2(3.,6.)+vec2(t*.42,t*.78);
        float swell=noise(p*.54+t*.14);
        float a=noise(q+swell*3.),b=noise(q*2.38-t*.76+a);
        float fine=noise(q*5.5+b);
        float fade=1.-smoothstep(7.,45.,dist);
        vec2 slope=vec2(-.13*cos(dot(p,vec2(1.19,.72))+t*1.48+.46*sin(p.y*1.47)),
                         -.13*cos(p.y*1.72-p.x*.72-t*1.93));
        slope+=(vec2(a,b)-.5)*.47+(fine-.5)*.14;
        slope*=.28+.72*fade;
        vec3 normal=normalize(vec3(slope.x,1.,slope.y));
        float f=pow(1.-max(dot(v,normal),0.),3.);
        vec3 c=mix(vec3(.009,.085,.124),vec3(.046,.325,.311),clamp(.37+swell*.51+wp.y*.8,0.,1.));
        c=mix(c,vec3(.49,.68,.79),f*.88);
        c+=vec3(1.,.95,.77)*pow(max(dot(reflect(-v,normal),normalize(vec3(-.55,.38,-.86))),0.),190.)*1.6;
        vec2 border=abs(wp.xz)-edge;
        float d=length(max(border,0.));
        float inside=max(0.,-max(border.x,border.y));
        float wave=clamp(.76+wp.y*2.4,0.,1.);
        float lace=.49*b+.31*fine+.2*a;
        float wake=1.-smoothstep(.0,.35+wave*.96,d+.12-.34*swell);
        float foam=smoothstep(.69,.88,lace+.20*wake+.15*wave)*wake;
        foam+=.35*smoothstep(.55,.79,lace)*exp(-7.*d);
        foam*=exp(-inside*2.6);
        foam+=smoothstep(-.025,.08,wp.y)*smoothstep(.57,.85,lace)*.38;
        c*=.74+.26*smoothstep(0.,.47,d);
        c=mix(c,vec3(.86,.95,.97),clamp(foam,0.,1.));
        c=mix(c,vec3(.59,.76,.84),smoothstep(24.,110.,dist));
        float sheet=smoothstep(.0,.22,inside)*smoothstep(-.13,.0,wp.y);
        gl_FragColor=vec4(c,1.-sheet*(.56-.43*foam));
        #include <colorspace_fragment>
      }`
  });
  const water=new T.Mesh(geo,mat);
  water.renderOrder=-2;
  // Spray forms only as a crest hits a beam. Expand droplets on the GPU.
  const sprays=new T.BufferGeometry();
  const vertices:number[]=[],coords:number[]=[];
  const count=low?180:560;
  for(let i=0;i<count;i++){
    const side=i%4,along=((i*.618034)%1)*2-1;
    const u=side<2?(side===0?x:-x):along*x;
    const v=side<2?along*z:(side===2?z:-z);
    for(const [a,b] of [[-1,-1],[1,-1],[0,1]]){
      vertices.push(u,i*.1734,v);
      coords.push(a,b);
    }
  }
  sprays.setAttribute('position',new T.Float32BufferAttribute(vertices,3));
  sprays.setAttribute('uv',new T.Float32BufferAttribute(coords,2));
  const spray=new T.Mesh(sprays,new T.ShaderMaterial({
    uniforms:mat.uniforms,transparent:true,depthWrite:false,side:T.DoubleSide,
    vertexShader:`
      uniform float t;uniform vec2 edge;varying float opacity;
      void main(){
        float phase=fract(position.y+t*1.78);
        vec2 p=position.xz+vec2(.42,-.24)*t;
        float crest=max(0.,sin(dot(p,vec2(1.19,.72))+t*1.48+.46*sin(p.y*1.47)));
        float strength=pow(crest,4.);
        vec2 dir=sign(position.xz)*step(edge-.001,abs(position.xz));
        vec2 offset=dir*(.12+phase*.26);
        float h=-.115+strength*(.21+.29*fract(position.y*53.))*4.*phase*(1.-phase);
        vec4 eye=modelViewMatrix*vec4(position.x+offset.x,h,position.z+offset.y,1.);
        eye.xy+=uv*vec2(.011,.023)*strength;
        opacity=strength*(1.-phase);
        gl_Position=projectionMatrix*eye;
      }`,
    fragmentShader:`varying float opacity;void main(){gl_FragColor=vec4(.91,.98,1.,opacity);}`
  }));
  spray.frustumCulled=false;
  root.add(spray);
  // Low coastal relief in two depth bands. Irregular ridges are shaded by slope.
  const coast=new T.Group();
  root.add(coast);
  for(const [angle,radius,width,h] of [[-2.17,52,1.34,6.5],[-1.62,73,2.13,5.6],[.84,58,1.74,4.8],[2.81,66,.91,3.8]]){
    const land=new T.PlaneGeometry(1,1,196,14);
    const p=land.getAttribute('position'),cols=[];
    for(let i=0;i<p.count;i++){
      const u=p.getX(i)+.5,w=p.getY(i)+.5,a=angle+width*(u-.5);
      const ridge=Math.max(0,Math.sin(Math.PI*u))**.68;
      const bumps=.75+.19*Math.sin(23*u+angle)+.071*Math.cos(45*u)+.028*Math.sin(123*u)+.019*Math.sin(284*u);
      const depth=radius+w*6+Math.cos(u*22)*1.7;
      p.setXYZ(i,Math.cos(a)*depth,-1.1+w*(1.1+h*ridge*bumps),Math.sin(a)*depth);
      const light=.66+.24*Math.cos(23*u)+.16*Math.sin(44*u+3*w)+.08*Math.sin(120*u+w*6)+.04*Math.sin(721*u+72*w);
      const haze=radius>60?.49:.13;
      cols.push(.063*light+.47*haze,.153*light+.63*haze,.146*light+.75*haze);
    }
    land.setAttribute('color',new T.Float32BufferAttribute(cols,3));
    coast.add(new T.Mesh(land,new T.MeshBasicMaterial({side:T.DoubleSide,vertexColors:true,fog:false,toneMapped:false})));
  }
  root.userData.animate=(seconds:number)=>{
    clock.value=seconds;
    coast.rotation.y=.18*Math.sin(seconds*.034);
    coast.position.x=-2.25*Math.sin(seconds*.081);
    coast.rotation.z=.0072*Math.sin(.85*seconds);
    coast.rotation.x=-.0042*Math.cos(.61*seconds);
    coast.position.y=.074*Math.sin(1.32*seconds);
  };
  return water;
}
