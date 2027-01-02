const assert = require('assert/strict');
const crypto = require('crypto');
const {world} = require('./world');
const live = require('./home.live.json');
const target = require('../code/home.blueprint');

function setup() {
  const w = world({homeBlueprint:true,homePlanB:true,towerRoads:true});
  w.Game.shard = {name:'shard3'};
  const room=w.home;
  w.setGlobal('STRUCTURE_LINK','link');
  w.setGlobal('STRUCTURE_WALL','constructedWall');
  w.setGlobal('FIND_HOSTILE_POWER_CREEPS',120);
  w.setGlobal('LOOK_CREEPS','creep');
  const caps = {spawn:[2,3],extension:[50,60],tower:[3,6],link:[4,6],storage:[1,1],terminal:[1,1],
    lab:[6,10],extractor:[1,1],factory:[1,1],constructedWall:[2500,2500],rampart:[2500,2500],
    road:[2500,2500],powerSpawn:[0,1],nuker:[0,1]};
  for(const [type,[seven,eight]] of Object.entries(caps))w.constants.CONTROLLER_STRUCTURES[type]={7:seven,8:eight};
  const pos=(x,y)=>({x,y,roomName:room.name,getRangeTo(o){return Math.max(Math.abs(o.pos.x-x),Math.abs(o.pos.y-y));},
    findClosestByRange:list=>list[0]});
  let id=0;
  const log=[];
  const asset=(type,x,y)=>({id:String(++id),structureType:type,pos:pos(x,y),my:!['road','constructedWall','terminalNode'].includes(type),
    cooldown:0,hits:10000,hitsMax:10000,store:{energy:type==='tower'?900:type==='extension'?100:0,
      getCapacity(){return type==='extension'?100:800;},
      getUsedCapacity(){return this.energy;},getFreeCapacity(){return this.getCapacity()-this.energy;}},
    destroy(){log.push(['destroy',type,x,y]);return 0;},
    repair(s){log.push(['repair',x,y,s.id]);return 0;},attack(){log.push(['attack']);},heal(){log.push(['heal']);}});
  w.Game.market={orders:{}};
  const sources=[{id:'west',pos:pos(30,22)},{id:'east',pos:pos(38,28)}];
  Object.assign(room,{controller:{my:true,level:7,ticksToDowngrade:150000,pos:pos(17,37)},energyAvailable:5600,
    energyCapacityAvailable:5600,memory:{},getTerrain:()=>({get:(x,y)=>Number(live.terrain[50*y+x])}),
    structures:Object.entries(live.structures).flatMap(([t,points])=>points.map(p=>asset(t,...p))),
    sites:[],lookForAt:()=>[],createConstructionSite(x,y,type){log.push(['create',type,x,y]);return room.error||0;},
    find(k,opt){
      const a=({103:this.hostiles,105:sources,107:this.structures,108:this.structures.filter(s=>s.my),111:this.sites,
        112:this.structures.filter(s=>s.my&&s.structureType==='spawn'),114:this.sites,116:[{pos:pos(41,3)}]})[k]||[];
      return opt?.filter?a.filter(opt.filter):a;
    }});
  room.storage=room.structures.find(s=>s.structureType==='storage');room.storage.store.energy=13666;
  const at=(x,y)=>room.structures.find(o=>o.pos.x===x&&o.pos.y===y);
  w.Game.getObjectById=id=>room.structures.find(o=>o.id===id);
  for(const c of Object.values(w.Game.creeps)){c.room=room;c.getActiveBodyparts=()=>5;}
  const links={};
  for(const o of room.structures.filter(o=>o.structureType==='link'))links[o.id]={verifiedSendEvents:o.pos.x===31?0:100};
  w.Memory.expansion={tasks:{},telemetryCounters:{links,spawnEvents:[]},
    stage04:{home:{plan:'B_REVISION_03'},rooms:{},defense:{E22S36:{reason:'ATTEMPTS_EXHAUSTED'}}}};
  const counters={};
  function tick(by=5){
    w.Game.time+=by;
    w.Memory.expansion.telemetryCounters.harvestActors=sources.slice(0,room.oneSource?1:2).map(s=>({
      sourceId:s.id,room:room.name,ownerConfirmed:true,tick:w.Game.time-1
    }));
    w.Memory.expansion.telemetryCounters.rooms={E22S36:{epoch:'fixture',eventLogStatus:'covered',
      lastEventTick:w.Game.time-1,ownedHarvestAmountEvents:w.Game.time*15,
      upgradeControlPointEvents:w.Game.time*3,economyRoleEvents:{worker:{deliveredEnergy:w.Game.time*10}},...counters}};
    w.load('stage04.autonomy').run();return w.Memory.expansion.stage04.home;
  }
  function complete([action,type,x,y]){
    if(action==='destroy')room.structures=room.structures.filter(o=>!(o.pos.x===x&&o.pos.y===y&&o.structureType===type));
    else room.structures.push(asset(type,x,y));
  }
  return {w,room,asset,at,log,tick,complete,counters};
}
module.exports=function(){
  let passed=0;
  function test(label,fn){fn();passed++;console.log('PASS '+label);}
  test('all 279 coordinates match the normalized user export and terrain',()=>{
    assert.equal(crypto.createHash('sha256').update(JSON.stringify(target)).digest('hex'),live.targetHash);
    const points=Object.entries(target).flatMap(([type,tiles])=>tiles.map(([x,y])=>{
      if(type!=='extractor')assert.notEqual(live.terrain[50*y+x],'1');
      return y*50+x;}));
    assert.equal(new Set(points).size,279);
    const {w,room,asset}=setup();
    room.structures=Object.entries(target).flatMap(([t,points])=>points.map(p=>asset(t,...p)));
    room.storage=room.structures.find(o=>o.structureType==='storage');
    const layout=w.load('stage04.layout');
    assert(layout.connected(layout.snapshot(room)));
  });
  test('RCL7 live room starts with a road and handles resets, existing sites and legacy planner isolation',()=>{
    const {w,room,asset,log,tick}=setup();const s=tick();
    assert.equal(s.reason,'SITE_REQUESTED');
    assert.deepEqual(log,[['create','road',28,32]]);
    assert(s.linksReady);assert.equal(s.progress.roads,6);
    room.sites.push({...asset('road',28,32),my:true});w.resetModules();tick();
    assert.equal(s.pending,undefined);assert.equal(s.reason,'SITE_WAIT');
    for(let i=0;i<30;i++){w.Game.time++;w.load('stage04.autonomy').run();}
    assert.equal(log.length,1);
  });
  test('pauses at low reserve, missing vision, threat, low CPU, low workforce or stopped flags',()=>{
    for(const change of [f=>f.room.energyAvailable=3500,f=>f.room.controller.my=false,f=>f.room.hostiles=[{}],
      f=>f.room.controller.ticksToDowngrade=500,f=>f.w.Game.cpu.bucket=0,f=>f.w.Game.creeps={},
      f=>f.w.Memory.expansion.stage04Paused=true,f=>f.w.Memory.expansion.emergencyStop=true,
      f=>f.w.Memory.expansion.autoRcl7=false,f=>f.w.config.homeConstructionHold=true]){
      const f=setup();change(f);f.tick();assert.equal(f.log.length,0);
    }
  });
  test('RCL7 completes compatible work with no production loss and two protected exits before closing old gate',()=>{
    const f=setup(),{w,room,log,tick,complete,at}=f;
    let idle=0;
    room.storage.store.energy=35000;
    for(const i of [6,7]) w.Game.creeps['worker'+i]={...w.Game.creeps.worker0,name:'worker'+i};
    const layout=w.load('stage04.layout'),initial=layout.component(layout.snapshot(room));
    const destroyed=[];
    for(let i=0;i<225;i++){
      const count=log.length,s=tick();
      assert(!s.lastError,JSON.stringify(s.lastError));
      if(count===log.length){if(++idle>6)break;continue}
      idle=0;assert.equal(log.length,count+1);
      const action=log.at(-1),[verb,t,x,y]=action;
      if(verb==='destroy'){
        destroyed.push([t,x,y]);
        if(t==='constructedWall'&&y===45)for(const col of [29,30])assert.equal(at(col,46).structureType,'rampart');
      } else {
        assert(target[t].some(p=>p[0]===x&&p[1]===y));
        if(t==='constructedWall'&&[20,21].includes(x))for(const a of [29,30])for(const b of [45,46])assert.equal(at(a,b).structureType,'rampart');
      }
      complete(action);
      assert(layout.connected(layout.snapshot(room),[],initial),JSON.stringify(action));
      if(i===24)w.resetModules();
    }
    assert.deepEqual(destroyed,[['constructedWall',29,46],['constructedWall',30,46],['constructedWall',29,45],['constructedWall',30,45],['link',31,18]]);
    assert.equal(at(15,38).structureType,'link');
    const home=w.Memory.expansion.stage04.home;
    assert.equal(home.progress.roads,110);assert.equal(w.Memory.expansion.stage04.defense.E22S36.built,49);
    assert.equal(room.find(112).length,2);assert.equal(room.structures.filter(o=>o.structureType==='extension').length,50);
    assert.equal(room.structures.filter(o=>o.structureType==='link').length,4);
    assert.equal(home.reason,'MIGRATION_RECOVERY');
    w.Memory.expansion.autoHomeMigration=false; // Isolate the additive RCL8 quota pass.
    room.controller.level=8;room.storage.store.energy=45000;
    const start=log.length;
    for(let i=0;i<50;i++){const l=log.length;tick();if(log.length>l)complete(log.at(-1));}
    assert(log.slice(start).every(a=>a[0]==='create'));
    assert.equal(room.find(112).length,3);
    assert.equal(room.structures.filter(o=>o.structureType==='extension').length,60);
    assert.equal(room.structures.filter(o=>o.structureType==='tower').length,6);
    assert.equal(room.structures.filter(o=>o.structureType==='lab').length,10);
    assert(layout.connected(layout.snapshot(room),[],initial));
  });
  test('bounded rejection and no demolition under load or weak gates',()=>{
    const f=setup();f.room.error=-7;
    for(let i=0;i<15;i++)f.tick(1000);
    assert(f.log.filter(a=>a[2]===28&&a[3]===32).length<=5);
    const g=setup();
    g.room.find(112)[0].spawning={};
    for(let i=0;i<24;i++){const l=g.log.length;g.tick();if(g.log.length>l)g.complete(g.log.at(-1));}
    assert(g.log.every(a=>a[0]!=='destroy'));
    g.at(33,9).hits=1;assert.equal(g.tick().reason,'REINFORCE');
  });
  test('three towers share damaged roads, keep 800 and switch to combat',()=>{
    const {w,room,at,log}=setup();const colony=w.load('starter.colony');
    w.Memory.expansion.autoBootstrap=false;
    const road=at(31,34);road.hits=100;
    colony.run();assert.deepEqual(log,[['repair',30,36,road.id]]);
    for(const o of room.structures)if(o.structureType==='tower')o.store.energy=809;
    colony.run();assert.equal(log.length,1);
    room.hostiles=[{pos:{x:42,y:24},getActiveBodyparts:()=>0}];colony.run();
    assert.equal(log.filter(a=>a[0]==='attack').length,3);
    assert.equal(log.filter(a=>a[0]==='repair').length,1);
  });
  test('low storage, worker turnover, duplicate sites and measured road maintenance',()=>{
    const f=setup(),{room,w,tick,log,asset}=f;
    const build=w.load('home.construction'), site=asset('road',28,32);site.my=true;
    room.storage.store.energy=9000;assert(!build.allowBuild(room,site));
    room.storage.store.energy=13000;room.find(112)[0].spawning={};assert(!build.allowBuild(room,site));
    room.find(112)[0].spawning=null;
    assert(build.allowBuild(room,site));assert(!build.allowBuild(room,asset('road',11,11)));
    const m=w.load('room.maintenance');
    function worker(name){
      return w.Game.creeps[name]={name,room,ticksToLive:500,memory:{role:'worker',home:room.name,working:true},
        store:{energy:100},pos:{x:29,y:32},getActiveBodyparts:()=>5,build:()=>0};
    }
    const a=worker('a'),b=worker('b');
    assert(m.buildOne(a,site));assert(!m.buildOne(b,site));delete w.Game.creeps.a;
    assert(m.buildOne(b,site));
    room.sites.push(site);tick();assert.equal(log.length,0);
    room.structures=[f.at(29,30)];room.structures[0].hits=1;
    b.repair=()=>{throw Error('road belongs to Tower');};
    assert.equal(m.run(b),false);
    assert(!build.roadDuty(w.target(0,{my:true,level:7})));
  });
  test('active or nonempty legacy Link cannot be removed, including after reset',()=>{
    for(const block of ['energy','active','retiring']){
      const {room,w,log,tick,at,complete}=setup();
      const old=at(31,18);
      if(block==='energy')old.store.energy=1;
      if(block==='active')w.Memory.expansion.telemetryCounters.links[old.id].verifiedSendEvents=3;
      if(block==='retiring')w.Game.creeps.worker0.ticksToLive=5;
      for(let i=0;i<45;i++){
        const l=log.length;tick();
        if(log.length>l)complete(log.at(-1));
        if(i===13)w.resetModules();
      }
      assert.equal(at(31,18),old);
      assert(log.every(a=>a[1]!=='link'));
    }
  });
  test('link routing preserves hub under production shortage and supplies the planned controller receiver',()=>{
    const {w,room,at,asset}=setup(),out=[];
    const sender=at(29,24),ctrl=asset('link',15,38);
    room.structures.push(ctrl);
    sender.store.energy=300;
    sender.transferEnergy=o=>{out.push(o.id);return 0;};
    const network=w.load('stage04.links');
    network.run(room,{});w.Game.time++;room.energyAvailable=200;
    network.run(room,{});
    assert.deepEqual(out,[ctrl.id,at(31,33).id]);
  });
  require('./home.migration.test')(setup,test);
  return passed;
};