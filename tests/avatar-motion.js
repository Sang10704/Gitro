async (selected) => {
  const { AssetLoader, poseChampionAvatar, setChampionRigLod } = await import('/src/assets/AssetLoader.ts')
  const { cueLine, cueTravel, sampleStroke } = await import('/src/scene/CueStroke.ts')
  const { buildProceduralCueTemplates } = await import('/src/assets/ProceduralCueAndBalls.ts')
  const { loadMixamoAssets, palmOffset } = await import('/src/assets/MixamoRetargeter.ts')
  const T = await import('/node_modules/.vite/deps/three.js')
  const data = await loadMixamoAssets(), loader = new AssetLoader()
  const assets = { championTemplates: new Map(), nativeMixamoChampions: new Set(), mixamoData: data }
  const renderer = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
  renderer.setSize(320, 364)
  const scene = new T.Scene(), cam = new T.OrthographicCamera(-1, 1, 1.1375, -1.1375, .01, 50)
  scene.background = new T.Color('#859499')
  const key = new T.DirectionalLight(0xffedda, 2.3), rim = new T.DirectionalLight(0xe1eeff, 3.5)
  key.position.set(-3, 5, -4); rim.position.set(2, 3, 2)
  scene.add(key, rim, new T.HemisphereLight(0xffffff, 0xc9c5be, 1.65))
  const cue = buildProceduralCueTemplates(null).classic
  const ids = selected || ['redflame', 'streetman', 'stallion']
  for (const id of ids) await loader.ensureChampionLoaded(id, assets)
  while (data.pendingEmotes.size) await new Promise(r => setTimeout(r, 50))
  const V = T.Vector3
  window.sheet = async name => {
    document.body.replaceChildren()
    for (const id of ids) {
      const rig = loader.createChampionRig(id, assets.championTemplates, cue, data, assets.nativeMixamoChampions)
      scene.add(rig.root)
      const b = rig.bones, point = o => o.getWorldPosition(new V()), palm = (o, left) => point(o).add(palmOffset(o, left).applyQuaternion(o.getWorldQuaternion(new T.Quaternion())))
      function snap(label, target = new V(0, .95, 0), zoom = 1, x = 1, y = .65, z = -5) {
        cam.zoom = zoom; cam.updateProjectionMatrix()
        cam.position.copy(target).add(new V(x, y, z)); cam.lookAt(target)
        renderer.render(scene, cam)
        const fig = document.createElement('figure')
        fig.innerHTML = '<img src="' + renderer.domElement.toDataURL() + '">' + id + ' · ' + label
        document.body.append(fig)
      }
      let tick = 0, distance = 1.03
      function frame(mode, age = 0, pullback = 0, strikeThrust = 0, elevationDeg = 5, emote = null) {
        const worldCue = mode === 'aim' ? cueLine({ pos: { x: .22, y: .8286, z: -distance }, radius: .0286 }, { aimAngle: -Math.PI / 2, elevationDeg, tipOffsetX: 0, tipOffsetY: 0 }, cueTravel(pullback, strikeThrust)) : null
        if (worldCue) worldCue.table = { x: 0, z: -1.09, rx: 1.42, rz: .81, clothX: 1.27, clothZ: .635, bed: .8, rail: .852 }
        poseChampionAvatar(rig, { mode, walkSpeed: mode === 'walk' ? 1.65 : 0, time: tick / 60, dt: 1 / 60, idleClock: tick++ / 60, syncedIdleAge: age, matchCarry: true, showCue: mode !== 'sit', worldCue, pullback, strikeThrust, elevationDeg, emote })
        rig.root.updateMatrixWorld(true)
        return worldCue
      }
      function settle(...args) { for (let i = 0;i < 48;i++)frame(...args) }
      if (name === 'sweep') {
        for (const draw of [0,.5,1]) {
          settle('aim',0,draw,0,0)
          let worst=0,wrist=0,angle=0
          for(let i=1;i<=260;i++){
            const prev=point(b.rElbow)
            const rot=b.rHand.getWorldQuaternion(new T.Quaternion())
            frame('aim',0,draw,0,i/4)
            const diff=prev.distanceTo(point(b.rElbow))
            if(diff>worst){worst=diff;angle=i/4}
            wrist=Math.max(wrist,rot.angleTo(b.rHand.getWorldQuaternion(new T.Quaternion())))
          }
          console.log(id,draw,'elbow',worst,angle,'wrist',wrist)
        }
      }
      if (name === 'orbit') {
        const {computeStandingPosBehindCueBall} = await import('/src/physics/TableCollision.ts')
        const {createTableSpec} = await import('/src/physics/BilliardsPhysics.ts')
        const {poseTable} = await import('/src/scene/CueStroke.ts')
        const spec = createTableSpec('pool8')
        const ball = {pos:{x:0,y:spec.bedY+spec.ballRadius,z:0},radius:spec.ballRadius}
        const move = angle => {
          const aimAngle = -Math.PI/2 + angle
          const stand = computeStandingPosBehindCueBall(ball.pos,aimAngle,spec)
          rig.root.position.set(stand.x,0,stand.z)
          rig.root.rotation.y = stand.yaw
          const worldCue = cueLine(ball,{aimAngle,elevationDeg:5,tipOffsetX:0,tipOffsetY:0},cueTravel(0,0))
          worldCue.table = poseTable(spec)
          poseChampionAvatar(rig,{mode:'aim',walkSpeed:0,time:tick++/60,dt:1/60,worldCue})
          rig.root.updateMatrixWorld(true)
        }
        const floor=new T.GridHelper(10,40,0x68787b,0x68787b)
        const rail=new T.Mesh(new T.BoxGeometry(2.84,.14,1.62),new T.MeshStandardMaterial({color:0x244859}))
        rail.position.y=.78
        scene.add(floor,rail)
        const counts=[]
        for (const speed of [.18,.95]) {
          let angle=-.75*speed, steps=0, wasUp=false
          for(let i=0;i<48;i++)move(angle)
          const ground=[point(b.lFoot).y,point(b.rFoot).y]
          let largest=0
          for(let i=0;i<180;i++){
            angle+=speed/60*(i<90?1:-1)
            move(angle)
            const height=Math.max(point(b.lFoot).y-ground[0],point(b.rFoot).y-ground[1])
            largest=Math.max(largest,height)
            if(height>.018 && !wasUp)steps++
            wasUp=height>.018
            if(speed>.5 && [14,25,103,115].includes(i)){
              snap(i<90?'Left':'Right',rig.root.position.clone().add(new V(0,.81,0)),1.16,0,.75,5)
            }
          }
          for(let i=0;i<60;i++)move(angle)
          console.log(id,speed,steps,largest,point(b.lFoot).y,point(b.rFoot).y)
          counts.push(steps)
        }
        scene.remove(floor,rail)
        if (!(counts[1]>counts[0] && counts[0]>0))throw Error(id+' cadence '+counts)
      }
      if (name === 'rear' || name === 'behind') {
        for(const tilt of [5,20,35,55]){
          settle('aim',0,.55,0,tilt)
          snap(tilt+'°',new V(.06,1.25,-.18),1.75,-.4,.9,5)
        }
      }
      if (name === 'lineup') {
        if (rig.lod0Meshes.length!==1 || rig.lod1Meshes.length!==1 || rig.lod1Meshes[0].visible || rig.lod0Meshes[0].skeleton.bones.length!==64) throw Error(id+' rig/LOD')
        settle('idle',1)
        snap('Idle')
        snap('Portrait',point(b.head),3.6,1,.4,-5)
        setChampionRigLod(rig,true)
        snap('LOD1')
        setChampionRigLod(rig,false)
        settle('aim')
        snap('Aim',new V(0,1,-.33),1,4,1,-3)
      }
      if (name === 'steps' || name === 'back') {
        const dirs = name === 'steps' ? ['Forward', 'Forward R', 'Right', 'Back R'] : ['Back', 'Back L', 'Left', 'Forward L']
        for (let i = 0;i < 4;i++) {
          const theta = (i + (name === 'back' ? 4 : 0)) * Math.PI / 4
          const velocity = new V(Math.sin(theta), 0, -Math.cos(theta))
          let minFoot = 10
          for (let j = 0;j < 85;j++) {
            rig.root.position.addScaledVector(velocity, 1.65 / 60)
            frame('walk')
            minFoot = Math.min(minFoot, point(b.rFoot).distanceTo(point(b.lFoot)))
            if (j === 63) snap(dirs[i], rig.root.position.clone().add(new V(0, .91, 0)), 1.1, 2, 1, -5)
          }
          console.log(id, dirs[i], minFoot)
        }
      }
      if (name === 'emote' || name === 'actions') {
        for (const action of name === 'emote' ? ['clap', 'flex', 'jump', 'laugh'] : ['wave', 'shrug', 'cue_flex', 'idle']) {
          settle('idle', 1)
          for (let j = 0;j <= 42;j++)frame('idle', action === 'idle' ? 11.5 : 0, 0, 0, 5, action === 'idle' ? null : { id: action, progress: j / 95, time: j / 60 })
          snap(action)
        }
      }
      if (name === 'jump' || name === 'far') {
        const table = new T.Group()
        function box(size, where, color) {
          const m = new T.Mesh(new T.BoxGeometry(...size), new T.MeshStandardMaterial({ color }))
          m.position.set(...where); table.add(m)
        }
        box([1.6, .11, 1.5], [0, .72, -1.03], 0x202633)
        box([1.6, .035, 1.4], [0, .7825, -1.08], 0x146976)
        box([1.6, .092, .175], [0, .806, -.3675], 0x452e28)
        const ball = new T.Mesh(new T.SphereGeometry(.0286, 32, 16), new T.MeshStandardMaterial({ color: 0xffffff }))
        ball.position.set(.22, .8286, -1.03)
        table.add(ball); scene.add(table)
        if (name === 'jump') for (const tilt of [20, 35, 50, 65]) {
          settle('aim', 0, .75, 0, tilt)
          snap(tilt + '°', new V(0, 1, -.27), 1, 5, 1, -.5)
        }
        if (name === 'far') {
          for (const d of [.92, 1.03, 1.65, 2.95]) {
            distance = d
            ball.position.z = -d
            table.children[0].scale.z = 2
            table.children[0].position.z = -1.78
            table.children[1].scale.z = 2
            table.children[1].position.z = -1.78
            settle('aim', 0, 0, 0, 65)
            snap(d + ' m', new V(0, 1, -(d - .6) / 2), Math.min(.95, 1.85 / (d + .8)), 5, 1, 0)
          }
        }
        scene.remove(table)
      }
      if (name === 'stroke' || name === 'high') {
        for (const tilt of name === 'stroke' ? [5] : [0, 20, 40, 65]) {
          settle('aim', 0, 0, 0, tilt)
          const errors = [0, 0]
          for (let j = 0;j <= 48;j++) {
            const { pullback, thrust } = sampleStroke(j / 60, 1)
            const line = frame('aim', 0, pullback, thrust, tilt)
              ;[b.lHand, b.rHand].forEach((h, i) => {
                const delta = palm(h, i === 0).sub(line.tipWorld)
                errors[i] = Math.max(errors[i], delta.cross(line.buttDirWorld).length())
              })
            if (name === 'stroke' ? [0, 16, 25, 46].includes(j) : j === 16) snap(name === 'stroke' ? ({ 0: 'Address', 16: 'Pull', 25: 'Strike', 46: 'Recover' })[j] : tilt + '°', new V(0, 1, -.33), 1.06, 5, 1, -1)
          }
          console.log(id, tilt, JSON.stringify(errors))
        }
      }
      if (name === 'grip') {
        settle('idle', 1); snap('Carry', point(b.rHand), 4, 3, 1, -4)
        settle('idle', 8); snap('Across', new V(0, 1.15, -.33), 1.65)
        settle('aim'); snap('Bridge', point(b.lHand), 4, -3, 2, -4); snap('Aim', new V(0, 1, -.33), 1.1, 5, 2, -1)
        const axis = new V(0, 0, 1).applyQuaternion(rig.cueAnchor.getWorldQuaternion(new T.Quaternion()))
        for (const hand of [b.lHand, b.rHand]) {
          const delta = palm(hand, hand === b.lHand).sub(point(rig.cueAnchor))
          console.log(id, hand.name, delta.dot(axis), delta.cross(axis).length(), point(hand).toArray())
        }
      }
      if (name === 'loop') {
        let count = 0
        for (let i = 0;i < 1080;i++) {
          frame('sit', 9 + i / 60)
          const stick = rig.root.getObjectByName('Cigarette')
          if (!stick?.parent.visible || stick.scale.x < .1) continue
          const finger = name => b.lHand.children.find(c => c.name.endsWith(name + '1'))
          const at = c => point(c).lerp(point(c.children[0]), .76)
          const grip = at(finger('Index')).lerp(at(finger('Middle')), .5)
          if (grip.distanceTo(stick.localToWorld(new V(0, .035, 0))) > .001) throw Error('pinch drift')
          count++
        }
        if (count < 450) throw Error('Missing smoke cycle')
        console.log(id, 'pinch frames', count)
      }
      if (name === 'seat') {
        const chair = new T.Group()
        const cushion = new T.Mesh(new T.BoxGeometry(.69, .44, .56), new T.MeshStandardMaterial({ color: 0x273241 }))
        cushion.position.set(0, .22, .055)
        chair.add(cushion)
        const back = new T.Mesh(new T.BoxGeometry(.69, .54, .11), cushion.material)
        back.position.set(0, .67, .275)
        chair.add(back)
        scene.add(chair)
        settle('sit')

        snap('Sit', new V(0, .72, -.2), 1.32)
        snap('Side', new V(0, .72, -.2), 1.32, 5, 1, 0)
        settle('sit', 11.7); snap('Inhale', new V(0, 1, -.2), 1.7)
        settle('sit', 13.4); snap('Exhale', new V(0, 1, -.2), 1.7)
        scene.remove(chair)
      }
      if (name === 'lips') {
        for (const x of [-5, -2, 2, 5]) {
          settle('sit', 11.6)
          snap('Filter', point(rig.root.getObjectByName('Cigarette')), 9, x, 0, Math.abs(x) === 5 ? 0 : -5)
        }
      }
      if (name === 'wrist') {
        for (const age of [10.5, 11.65, 12.9, 13.55]) {
          settle('sit', age)
          const h = b.lHand
          snap(String(age), point(h), 5, 1, 1, -5)

        }
      }
      if (name === 'rail') {
        const m = rig.lod0Meshes?.[0] ?? rig.modelHolder.getObjectByProperty('isSkinnedMesh', true)
        for (const tilt of [0, 5, 15, 20, 25, 35, 45, 50, 55, 60, 65]) {
          settle('aim', 0, 1, 0, tilt)
          const v = new V(), pos = m.geometry.attributes.position
          let low = 5, waist = 5, intersect = 0
          for (let j = 0;j < pos.count;j++) {
            m.getVertexPosition(j, v).applyMatrix4(m.matrixWorld)
            if (v.y < .56 || v.y > .855) continue
            if (v.y < .75) low = Math.min(low, v.z)
            if (v.y >= .75 && v.y < .855 && v.z > -.46) waist = Math.min(waist, v.z)
            if (v.z < -.28 && (v.y < .80 || v.z > -.46)) intersect++
          }
          if (intersect) throw Error(id + ' rail overlap at ' + tilt)
          console.log(id, tilt, low.toFixed(3), waist.toFixed(3), intersect, point(b.pelvis).z.toFixed(3), point(b.lHand).z.toFixed(3))
        }
      }
      if (name === 'long') {
        for (const d of [.92, 1.03, 1.65, 2.95]) {
          distance = d
          const row = []
          for (const tilt of [0, 5, 15, 20, 25, 35, 45, 50, 55, 60, 65]) {
            settle('aim', 0, 0, 0, tilt)
            let err = 0
            for (let j = 0;j <= 48;j++) {
              const { pullback, thrust } = sampleStroke(j / 60, 1)
              frame('aim', 0, pullback, thrust, tilt)
              const axis = new V(0, 0, 1).applyQuaternion(rig.cueAnchor.getWorldQuaternion(new T.Quaternion()))
              err = Math.max(err, palm(b.rHand, false).sub(point(rig.cueAnchor)).cross(axis).length())
            }
            row.push(Math.round(1000 * err))
            if (!(err < .001)) throw Error(id + ' grip error ' + err + ' at ' + d + 'm / ' + tilt)
          }
          console.log(id, d, JSON.stringify(row))
        }
      }
      if (name === 'check') {
        const low = () => Math.min(...b.lHand.children.filter(c => !c.name.includes('Thumb')).map(c => point(c.children[0].children[0].children[0]).y))
        const dist = p => p.sub(point(rig.cueAnchor)).cross(new V(0, 0, 1).applyQuaternion(rig.cueAnchor.getWorldQuaternion(new T.Quaternion()))).length()
        const result = {}
        for (const tilt of [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65]) {
          settle('aim', 0, 0, 0, tilt)

          const row = [10, 10, 10, 10, 0, 0, 0, 0]
          for (let j = 0;j <= 48;j++) {
            const { pullback, thrust } = sampleStroke(j / 60, 1)
            frame('aim', 0, pullback, thrust, tilt)
              ;[b.head, b.rShoulder, b.lElbow, b.rElbow].forEach((bone, i) => row[i] = Math.min(row[i], dist(point(bone))))
              ;[b.lHand, b.rHand].forEach((h, i) => {
                row[4 + i] = Math.max(row[4 + i], i ? dist(palm(h, false)) : Math.max(0, .8 - low()))
                const elbow = i ? b.rElbow : b.lElbow
                row[6 + i] = Math.max(row[6 + i], point(h).sub(point(elbow)).angleTo(new V(0, 1, 0).applyQuaternion(h.getWorldQuaternion(new T.Quaternion()))) * 180 / Math.PI)
              })
          }
          result[tilt] = row.map((v, i) => i < 6 ? Math.round(v * 1000) : Math.round(v))
        }
        console.log(id, JSON.stringify(result))
      }
      if (name === 'digits') {
        settle('sit')
        const h = b.lHand
        const stick = () => rig.root.getObjectByName('Cigarette')
        snap('Left', point(h), 6, 1, 2, -5)
        snap('Right', point(b.rHand), 6, -1, 2, -5)
        settle('sit', 11.6)
        const headQ = b.head.getWorldQuaternion(new T.Quaternion())
        console.log(id, 'mouth', point(stick()).sub(point(b.head)).applyQuaternion(headQ.invert()).toArray())
        for (const x of [-4, 4]) snap('Pinch', point(h).lerp(point(b.head), .54), 7, x, 1, -5)
      }
      if (name === 'lap') {
        settle('sit')
        for (const x of [0, 3, 5, -5]) snap('Lap', new V(0, .55, -.15), 2.5, x, 1, x === 5 ? 0 : -5)
      }
      scene.remove(rig.root)
    }
  }
}

