import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const pi=Math.PI;
const V=(x:number,y:number,z:number)=>new T.Vector3(x,y,z);

// A block is modelled in the +X/-Z quadrant. Its two shop rows share a corner lot.
export async function buildIntersection(low=false, shadowSize=1024):Promise<T.Group>{
  const root=new T.Group();
  root.name='map_env_intersection';
  let seed=8467;
  const rand=()=> (seed=seed*16807%2147483647)/2147483647;
  const loader=new T.TextureLoader();
  const [road,bays,cement,plaster,cloud,extension]=await Promise.all(
    ['street/road','street/bays','outdoor/cement','outdoor/parapet','outdoor/clouds','street/asphalt'].map(async name=>{
      const t=await loader.loadAsync('./assets/maps/'+name+'.webp');
      t.colorSpace=T.SRGBColorSpace;
      t.anisotropy=low?2:4;
      t.wrapS=t.wrapT=T.RepeatWrapping;
      return t;
    })
  );
  const matte=(map:T.Texture|null=null)=>new T.MeshStandardMaterial({map,roughness:.96,vertexColors:true});
  const stone=matte(cement), render=matte(plaster), solid=matte(), front=matte(bays);
  const glow=new T.MeshBasicMaterial({vertexColors:true,toneMapped:false});
  const sky=new T.Mesh(new T.SphereGeometry(149,32,16),new T.ShaderMaterial({
    side:T.BackSide,depthWrite:false,uniforms:{cloud:{value:cloud}},
    vertexShader:`varying vec3 v; void main(){v=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`varying vec3 v;uniform sampler2D cloud;
      void main(){vec3 d=normalize(v);float h=max(0.,d.y);
      vec3 c=mix(vec3(.78,.83,.83),vec3(.19,.43,.71),pow(h,.56));
      float a=texture2D(cloud,d.xz*.115/(h+.16)).r;
      gl_FragColor=vec4(mix(c,vec3(.91,.9,.86),smoothstep(.17,.8,a)*.75),1.);
      #include <colorspace_fragment>
      }`
  }));
  sky.material.addEventListener('dispose',()=>cloud.dispose());
  sky.renderOrder=3;
  root.add(sky);
  const sun=new T.DirectionalLight(0xffedcc,2.35);
  sun.position.set(12,17,-7);
  sun.castShadow=!low;
  Object.assign(sun.shadow.camera,{left:-21,right:21,top:21,bottom:-21,near:.2,far:54});
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.mapSize.set(shadowSize,shadowSize);
  sun.shadow.normalBias=.022;
  sun.shadow.bias=-.00016;
  sun.shadow.radius=2;
  sun.shadow.needsUpdate=true;
  root.userData.sunLight=sun;
  sky.material.addEventListener('dispose',()=>sun.shadow.dispose());
  root.add(sun);
  const batches=new Map<T.Material,T.BufferGeometry[]>();
  let turn=0;
  function add(geo:T.BufferGeometry,m:T.Material,tint:T.ColorRepresentation,x:number,y:number,z:number,
    yaw=0,pitch=0,u=1,v=1,du=0,dv=0){
    const g=geo.index?geo.toNonIndexed():geo;
    const uv=g.getAttribute('uv'),colors=new Float32Array(uv.count*3),c=new T.Color(tint);
    for(let i=0;i<uv.count;i++){
      c.toArray(colors,i*3);
      uv.setXY(i,du+uv.getX(i)*u,dv+uv.getY(i)*v);
    }
    g.setAttribute('color',new T.BufferAttribute(colors,3));
    g.rotateX(pitch).rotateY(yaw).translate(x,y,z).rotateY(turn);
    if(!batches.has(m))batches.set(m,[]);
    batches.get(m)!.push(g);
  }
  function box(m:T.Material,c:number,x:number,y:number,z:number,w:number,h:number,d:number,yaw=0,pitch=0){
    add(new T.BoxGeometry(w,h,d),m,c,x,y,z,yaw,pitch,m===stone?Math.max(w,d)*.58:1,m===stone?Math.max(d,h)*.54:1);
  }
  function cylinder(c:number,x:number,y:number,z:number,r:number,h:number,top=r){
    add(new T.CylinderGeometry(top,r,h,10),solid,c,x,y,z);
  }
  const line=(col:number,r:number,p:T.Vector3[],steps=6)=>
    add(new T.TubeGeometry(new T.CatmullRomCurve3(p),steps,r,low?4:6),solid,col,0,0,0);
  const iron=0x383932;
  const asphalt=matte(extension);
  const asphaltCenter=matte(road);
  // Bake curb grime and the table's projected sunlight into a single opaque surface.
  const segments=low?36:48;
  const roadGeo=new T.PlaneGeometry(24,24,segments,segments);
  // Concentrate vertices around the table, retaining uniform texture density.
  const axis=(d:number)=>4*d+8*d**3;
  const pos=roadGeo.getAttribute('position'),rgb=[];
  for(let i=0;i<pos.count;i++){
    const x=axis(pos.getX(i)/12),z=-axis(pos.getY(i)/12);
    pos.setXY(i,x,-z);
    roadGeo.getAttribute('uv').setXY(i,.5+x/24,.5-z/24);
    const edge=Math.min(Math.abs(x),Math.abs(z));
    const t=Math.min(.87,Math.max(.58,.7+x*.09));
    const dx=Math.max(0,Math.abs(x+t*.71)-1.42),dz=Math.max(0,Math.abs(z-t*.41)-.8);
    const shade=1-.63*Math.exp(-160*(dx*dx+dz*dz));
    const light=shade*(1-.44*Math.exp(-Math.abs(edge-7.2)*3))*
      (1-.26*Math.min(1,Math.max(0,(edge-4.5)/2.65)));
    rgb.push(light,light,light);
  }
  roadGeo.setAttribute('color',new T.Float32BufferAttribute(rgb,3));
  const floor=new T.Mesh(roadGeo,asphaltCenter);
  floor.rotation.x=-pi/2;
  floor.receiveShadow=true;
  root.add(floor);
  const awnings=[0x58777a,0xa89059,0x566458,0x7f5342,0x384e56,0xa57849];
  // One reusable striped canvas material, applied only to the eaves.
  const cloth=document.createElement('canvas');
  cloth.width=128;cloth.height=128;
  const ctx=cloth.getContext('2d')!;
  ctx.fillStyle='#fff';ctx.fillRect(0,0,128,128);
  ctx.fillStyle='#929088';ctx.fillRect(0,0,64,128);
  for(let i=0;i<128;i++){
    ctx.fillStyle='rgba(35,26,18,'+(.06+.08*Math.cos(i*.2))+')';
    ctx.fillRect(i,0,1,128);
  }
  const stripes=new T.CanvasTexture(cloth);
  stripes.wrapS=T.RepeatWrapping;stripes.colorSpace=T.SRGBColorSpace;
  const canvas=matte(stripes);
  // Leaf clusters use alpha cutouts, opaque depth tests and a shared atlas.
  const brush=document.createElement('canvas');
  brush.width=brush.height=192;
  const pen=brush.getContext('2d')!;
  for(let i=0;i<320;i++){
    const a=rand()*pi*2,r=Math.sqrt(rand())*82;
    const b=Math.round(124+rand()*131);
    pen.fillStyle='rgb('+b+','+b+','+(b*.84)+')';
    pen.beginPath();pen.ellipse(96+Math.cos(a)*r,96+Math.sin(a)*r,3+rand()*4,6+rand()*7,a+.5,0,pi*2);pen.fill();
  }
  const leafTex=new T.CanvasTexture(brush);
  leafTex.colorSpace=T.SRGBColorSpace;
  const leaf=new T.MeshBasicMaterial({map:leafTex,side:T.DoubleSide,alphaTest:.4,vertexColors:true});
  function leaves(x:number,y:number,z:number,w:number,h:number,shade:number,angle:number){
    const c=new T.Color(.143,.247,.067).multiplyScalar(shade);
    add(new T.PlaneGeometry(w,h),leaf,c,x,y,z,angle,rand()*1.6-.8);
  }
  function tree(x:number,z:number,size:number){
    const bark=0x564333;
    const far=Math.max(Math.abs(x),Math.abs(z))>21;
    const layoutSeed=seed;
    box(stone,0x858174,x,.156,z,1.04,.09,1.04);
    box(solid,0x43382a,x,.208,z,.92,.024,.92);
    cylinder(bark,x,1.32,z,.177,2.43,.112);
    cylinder(0xb5aa95,x,.51,z,.18,.62,.168);
    for(let i=0;i<(far?4:7);i++){
      const a=i*2.4+rand()*.59,dx=Math.sin(a),dz=Math.cos(a),r=size*(.7+rand()*.95);
      const h=(3.45+rand()*1.86)*size;
      const u=x+dx*r,v=z+dz*r;
      line(bark,.062,[V(x,1.82+i*.091,z),V(x+dx*.47,2.78,z+dz*.47),V(u,h,v)],far?2:5);
      for(let j=0;j<(far?(low?4:9):low?12:27);j++){
        const b=rand()*pi*2,t=rand()*1.48;
        const l=(.58+rand()*.84)*(low?1.36:1)*(far?1.67:1);
        leaves(u+Math.sin(b)*t,h+rand()*1.93-.92,v+Math.cos(b)*t,l,l*.85,.33+rand()*.66,b);
      }
    }
    seed=layoutSeed;
    rand();
  }
  const palette=[0xeee1cc,0xe6d8b7,0xb7c8be,0xdec6a6,0xccc2b3,0xd5dcda];
  for(let block=0;block<4;block++){
    turn=block*pi/2;
    // Sidewalk starts beyond the seven metre walking limit.
    const pavement=(x:number,z:number,w:number,d:number)=>{
      const paving=new T.PlaneGeometry(w,d,Math.min(28,Math.ceil(w*2)),Math.min(28,Math.ceil(d*2)));
      add(paving,stone,0xb29f91,x,.118,z,0,-pi/2,w*.59,d*.59);
      const tiles=batches.get(stone)!;
      const tile=tiles[tiles.length-1];
      const pts=tile.getAttribute('position'),tints=tile.getAttribute('color');
      for(let i=0;i<pts.count;i++){
        const u=Math.abs(pts.getX(i)),v=Math.abs(pts.getZ(i));
        const setback=Math.max(0,9.92-Math.min(u,v));
        const light=.32+.68*Math.min(1,setback/2);
        tints.setXYZ(i,tints.getX(i)*light,tints.getY(i)*light,tints.getZ(i)*light);
      }
    };
    pavement(32.275,-31.6,47.45,48.8);
    pavement(7.875,-32.275,1.35,47.45);
    add(new T.CircleGeometry(1.35,18,pi,pi/2),stone,0xb29f91,8.55,.118,-8.55,0,-pi/2,1.6,1.6);
    for(let i=0;i<9;i++){
      const angle=(i+.5)*pi/18;
      box(stone,0xb9b2a6,8.55-1.34*Math.sin(angle),.064,-8.55+1.34*Math.cos(angle),.226,.135,.17,-angle);
    }
    for(let i=0;i<31;i++){
      const s=9.36+i*1.62;
      box(stone,0xb4b1a9,s,.061,-7.21,1.6,.141,.2);
      box(stone,0xb9b2a6,7.21,.061,-s,.2,.141,1.6);
    }
    // Continue each street past the detailed junction, with haze at the vanishing point.
    add(new T.PlaneGeometry(14.42,48),asphalt,0xffffff,0,-.001,-36,0,-pi/2,2,7);
    for(let i=0;i<10;i++)box(stone,0xe2ddac,0,.001,-14-i*4,.095,.004,1.82);
    const cornerHeight=[3,3,4,3][block];
    const corner=9.92;
    for(const side of [0,1]){
      const a=side?-pi/2:0;
      const ca=Math.cos(a),sa=Math.sin(a);
      let along=corner;
      for(let i=0;i<10;i++){
        const width=i===0?4.68:3.47+rand()*1.78;
        const mid=along+width/2;
        along+=width;
        const x=side?corner:mid,z=side?-mid:-corner;
        const floors=i===0?cornerHeight:1+Math.floor(rand()*4);
        const paint=palette[(i*5+block+side*3)%palette.length];
        const shop=(block*5+i*3+side*2+(block===1?1:0))%8;
        const H=3.82+floors*3.05;
        function detail(m:T.Material,c:number,u:number,y:number,v:number,w:number,h:number,d:number,pitch=0){
          box(m,c,x+ca*u+sa*v,y,z-sa*u+ca*v,w,h,d,a,pitch);
        }
        function panel(id:number,y:number,w:number,h:number,v:number){
          add(new T.PlaneGeometry(w,h),front,0xffffff,x+sa*v,y,z+ca*v,a,0,.247,.246,(id%4)*.25+.0015,.752-Math.floor(id/4)*.25);
        }
        if(i!==0||!side)detail(render,paint,0,H*.5,-2.34,width,H,4.68);
        detail(solid,0x575249,0,.23,.07,width,.22,.36);
        panel(shop,1.98,width-.23,3.64,.024);
        detail(render,paint,-width*.5+.09,1.94,.073,.18,3.65,.23);
        const detailed=i<(low?3:5);
        const detailSeed=seed;
        if(detailed){
          const length=1.03+rand()*.76;
          const fabric=awnings[(block*2+i+side)%awnings.length];
          const tint=new T.Color(fabric).lerp(new T.Color(0xfff4dc),.48);
          add(new T.BoxGeometry(width-.09,.055,length),canvas,tint,x+sa*length*.49,2.76,z+ca*length*.49,a,.29,Math.round(width*3.4));
          add(new T.BoxGeometry(width-.09,.205,.038),canvas,tint,x+sa*length*.965,2.67-length*.143,z+ca*length*.965,a,0,Math.round(width*3.4));
          for(const u of [width*.43,-width*.43])detail(solid,iron,u,2.47,length*.48,.03,.035,length,-.25);
          if(shop===3){
            for(let j=0;j<3;j++)add(new T.TorusGeometry(.29,.073,6,20),solid,0x23211d,
              x+ca*(.64+j*.16)+sa*.39,.49,z-sa*(.64+j*.16)+ca*.39,a+.42);
          } else if([1,6].includes(shop)){
            detail(render,0xa88b67,.5,.54,.31,1.25,.84,.51);
            detail(solid,0xa27851,.5,.97,.31,1.33,.066,.59);
            for(let b=0;b<6;b++)detail(solid,b%2?0xb08648:0x546153,.12+b*.14,1.11,.32,.099,.23,.16);
          }
        }
        for(let k=0;k<floors;k++){
          const y=3.82+k*3.05;
          const deep=(shop+k)%3!==1?.86:.39;
          panel(8+(shop+k*2)%8,y+1.46,width-.21,2.93,.022);
          detail(render,paint,0,y,deep*.48,width,.18,deep+.11);
          detail(solid,0x66605a,0,y+.95,deep,width-.06,.045,.049);
          if(!detailed)continue;
          const bars=low?8:16;
          for(let j=0;j<=bars;j++)detail(solid,iron,(width-.15)*(j/bars-.5),y+.5,deep,.023,.88,.023);
          for(const s of [-1,1])detail(solid,iron,s*(width-.15)*.5,y+.95,deep*.5,.043,.043,deep);
          if((i+k+block)%3===0){
            detail(solid,0xb9b9a8,width*.33,y+2.32,.24,.82,.52,.39);
            add(new T.CylinderGeometry(.19,.19,.04,14),solid,0x474a44,x+ca*width*.33+sa*.45,y+2.32,z-sa*width*.33+ca*.45,a,pi/2);
          }
          if(rand()>.44){
            const u=-width*.32;
            detail(solid,0x904f32,u,y+.25,deep*.64,.58,.31,.3);
            for(let j=0;j<4;j++)leaves(x+ca*u+sa*deep*.81,y+.58+j*.06,z-sa*u+ca*deep*.81,.85,.69,.61+rand()*.47,a+j);
          }
        }
        seed=detailSeed;
        detail(stone,0xb1a89b,0,H,.24,width+.06,.19,.74);
        if(detailed)detail(solid,0x807a6c,-width*.45,H*.5,.148,.078,H,.07);
      }
    }
    tree(8.03,-12.53,block%2?1.23:1.08);
    tree(15.57+block*.49,-8.08,block===1?1.36:.99);
    tree(8.2,-23.7,1.09);
    tree(29.4,-8,1);
    tree(8.06,-38,1.42);
    tree(42,-8,1.31);
    // Pavement stools and a small tea table below the corner awning.
    for(const [x,z,h] of [[10.66,-8.8,.35],[11.31,-8.97,.58],[11.96,-8.86,.35]]){
      const w=h>.5?.72:.325,c=h>.5?0x795238:block%2?0x813226:0x1e546a;
      box(solid,c,x,h+.114,z,w,.064,w);
      for(const i of [-1,1])for(const j of [-1,1])box(solid,c,x+i*w*.4,h*.5+.11,z+j*w*.4,.042,h,.042);
    }
    const px=7.94,pz=-7.94;
    cylinder(0x595650,px,.128,pz,.287,.018);
    cylinder(0x888174,px,3.89,pz,.16,7.6,.094);
    cylinder(0x746e63,px,.45,pz,.235,.77,.172);
    for(let j=0;j<6;j++)cylinder(j%2?0x913527:0xc2c1ae,px,.9+j*.21,pz,.163,.206);
    box(render,0xa09d92,px-.27,2.3,pz,.38,.55,.28);
    for(let i=0;i<4;i++)box(solid,iron,px-.27,2.38+i*.028,pz+.143,.23,.009,.015);
    line(iron,.018,[V(px-.36,2.02,pz),V(px-.22,1.81,pz+.14),V(px-.12,2.33,pz+.18),V(px-.12,5.6,pz+.16)],12);
    for(const y of [4.98,5.43,6.28,6.88])cylinder(iron,px,y,pz,.157,.09);
    const steel=0x777b76;
    line(steel,.075,[V(px,5.34,pz),V(6.96,5.34,pz),V(3.25,5.31,pz)]);
    for(const [x,y,z,a] of [[3.36,4.84,pz,0],[px,3.67,pz+.31,-pi/2]]){
      box(solid,0x232424,x,y,z,.432,1.32,.278,a);
      for(let j=0;j<3;j++){
        const dy=y+.422-j*.419;
        const active=(a===0?block%2===0:block%2===1)?j===0:j===2;
        add(new T.CylinderGeometry(.165,.165,.065,18),active?glow:solid,active?(j===0?0xff3923:0x29dd90):0x161a19,
          x+Math.sin(a)*.162,dy,z+Math.cos(a)*.162,a,pi/2);
        add(new T.CylinderGeometry(.178,.178,.23,12,1,true,-pi/2,pi),solid,0x202423,
          x+Math.sin(a)*.246,dy,z+Math.cos(a)*.246,a,-pi/2);
      }
    }
    line(steel,.042,[V(px,6.4,pz),V(px-.53,7.25,pz),V(px-1.25,7.44,pz),V(px-2.07,7.47,pz)]);
    box(solid,0x555853,px-2.13,7.46,pz,.64,.113,.27);
    for(let j=0;j<8;j++){
      const y=5.47+j*.148;
      const sag=.34+rand()*1.05;
      line(0x212425,j%3?.014:.029,[V(px,y,pz),V(.9,y-sag,pz+rand()*.88),V(-px,y,pz)],12);
      line(0x252625,.014,[V(px,y,pz),V(7.91,y-sag,-15),V(7.81,y,-23),V(7.67,y-.64,-31),V(7.72,y,-41)],18);
    }
    for(const z of [-23,-41])cylinder(0x918c81,7.76,3.65,z,.127,7.3,.084);
    if(block%2)for(let j=0;j<3;j++)add(new T.TorusGeometry(.29+j*.041,.024,5,16),solid,iron,px-.28,5.72,pz+.12);
    for(let j=0;j<5;j++){
      const y=5.04+.042*j;
      line(0x201e1d,.022,[V(px,y,pz),V(7.81,y-.32,-10.7),V(8.82,y-.16,-12.3),V(9.92,y+.33,-13.61)],9);
    }
    // Closed sightlines at the end of the street.
    box(stone,0xaca395,0,-.14,-68,36,.25,18);
    box(render,0xbfb8a2,0,7,-74,35,14,6);
    for(let j=0;j<3;j++){
      const x=-8+j*7;
      box(stone,0x959187,x,.18,-50,2.7,.36,2.7);
      tree(x,-50,1.5+j*.27);
    }
    for(let i=0;i<5;i++)for(let j=0;j<4;j++){
      const id=(i+j)%4;
      add(new T.PlaneGeometry(4.35,3.25),front,0xbcc5c1,(i-2)*4.35,1.73+3.26*j,-70.96,0,0,.246,.246,id*.25+.002,.002);
    }
  }
  for(const [m,parts] of batches){
    const mesh=new T.Mesh(mergeGeometries(parts),m);
    mesh.castShadow=m!==glow&&!low;
    mesh.receiveShadow=m!==glow;
    root.add(mesh);
  }
  return root;
}
