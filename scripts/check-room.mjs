import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

const base='http://127.0.0.1:'+(process.env.PORT || '4173');
const code=randomBytes(3).toString('hex').toUpperCase();
const rooms=base+'/api/rooms';
const url=rooms+'/'+code;
const peers=[];
const post=async (address,body)=> (await fetch(address,{
  method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)
})).json();
const send=(i,p)=>peers[i].send(JSON.stringify(p));
async function until(test) {
  for(let i=0;i<150;i++) {
    if(test()) return;
    await delay(25);
  }
  throw Error('Timed out: '+test);
}
async function connect(i,spectate=false) {
  const clientId=code+'client'+i;
  if(i) assert.ok((await post(url+'/verify',{clientId,spectate,password:'test'})).ok);
  const ws=new WebSocket(base.replace('http','ws')+'/ws?room='+code+'&role='+(spectate?'spectator':i?'guest':'host')+'&cid='+clientId);
  peers.push(ws);
  ws.packets=[];
  ws.onmessage=e=>{
    const p=JSON.parse(e.data);
    ws.packets.push(p);
    if(p.type==='table_state') ws.state=p;
  };
  await until(()=>ws.state?.seat===(spectate?-1:i));
  if(i && !spectate) send(i,{type:'guest_join',name:'Guest '+i,champion:'female'});
}
try {
  const {room}=await post(rooms,{code,name:'Test',hostName:'Host',hostChampion:'male',
    clientId:code+'client0',gameMode:'pool8',maxPlayers:4,isPublic:false,password:'test'});
  assert.equal(room.maxPlayers,4);
  assert.equal((await post(url+'/verify',{clientId:'test1',password:'invalid'})).ok,false);
  for(let i=0;i<4;i++) await connect(i);
  await until(()=>peers.every(ws=>ws.state.seats[3]?.name==='Guest 3'));
  await connect(4,true);
  for(const showCue of [false,true]){
    send(4,{type:'guest_join',name:'Viewer',champion:'gentleman',cue:'dongson',showCue});
    await until(()=>peers.every(ws=>ws.state.spectators.some(s=>s.cue==='dongson'&&s.showCue===showCue)));
  }
  const balls=[{id:0,pos:{x:-.6,z:0}},{id:8,pos:{x:.6,z:0}}];
  const shot={type:'take_shot',params:{aimAngle:0,power:.55},ballsBefore:balls};
  const start={type:'start_match',config:{gameMode:'pool8'},balls};
  send(0,start);
  await until(()=>peers[0].packets.some(p=>p.type==='room_rejected'));
  for(let i=1;i<4;i++) send(i,{type:'guest_pick',champion:'female',name:'Guest '+i,ready:true});
  await until(()=>peers.every(ws=>ws.state.seats.every(s=>s.ready)));
  const gestures=['laugh','clap','jump','wave','flex','shrug'];
  for (const emoteId of gestures) {
    send(2,{type:'lobby_emote',emoteId});
    await delay(500);
  }
  await until(()=>peers.every(ws=>ws.packets.filter(p=>p.type==='lobby_emote').length===6));
  for (const [i,ws] of peers.entries()) {
    const list=ws.packets.filter(p=>p.type==='lobby_emote');
    assert.deepEqual(list.map(p=>p.emoteId),gestures);
    assert.deepEqual(list.map(p=>p.idleSinceMs),peers[0].packets.filter(p=>p.type==='lobby_emote').map(p=>p.idleSinceMs));
    assert.ok(list.every(p=>p.senderSeat===2));
    assert.ok(ws.state.seats.every(s=>s.ready));
  }
  send(0,start);
  await until(()=>peers.every(ws=>ws.packets.some(p=>p.type==='start_match'&&p.config.seats.length===4)));
  for (let i=0;i<4;i++) {
    send(i,{...shot,shotId:i+1});
    await until(()=>peers.every((ws,j)=>j===i||ws.packets.some(p=>p.type==='take_shot'&&p.shooterIndex===i)));
    send(0,{type:'sync_after_shot',match:{activePlayerIndex:(i+1)%4,gameOver:i===3,winnerIndex:i===3?3:null},
      balls:[balls[0],{...balls[1],pocketed:i===3}]});
    await until(()=>peers[1].packets.filter(p=>p.type==='sync_after_shot').length===i+1);
  }
  send(0,{type:'rematch',config:{gameMode:'pool8',openingSeat:0},balls});
  await until(()=>peers.every(ws=>ws.packets.some(p=>p.type==='rematch'&&p.config.openingSeat===3)));
  send(3,{...shot,shotId:5});
  await until(()=>peers[0].packets.some(p=>p.type==='take_shot'&&p.shotId===5&&p.shooterIndex===3));
  send(0,{type:'return_table'});
  await until(()=>peers.every(ws=>ws.state.room.status==='waiting'&&!ws.state.seats[1].ready));
  peers[1].close();
  await until(()=>peers[3].state.seat===2 && peers[0].state.seats.length===3);
  send(0,{type:'table_settings',gameMode:'libre',maxPlayers:3,assistLevel:'full',targetScore:15});
  await until(()=>peers[2].state.room.gameMode==='libre');
  assert.equal(peers[2].state.room.maxPlayers,3);
  console.log('Room relay OK: 4 seats, readiness, 6 silent gestures, 4 turns, spectator cue, winner breaks, return, leave and change rules');
} finally {
  peers.forEach(ws=>ws.close());
  await fetch(url,{method:'DELETE'});
}
