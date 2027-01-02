const assert=require('assert/strict');
const {world}=require('./world');
const terrain=require('./defense.terrain.json').E22S36.terrain;
const snapshot=require('./rescue.live.json');
const bp=require('../code/home.blueprint');
const owner='Elrohim';
function fixture(){
  const w=world({homeBlueprint:true,homePlanB:true,autoBootstrap:true,autoBuildSpawn:true});
  const {home,Game,Memory}=w;
  w.setGlobal('FIND_HOSTILE_POWER_CREEPS',120);
  w.setGlobal('LOOK_CREEPS','creep');
  w.setGlobal('STRUCTURE_WALL','constructedWall');
  const caps={spawn:2,tower:3,storage:1,extension:50,constructedWall:2500,rampart:2500};
  for(const [t,v] of Object.entries(caps)) w.constants.CONTROLLER_STRUCTURES[t]={7:v};
  Game.shard={name:'shard3'};Game.creeps={};Game.spawns={};
  Memory.expansion={tasks:{}};Memory.colonies={};
  const sites=[],actions=[];
  function make(t,x,y){
    return {structureType:t,my:!['road','constructedWall'].includes(t),pos:{x,y},store:{energy:900},hits:10000};
  }
  const donors=[w.target(0,{my:true}),w.target(1,{my:true})];
  for(const r of [home,...donors]){
    Object.assign(r,{energyAvailable:0,energyCapacityAvailable:0,structures:[],hostiles:[],memory:{},
      lookForAt:()=>[],getTerrain:()=>({get:(x,y)=>Number(terrain[50*y+x])}),
      find(k){return ({103:r.hostiles,107:r.structures,108:r.structures.filter(o=>o.my),
        111:r===home?sites:[],114:r===home?sites:[],112:r.structures.filter(o=>o.structureType==='spawn'),
        106:r.drops||[],105:r.sources||[]})[k]||[];},
      createConstructionSite(x,y,type){
        actions.push([type,x,y]);
        if(r.error)return r.error;
        sites.push(make(type,x,y));return 0;
      }});
    Object.assign(r.controller,{level:7,ticksToDowngrade:140315,pos:{x:17,y:37},progress:1997402,
      safeModeAvailable:1,activateSafeMode(){actions.push(['safe',r.name]);return 0;}});
  }
  home.structures=Object.entries(snapshot).flatMap(([t,ps])=>ps.map(p=>make(t,...p)));
  for(const r of donors){
    r.sources=[{pos:{x:25,y:25}}];r.getTerrain=()=>({get:()=>0});
    r.energyAvailable=r.energyCapacityAvailable=2300;
    r.storage={my:true,store:{energy:900000}};
    r.structures.push(make('tower',3,13),make('spawn',5,13));
    Memory.colonies[r.name]={spawnIntents:[],localSpawns:1};
    Game.spawns[r.name]={...w.spawn,name:r.name,room:r};
    for(let i=0;i<4;i++) Game.creeps[r.name+i]={room:r,ticksToLive:1200,
      memory:{home:r.name,colony:r.name,role:i<2?'colonyHarvester':'colonyUpgrader'},getActiveBodyparts:()=>1};
  }
  const tick=(n=1)=>{Game.time+=n;w.load('home.rescue').run();return Memory.expansion.stage04?.rescue;};
  const offer=(i=0)=>w.load('colony.manager').trySpawn(Game.spawns[donors[i].name]);
  return {w,home,Game,Memory,sites,donors,actions,make,tick,offer,caps};
}
function hostile(parts,distance,username=owner){
  return {owner:{username},pos:{getRangeTo:()=>distance},getActiveBodyparts:p=>parts[p]||0,
    body:Object.keys(parts).map(type=>({type,hits:100})),hits:5000,hitsMax:5000};
}
module.exports=function(){
  let count=0;
  function test(name,fn){fn();console.log('PASS '+name);count++;}
  function rebuildFixture() {
    const f=fixture();
    const {w,home,Game,tick,sites,make,donors}=f;
    const s=tick();
    home.structures.push(sites.shift());
    home.energyAvailable=home.energyCapacityAvailable=700;
    sites.push(make('extension',34,14));
    home.sources=[{id:'west',pos:{x:30,y:22},energy:2480},{id:'east',pos:{x:38,y:28},energy:1544}];
    for(let i=0;i<4;i++)Game.creeps[i]={name:String(i),room:home,memory:{role:'worker',home:home.name},
      pos:{x:31,y:18+i},getActiveBodyparts:()=>4,ticksToLive:800};
    const unit=name=>Game.creeps[name]={
      name,room:home,memory:{role:'homeRescuer',convoy:true,home:home.name,donor:donors[0].name,working:true},
      pos:{x:34,y:17,getRangeTo(p){p=p.pos||p;return Math.max(Math.abs(this.x-p.x),Math.abs(this.y-p.y));},
        findPathTo(p){return this.blocked?[]:[p];}},
      store:{energy:0,getFreeCapacity(){return 400-this.energy;}},
      ticksToLive:1102,getActiveBodyparts:()=>4,
      moveTo(p){this.action=[p.x,p.y];return 0;},
      move(d){this.action=d;return 0;},
      pickup(d){this.action=d.id;return 0;},
      withdraw(o){this.action=o;return 0;},
      harvest(o){this.action=o.id;return 0;},
      build(o){this.action=o;return 0;},
    };
    const step=n=>{tick(n);assert(!s.unitError,JSON.stringify(s.unitError));};
    return {...f,unit,c:unit('rebuild-E22S37-85255562'),step};
  }
  test('v19 empty rebuild takes shared local slot, gathers to capacity and builds after reset',()=>{
    const {c,w,home,sites,step}=rebuildFixture();
    const rows=w.load('colony.work').sources(home);
    assert.deepEqual(Array.from(rows,r=>r.slots.length),[1,4]);
    step();assert.equal(c.memory.sourceId,'east');assert(!c.memory.working);
    Object.assign(c.pos,c.memory.sourceSlot);
    for(let i=0;i<50;i++){
      if(i===9)w.resetModules();
      step();assert.equal(c.action,'east');c.store.energy+=8;
    }
    step();assert.equal(c.action,sites[0]);assert(!c.memory.harvestSlotUntil);
    c.store.energy=0;step();assert.equal(c.action,'east');
    c.store.energy=8;home.sources[1].energy=100;
    step();assert.equal(c.action,sites[0]);assert(!c.memory.returnUntil);
  });
  test('rebuild respects worker leases, peer assignments and short-lived blockage',()=>{
    const {c,unit,Game,w,home,step}=rebuildFixture();
    const b=unit('other'),slots=w.load('colony.work').sources(home)[1].slots;
    Game.creeps[0].pos=slots[0];
    Object.assign(Game.creeps[1].memory,{sourceId:'east',sourceSlot:slots[1],harvestSlotUntil:Game.time+12});
    c.pos.blocked=true;step();assert(!c.memory.returnUntil);assert(!c.memory.harvestSlotUntil);
    c.pos.blocked=false;step(3);
    assert.deepEqual(new Set([c.memory.sourceSlot.x+','+c.memory.sourceSlot.y,b.memory.sourceSlot.x+','+b.memory.sourceSlot.y]),
      new Set(Array.from(slots.slice(2),p=>p.x+','+p.y)));
  });
  test('rebuild uses drops once, then spare home stock before requesting a remote trip',()=>{
    const {c,home,unit,step}=rebuildFixture();
    home.drops=[{id:'pile',resourceType:'energy',amount:150,pos:{x:34,y:18}}];
    home.sources[1].energy=0;
    home.storage={my:true,store:{energy:32000}};
    const b=unit('other');step();
    assert.equal(c.action,'pile');assert.equal(b.action,home.storage);
    assert(!b.memory.returnUntil);
  });
  test('rebuild skips depleted or blocked stations and commits to one safe return through reset',()=>{
    const {c,home,w,donors,step}=rebuildFixture();
    home.sources[1].energy=0;
    home.storage={my:true,store:{energy:30000}};
    step();step(3);assert(!c.memory.returnUntil);
    step(3);assert.deepEqual(c.action,[30,49]);
    home.sources[1].energy=3000;w.resetModules();step();assert.deepEqual(c.action,[30,49]);
    donors[0].storage.store.energy=200000;step();assert(!c.memory.returnUntil);
    assert.equal(c.memory.sourceId,'east');
    assert(c.memory.convoy);
  });
  test('low TTL or unsafe donor keeps rebuild local even after persistent no path',()=>{
    for(const mode of ['ttl','threat','reserve','paused']){
      const {c,donors,Memory,step}=rebuildFixture();
      c.pos.blocked=true;
      if(mode==='ttl')c.ticksToLive=85;
      if(mode==='threat')donors[0].hostiles=[hostile({attack:1},1)];
      if(mode==='reserve')donors[0].storage.store.energy=199999;
      if(mode==='paused')Memory.expansion.tasks['E22S36:E22S37']={paused:true};
      step();step(3);step(3);assert.equal(c.memory.lastAction.code,'LOCAL_SUPPLY_WAIT');
      c.pos.blocked=false;step(5);assert.equal(c.memory.sourceId,'east');
      assert(!c.memory.returnUntil);
    }
  });
  test('E37 funds two rebuild shuttles even after emergency cap, returns via south gate',()=>{
    const {w,home,Game,donors,tick,offer,sites,actions,make}=fixture();
    const s=tick();
    home.structures.push(sites.shift());
    home.energyAvailable=home.energyCapacityAvailable=600;
    sites.push(make('extension',39,13));
    s.launches=9;
    for(let i=0;i<10;i++)Game.creeps[i]={room:home,memory:{role:'worker',home:home.name},
      getActiveBodyparts:()=>4,ticksToLive:800};
    tick(200);offer(1);assert.equal(w.calls.length,0);
    donors[0].storage.store.energy=199999;offer();assert.equal(w.calls.length,0);
    donors[0].storage.store.energy=898586;offer();offer();
    assert.equal(w.calls.length,1);
    const {name,body,options}=w.calls[0];
    assert.equal(body.reduce((v,p)=>v+w.constants.BODYPART_COST[p],0),1200);
    assert(options.memory.convoy);
    assert.deepEqual(['work','carry','move'].map(part=>body.filter(p=>p===part).length),[4,8,8]);
    const c=Game.creeps[name]={name,memory:options.memory,ticksToLive:1400,room:donors[0],
      pos:{x:8,y:18},store:{energy:0,getFreeCapacity(){return 400-this.energy;}},
      getActiveBodyparts:()=>4,withdraw(o){assert.equal(o,donors[0].storage);actions.push('withdraw');return 0;},
      move(d){actions.push(d);return 0;},moveTo(p){actions.push([p.x,p.y]);return 0;},
      build(o){assert.equal(o,sites[0]);actions.push('build');return 0;}};
    tick();assert.equal(actions.at(-1),'withdraw');
    c.store.energy=400;tick();assert.deepEqual(actions.at(-1),[29,0]);
    c.room=home;c.pos.y=49;tick();assert.equal(actions.at(-1),1);
    c.pos.y=25;w.resetModules();tick();assert.equal(actions.at(-1),'build');
    c.store.energy=0;tick();tick(3);tick(3);assert.deepEqual(actions.at(-1),[30,49]);
    c.pos.y=49;tick();assert.equal(actions.at(-1),5);
    c.room=donors[0];c.pos.y=0;tick();assert.equal(actions.at(-1),5);
    c.pos.y=4;tick(120);offer();assert.equal(s.tripsStarted,2);
    Game.creeps.second={...c,name:'second',memory:{...c.memory},spawning:true};
    tick(120);offer();assert.equal(s.need,false);assert.equal(w.calls.length,2);
    delete Game.creeps.second;s.tripsStarted=6;tick();offer();assert.equal(w.calls.length,2);
    assert(!s.unitError,JSON.stringify(s.unitError));
  });
  test('E38 storage sprint respects reserve, defense, CPU and RCL, supplies control directly',()=>{
    const {w,Game,donors,offer,make}=fixture();
    const r=donors[1];r.controller.level=6;
    const rush=w.load('colony.rush');
    offer(1);assert.equal(w.calls.length,0);
    r.structures.push(make('tower',22,22));
    r.energyAvailable=1500;offer(1);assert.equal(w.calls.length,0);
    r.energyAvailable=2300;offer(1);assert.equal(w.calls[0].options.memory.role,'colonyUpgrader');
    const c=Game.creeps.E22S382, acts=[];
    Object.assign(c,{pos:{x:23,y:20},store:{energy:0,getFreeCapacity(){return 250-this.energy;}},
      withdraw(o){assert.equal(o,r.storage);acts.push('take');return 0;},
      upgradeController(o){assert.equal(o,r.controller);acts.push('upgrade');return 0;}});
    const worker=w.load('colony.worker');
    worker.run(c);c.store.energy=250;worker.run(c);assert.deepEqual(acts,['take','upgrade']);
    r.hostiles=[{}];assert(!rush.active(r));r.hostiles=[];
    Game.cpu.bucket=2000;assert(!rush.active(r));Game.cpu.bucket=10000;
    r.storage.store.energy=249999;assert(!rush.active(r));r.storage.store.energy=986045;
    assert(rush.active(r));r.controller.level=7;assert(!rush.active(r));
  });
  test('disaster replay: approved spawn, single donor and controller before build after reset',()=>{
    const {w,home,Game,sites,donors,actions,tick,offer}=fixture();
    const s=tick();assert.deepEqual(actions,[['spawn',30,35]]);
    offer();offer(1);assert.equal(w.calls.length,1);
    const {name,body,options}=w.calls[0];assert.equal(options.memory.role,'homeRescuer');
    assert.equal(body.reduce((v,p)=>v+w.constants.BODYPART_COST[p],0),800);
    const c=Game.creeps[name]={name,memory:options.memory,ticksToLive:1450,room:donors[0],
      pos:{x:8,y:18},store:{energy:0,getFreeCapacity(){return 200-this.energy;}},
      getActiveBodyparts:()=>4,withdraw(){actions.push('withdraw');return 0;},
      move(d){actions.push(d);return 0;},moveTo(p){actions.push([p.x,p.y]);return 0;},
      build(){actions.push('build');return 0;},upgradeController(){actions.push('upgrade');return 0;}};
    tick();assert.equal(actions.at(-1),'withdraw');
    c.store.energy=200;tick();assert([29,30].includes(actions.at(-1)[0]));
    c.room=home;c.pos.y=49;tick();assert.equal(actions.at(-1),1);
    c.pos.y=38;w.resetModules();tick();assert.equal(actions.at(-1),'upgrade');
    home.controller.progress+=4;
    for(let j=0;j<7;j++) tick();
    assert.equal(actions.at(-1),'build');assert(s.confirmedUpgrade);
    assert.equal(sites.length,1);assert.equal(s.launches,1);
  });
  test('support yields to local production, reserves, threat, backoff, cap and stop',()=>{
    const {w,Game,Memory,donors,tick,offer}=fixture();
    const s=tick();
    donors[0].energyAvailable=1200;offer();offer(1);assert.equal(w.calls.length,0);
    donors[0].energyAvailable=2300;donors[0].storage.store.energy=40000;offer();
    donors[0].storage.store.energy=900000;donors[0].hostiles=[hostile({attack:1},2)];offer();
    assert.equal(w.calls.length,0);
    donors[0].hostiles=[];tick(160);offer(1);assert.equal(w.calls[0].options.memory.donor,'E22S38');
    tick(10);offer();assert.equal(w.calls.length,1);
    tick(110);s.launches=9;offer();assert.equal(w.calls.length,1);
    delete Game.creeps.E22S370;offer();assert.equal(w.calls[1].options.memory.role,'colonyHarvester');
    Memory.expansion.emergencyStop=true;tick(150);offer(1);assert.equal(w.calls.length,2);
  });
  test('replay actual terrain from tick 85240131 through staged recovery without demolition',()=>{
    const {w,home,Game,sites,actions,tick,caps}=fixture();
    const s=tick();
    for(let i=0;i<5;i++)Game.creeps[i]={room:home,memory:{role:'worker',home:home.name},
      getActiveBodyparts:()=>3,ticksToLive:800};
    home.controller.progress++;
    for(let i=0;i<90 && s.active;i++){
      const site=sites.shift();assert(site,JSON.stringify(s));
      assert(w.load('home.construction').allowBuild(home,site));
      assert(!home.structures.some(o=>o.pos.x===site.pos.x && o.pos.y===site.pos.y && site.structureType!=='rampart'));
      home.structures.push(site);
      if(site.structureType==='storage')home.storage=site;
      home.energyAvailable=home.energyCapacityAvailable=home.find(112).length*300+
        home.structures.filter(o=>o.structureType==='extension').length*100;
      tick(10);
    }
    assert.equal(s.reason,'RECOVERED');assert.equal(s.active,false);
    for(const t of ['spawn','tower','extension','storage']) {
      const built=home.structures.filter(o=>o.structureType===t);
      assert.equal(built.length,caps[t]);
      for(const o of built)assert(bp[t].some(([x,y])=>o.pos.x===x&&o.pos.y===y));
    }
    assert.equal(actions.filter(a=>a[0]==='constructedWall').length,2);
    assert.equal(actions.filter(a=>a[0]==='rampart').length,6);
  });
  test('no action without ownership or CPU, bounded construction errors',()=>{
    const {home,Game,tick,actions}=fixture();
    home.controller.my=false;tick();home.controller.my=true;Game.cpu.bucket=0;tick();
    assert(!actions.length);Game.cpu.bucket=10000;home.error=-7;
    for(let i=0;i<14;i++)tick(100);
    assert.equal(actions.length,8);
  });
  test('automatic safe mode in each base, ignores scouts, NPC and distant transit',()=>{
    for(let i=0;i<3;i++){
      const {w,home,donors,actions,Game}=fixture();
      const r=[home,...donors][i], check=w.load('defense.alert').check;
      for(const enemy of [hostile({move:1},1),hostile({work:25},1,'Invader'),hostile({work:25},10)]) {
        r.hostiles=[enemy];check();assert(!actions.length);
      }
      r.structures.push({structureType:'constructedWall',hits:10401});
      r.hostiles=[hostile({work:25},2),hostile({heal:25},3)];
      check();Game.time++;check();assert.deepEqual(actions,[['safe',r.name]]);
    }
  });
  test('one activation across simultaneous assaults, respects cooldown, stock and global stop',()=>{
    const {w,home,donors,actions,Game,Memory}=fixture();
    const check=w.load('defense.alert').check;
    for(const r of [home,...donors])r.hostiles=[hostile({claim:1},2)];
    Memory.expansion.emergencyStop=true;check();Memory.expansion.emergencyStop=false;
    home.controller.safeMode=100;check();assert(!actions.length);delete home.controller.safeMode;
    Game.time+=20;home.controller.safeModeCooldown=1;donors[0].controller.safeModeAvailable=0;check();
    assert.deepEqual(actions,[['safe','E22S38']]);
  });
  test('focus boosted assault healer, prioritize tower refill over normal deliveries',()=>{
    const {w,donors}=fixture(),d=w.load('defense.alert'),room=donors[0];
    const healer=hostile({heal:25},3);
    room.hostiles=[hostile({work:25},1),healer];
    assert.equal(d.focus(room.hostiles,[{pos:{getRangeTo:()=>2}}]),healer);
    const tower=room.structures[0];tower.store.energy=100;
    let target;
    assert(d.refuel({room,store:{energy:50},getActiveBodyparts:()=>1,transfer(o){target=o;return 0;}}));
    assert.equal(target,tower);
  });
  test('restore only one E37 tower at the RCL8 tile after local service and reserve checks',()=>{
    const {w,donors,Game,Memory,actions,make,sites}=fixture(),room=donors[0];
    room.controller.level=6;
    w.constants.CONTROLLER_STRUCTURES.tower[6]=2;
    const colony=Memory.colonies[room.name];
    colony.counts={colonyHarvester:2,colonyUpgrader:1};
    const find=room.find;
    room.find=k=>[111,114].includes(k)?sites:find(k);
    const plan=()=>{Game.time+=1000;w.load('colony.planner').run(room,colony);};
    plan();
    colony.counts.colonyUpgrader=2;room.storage.store.energy=49999;plan();
    room.storage.store.energy=900000;room.energyAvailable=1500;plan();
    room.energyAvailable=2300;Memory.expansion.stage04Paused=true;plan();
    Memory.expansion.stage04Paused=false;room.structures.push(make('road',12,17));plan();
    room.structures.pop();assert.deepEqual(actions,[]);
    plan();plan();assert.deepEqual(actions,[['tower',12,17]]);
    room.structures.push(sites.pop());plan();assert.equal(actions.length,1);
  });
  return count;
};
