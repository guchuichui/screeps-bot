// Public shard3 room-history extracts. Each frame is [units, towers].
// Units: suffix,x,y,hits. Towers: x,y,energy. Body runs: part,boost,count.
// The two windows overlap. Never concatenate them or interpolate missing ticks.
const assert = require('assert/strict');
const {world}=require('./world');
const replay=require('./raid.shard3.json');

function setup() {
  const w=world({autoBootstrap:true,e22s37Growth:true,autoSafeMode:false});
  const {Game,Memory,home}=w;
  Game.shard={name:'shard3'};
  w.setGlobal('FIND_HOSTILE_POWER_CREEPS',120);
  w.setGlobal('STRUCTURE_WALL','constructedWall');
  w.setGlobal('BOOSTS',{heal:{LHO2:{heal:3,rangedHeal:3}},work:{ZH2O:{dismantle:3}},
    tough:{XGHO2:{damage:0.3}}});
  const defender=w.loadReal('starter.defender');
  const api=w.load('defense.coordination');
  const south=w.target(0,{my:true}),last=w.target(1,{my:true});
  const calls=[];
  function at(x,y){
    return {x,y,getRangeTo(o){return Math.max(Math.abs(o.pos.x-x),Math.abs(o.pos.y-y))},
      findClosestByRange:a=>a[0],findClosestByPath:a=>a[0]};
  }
  Memory.expansion={tasks:{}};
  for (const r of [home,south,last]) {
    Object.assign(r.controller,{level:r===home?7:6,pos:at(17,37),ticksToDowngrade:90000});
    r.energyAvailable=r.energyCapacityAvailable=r===home?5600:2300;
    r.storage={my:true,structureType:'storage',pos:at(32,35),store:{energy:50000}};
    r.structures=[];r.hostiles=[];r.memory={};
    r.find=k=>({103:r.hostiles,107:r.structures,108:r.structures,
      105:[{id:'s',pos:at(11,30)}],112:r.structures.filter(o=>o.structureType==='spawn')})[k]||[];
  }
  function unit(room,name,x,y,parts,hits=5000){
    const body=parts.flatMap(([type,boost,n])=>Array.from({length:n},()=>({type,boost,hits:100})));
    return {name,room,pos:at(x,y),body,hits,hitsMax:body.length*100,owner:{username:'raider'},
      getActiveBodyparts:t=>body.filter(b=>b.type===t && b.hits).length};
  }
  function guard(room,id,x,y,n) {
    const c=unit(room,id,x,y,[['attack',null,n],['move',null,n]],n*200);
    c.memory={home:room.name,role:room===home?'defender':'colonyDefender'};
    if (room!==home) c.memory.colony=room.name;
    c.ticksToLive=1300;
    c.attack=o=>calls.push([id,o.name]);
    c.moveTo=(o,opts)=>{assert.equal(opts.maxRooms,1);
      const blocked=new Set();
      opts.costCallback(room.name,{set:(x,y,v)=>{if(v===255)blocked.add(x+50*y);}});
      assert.equal(blocked.size,196);
      calls.push(['move',id]);return 0;};
    return Game.creeps[id]=c;
  }
  function frame(r,t) {
    const log=replay[r.name], [units,towers]=log.frames[t-log.start];
    r.hostiles=units.map(([id,x,y,hp])=>unit(r,id,x,y,log.bodies[id],hp));
    r.structures=towers.map(([x,y,energy])=>({structureType:'tower',my:true,pos:at(x,y),
      store:{energy,getUsedCapacity:()=>energy},attack(o){calls.push(['tower',o.name]);return 0;}}));
    Game.time=t;
  }
  return {w,Game,Memory,home,south,last,defender,api,frame,guard,unit,calls,at};
}
module.exports=function(){
  let total=0;
  function test(title,fn){fn();total++;console.log('PASS '+title);}
  test('577 historical frames: early warning, healing ceiling, starvation and bounded room-local orders',()=>{
    const {w,home,south,last,Game,frame,api}=setup();
    let frames=0,firstAlert,firstContact,peak=0;
    for(let t=85229238;t<=85229799;t++){
      Game.time=t;
      for(const r of [home,south]){
        r.hostiles=[];
        if (replay[r.name].frames[t-replay[r.name].start]) {frame(r,t);frames++;}
      }
      api.prepare();
      const plan=api.order(home);
      if(plan?.warning && !firstAlert)firstAlert=t;
      if(plan?.localThreat && !firstContact)firstContact=t;
      for(const room of [home,south,last]){
        const order=api.order(room);
        if(!order)continue;
        if(order.target)assert.equal(order.target.room,room);
        assert(order.wanted<=3);
        peak=Math.max(peak,order.state.peak||0);
        if(t===85229605 && room===home)assert.equal(order.state.volley,0);
      }
      if(t===85229255) assert(api.order(last).warning);
    }
    assert.equal(frames,577);assert.equal(firstAlert,85229239);
    assert.equal(firstContact-firstAlert,211);assert.equal(peak,1368);
    assert.equal(w.calls.length,0);
  });
  test('actual 85229465 split: 690 volley vs 768 possible healing, then joint contact',()=>{
    const {w,Game,home,frame,api,guard,calls}=setup();
    frame(home,85229465);
    const enemy=home.hostiles.find(o=>o.name==='b0a');
    assert.equal(enemy.hits,1838);
    // Only one target stays exposed for this isolated firing test.
    const original=home.hostiles;
    home.hostiles=original.filter(c=>c.name!=='b1a');
    api.prepare();
    let order=api.order(home);
    assert.equal(order.state.volley,690);
    assert.equal(order.state.heal,768);
    assert.equal(order.state.net,-78);
    assert(order.hold);
    home.hostiles=original;
    // (19,46) was breached at 85229460. The neighbouring (18,46) is rock.
    const terrain=require('./defense.terrain.json').E22S36.terrain;
    for (const y of [46,47]) assert.equal(Number(terrain[50*y+19])&1,0);
    guard(home,'first',19,46,15);guard(home,'second',19,47,15);
    guard(home,'far',30,35,25);
    w.load('starter.colony').run();
    order=api.order(home);
    assert.equal(order.target,enemy);
    assert.equal(order.state.melee,900);
    assert.equal(order.state.net,822);
    assert.equal(calls.filter(a=>a[1]==='b0a').length,5);
    assert.deepEqual(calls.filter(a=>a[0]==='move'),[['move','far']]);
    assert(!w.Memory.expansion.coordinationError);
    console.log('REPLAY split: 1838 HP, 690 tower, 768 heal, +900 hypothetical contact, net '+order.state.net);
  });
  test('full 2x2 squad: sustained close contact with two heavy guards, no speculative range',()=>{
    const {home,frame,api,guard}=setup();
    frame(home,85229550);
    assert.equal(home.hostiles.length,4);
    api.prepare();
    assert.equal(api.order(home).state.heal,1368);
    assert(api.order(home).state.net<0);
    const b=home.hostiles.find(c=>c.name==='b0a');
    guard(home,'left',b.pos.x+1,b.pos.y,25);
    guard(home,'right',b.pos.x+1,b.pos.y-1,25);
    api.prepare();
    const s=api.order(home).state;
    assert.equal(s.melee,1500);assert(s.net>0);
    const turns=Math.ceil(api.order(home).target.hits/s.net);
    assert(turns<20);
    console.log('REPLAY square: '+s.target+' net '+s.net+' stationary ticks '+turns);
    home.structures=[];api.prepare();
    assert.equal(api.order(home).state.volley,0);
    home.hostiles.forEach(c=>c.body.filter(p=>p.type==='heal').forEach(p=>p.hits=0));
    api.prepare();assert.equal(api.order(home).state.heal,0);
  });
  test('actual home loop: neighbouring assault warns, 25 pairs, two spawns do not double-spend, TTL and reset',()=>{
    const {w,Game,Memory,home,south,frame,api}=setup();
    frame(south,85229255);Game.spawns.second={...w.spawn,name:'second'};
    w.load('starter.colony').run();
    const rows=w.calls.filter(c=>c.options?.memory.guardPower);
    assert.equal(rows.length,1);assert.equal(rows[0].body.length,50);
    assert.equal(rows[0].options.memory.guardPower,750);
    assert.equal(api.order(home).state.from,south.name);
    assert(!api.order(home).target);
    south.hostiles=[];Game.time+=1;w.resetModules();
    const reset=w.load('defense.coordination');reset.prepare();
    assert(reset.order(home).warning);
    Game.time+=91;reset.prepare();assert(!reset.order(home));
    assert.equal(Memory.expansion.stage04.combat[home.name].mode,'IDLE');
  });
  test('RCL6 colonies: respect reserve and workers, calculate demand from active healing and committed attacks',()=>{
    for(const i of [0,1]){
      const {w,Game,Memory,south,last,frame,api,guard,at}=setup();
      const room=[south,last][i];
      frame(south,85229255);
      if(i)last.hostiles=south.hostiles.map(c=>({...c,room:last}));
      room.structures=[];
      const colony=w.load('colony.manager');
      colony.register(room,{id:'test'});
      const spawn={...w.spawn,room};
      for(let n=0;n<3;n++)Game.creeps['u'+n]={room,ticksToLive:1250,
        memory:{home:room.name,colony:room.name,role:n<2?'colonyHarvester':'colonyUpgrader'},
        getActiveBodyparts:()=>1};
      api.prepare();
      assert.equal(api.order(room).wanted,3);
      room.energyAvailable=700;assert(!api.request(room,true).body);
      room.energyAvailable=2300;assert(!api.request(room,false).body);
      colony.trySpawn(spawn);colony.trySpawn(spawn);
      const heavy=w.calls.filter(c=>c.options?.memory.guardPower);
      assert.equal(heavy.length,1);assert.equal(heavy[0].body.length,30);
      assert.equal(heavy[0].options.memory.role,'colonyDefender');
      assert.equal(heavy[0].options.memory.guardPower,450);
      assert.equal(Memory.colonies[room.name].localSpawns,1);
      const g=guard(room,'new',4,6,15);g.spawning=true;g.memory.guardPower=450;
      Game.time++;api.prepare();assert.equal(api.order(room).state.committed,450);
      assert.equal(api.order(room).state.melee,0);
      room.hostiles=room.hostiles.filter(c=>!c.name.startsWith('e'));Game.time+=16;api.prepare();
      assert.equal(api.order(room).wanted,1);assert(!api.request(room,true).body);
    }
  });
  test('avoid bait, respect paused control, no pursuit out of room, protected room and rolling budget',()=>{
    const {w,Game,Memory,home,south,frame,api,guard,unit,defender,calls}=setup();
    for(const name of ['Invader','Source Keeper']){
      frame(south,85229255);south.hostiles.forEach(c=>c.owner.username=name);api.prepare();assert(!api.order(home));
    }
    south.hostiles=[unit(south,'scout',3,4,[['move',null,1]],100)];api.prepare();assert(!api.order(home));
    frame(south,85229255);
    Memory.expansion.coordinatedDefense=false;api.prepare();assert(!api.order(home));
    Memory.expansion.coordinatedDefense=true;Memory.expansion.emergencyStop=true;api.prepare();assert(!api.order(home));
    Memory.expansion.emergencyStop=false;api.prepare();
    home.controller.safeMode=900;assert(!api.request(home,true).body);home.controller.safeMode=0;
    for(let i=0;i<4;i++){Game.time++;api.prepare();assert(api.request(home,true).body);api.record(home,0,750);}
    Game.time++;api.prepare();assert.equal(api.request(home,true).count,0);
    const g=guard(home,'lost',15,15,15);g.room=south;defender.run(g);assert.equal(calls.length,0);
    Game.time+=1500;api.prepare();assert(api.request(home,true).body);
  });
  test('E36 at 85229239: two actual idle Spawns, 6975 storage and 5600 energy without refill',()=>{
    const {home,south,frame,api,guard,at,Game}=setup();
    home.storage.store.energy=6975;
    home.structures=[[36,21,980],[38,20,950],[30,36,900]].map(([x,y,energy])=>
      ({structureType:'tower',store:{energy},pos:at(x,y)}));
    for (const p of [[35,19],[30,34]]) home.structures.push({structureType:'spawn',pos:at(...p)});
    const ready=[];
    for(let t=85229239;t<85229450;t++){
      frame(south,t);
      for (const c of Object.values(Game.creeps)) if (c.ready===t) c.spawning=false;
      api.prepare();
      const req=api.request(home,true);
      if(!req?.body || ready.filter(tick=>tick>t).length>=2)continue;
      assert.equal(req.body.length,40);
      const c=guard(home,'def'+t,30,34,20);
      c.memory.guardPower=req.power;c.spawning=true;c.ready=t+req.body.length*3;
      ready.push(c.ready);
      home.energyAvailable-=req.body.reduce((s,p)=>s+(p==='attack'?80:50),0);
      assert(home.energyAvailable>=300);
      api.record(home,0,req.power);
    }
    assert.deepEqual(ready,[85229359,85229362]);assert.equal(home.energyAvailable,400);
    assert.equal(api.order(home).state.committed,1200);
    console.log('REPLAY production: ready '+ready+'; reserve '+home.energyAvailable+'; lead '+(85229450-ready[1]));
  });
  test('300 capacity: no alert spending, one small contact guard only with workers; no order on retry',()=>{
    const {home,south,frame,api,Game}=setup();
    home.energyCapacityAvailable=home.energyAvailable=300;delete home.storage;
    frame(south,85229255);api.prepare();assert(!api.request(home,true).body);
    frame(home,85229465);api.prepare();assert(!api.request(home,false).body);
    const req=api.request(home,true);
    assert.deepEqual([...req.body],['attack','move']);assert.equal(req.count,1);
    api.record(home,-6,req.power);Game.time++;api.prepare();
    assert(!api.request(home,true).body);
  });
  test('supply reserves two workers, refills production and prioritizes a nearly empty tower',()=>{
    const {w,home,south,frame,api,at,Game}=setup();
    frame(south,85229255);
    const tower={structureType:'tower',store:{energy:700},pos:at(12,15)};
    const spawn={structureType:'spawn',store:{getFreeCapacity:()=>300},pos:at(10,15)};
    home.structures=[tower,spawn];home.energyAvailable=500;
    const log=[];
    for(const c of Object.values(Game.creeps)) Object.assign(c,{room:home,pos:at(10,10),store:{energy:50},
      transfer(t){log.push(t.structureType);return 0;}});
    api.prepare();
    const alert=w.load('defense.alert');
    for(const c of Object.values(Game.creeps))alert.refuel(c);
    assert.deepEqual(log,['spawn','spawn']);
    tower.store.energy=400;
    for(const c of Object.values(Game.creeps))alert.refuel(c);
    assert.deepEqual(log.slice(2),['tower','tower']);
  });
  test('three consecutive recorded positions: compare observed HP with a two-guard contact simulation',()=>{
    const {home,frame,api,guard}=setup();
    guard(home,'g1',19,46,15);guard(home,'g2',19,47,15);
    let hp=1838;
    for(let t=85229465;t<=85229467;t++){
      frame(home,t);
      const b=home.hostiles.find(c=>c.name==='b0a');
      assert.equal(b.hits,1838+(t-85229465)*78);
      assert.equal(b.pos.x,18);assert.equal(b.pos.y,47);
      b.hits=hp;
      api.prepare();
      const order=api.order(home);
      assert.equal(order.target,b);
      assert.equal(order.state.net,822);
      hp=Math.max(0,hp-order.state.net);
    }
    frame(home,85229468);
    assert.equal(home.hostiles.find(c=>c.name==='b0a').hits,2072);
    assert.equal(hp,0);
  });
  test('a local breach overrides conserve-fire; retreating medics do not bait heavy production',()=>{
    const {home,api,frame,at,Game}=setup();
    frame(home,85229500);
    home.structures.push({structureType:'constructedWall',pos:at(20,46)});
    api.prepare();
    assert.equal(api.order(home).hold,false);
    home.hostiles=home.hostiles.filter(c=>c.name.startsWith('e'));
    Game.time+=91;api.prepare();
    assert.equal(api.request(home,true),null);
  });
  test('wall planner target and cooldown stay isolated across combat, quiet ticks and global reset',()=>{
    const {w,Memory,Game,home,frame,api}=setup();
    const wall={tick:70,target:{x:19,y:46,type:'constructedWall'},nextAt:120,reason:'SITE_WAIT'};
    const before=JSON.stringify(wall);
    Memory.expansion.stage04={defense:{[home.name]:wall}};
    api.prepare();
    assert.equal(Memory.expansion.stage04.combat,undefined);
    frame(home,85229465);
    api.prepare();
    assert(Memory.expansion.stage04.combat[home.name].target);
    home.hostiles=[];Game.time+=95;w.resetModules();w.load('defense.coordination').prepare();
    assert.equal(Memory.expansion.stage04.combat[home.name].mode,'IDLE');
    assert.equal(JSON.stringify(Memory.expansion.stage04.defense[home.name]),before);
  });
  return total;
};
if(require.main===module) console.log(module.exports()+' defense tests passed');
