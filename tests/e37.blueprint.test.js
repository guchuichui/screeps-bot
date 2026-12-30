const assert = require('assert/strict');
const crypto = require('crypto');
const {world} = require('./world');
const live = require('./e37.live.json');
const {target,retire} = require('../code/e37.blueprint');
const {terrain} = require('./defense.terrain.json').E22S37;
const caps = {spawn:[2,3],extension:[50,60],tower:[3,6],link:[4,6],storage:[1,1],terminal:[1,1],
  lab:[6,10],factory:[1,1],constructedWall:[2500,2500],rampart:[2500,2500],road:[2500,2500],
  powerSpawn:[0,1],nuker:[0,1]};
function setup() {
  const w=world({autoBootstrap:true,autoBuildSpawn:true,e22s37Growth:true});
  const {Game,Memory}=w;
  Game.shard={name:'shard3'};
  Game.time=102;
  w.setGlobal('STRUCTURE_LINK','link');
  w.setGlobal('STRUCTURE_WALL','constructedWall');
  w.setGlobal('FIND_HOSTILE_POWER_CREEPS',120);
  w.setGlobal('LOOK_CREEPS','creep');
  for(const [t,[a,b]] of Object.entries(caps)) w.constants.CONTROLLER_STRUCTURES[t]={7:a,8:b};
  const pos=(x,y)=>({x,y,roomName:'E22S37'});
  const room=w.target(0,{level:7,ticksToDowngrade:150000,my:true,pos:pos(15,6)});
  const log=[];
  let id=1;
  function asset(type,x,y) {
    const capacity=({tower:1000,spawn:300,extension:100,storage:1000000,terminal:300000})[type]||0;
    return {id:String(id++),structureType:type,pos:pos(x,y),my:!['road','constructedWall'].includes(type),
      hits:10000,hitsMax:100000,store:{energy:type==='terminal'?0:capacity,getCapacity(){return capacity;},
        getFreeCapacity(){return capacity-this.energy;},getUsedCapacity(){return this.energy;}},
      destroy(){log.push(['destroy',type,x,y]);return 0;}};
  }
  Object.assign(room,{getTerrain:()=>({get:(x,y)=>Number(terrain[y*50+x])}),
    structures:Object.entries(live.structures).flatMap(([t,ps])=>ps.map(p=>asset(t,...p))),
    lookForAt:()=>[],createConstructionSite(x,y,type){log.push(['create',type,x,y]);return room.error||0;},
    find(k){return ({103:this.hostiles,105:[{pos:pos(12,30)}],107:this.structures,108:this.structures.filter(o=>o.my),
      111:this.sites,112:this.structures.filter(o=>o.structureType==='spawn'),114:this.sites,116:[{pos:pos(36,27)}]})[k]||[];}});
  const count=t=>room.structures.filter(o=>o.structureType===t).length;
  function update(){
    room.storage=room.structures.find(o=>o.structureType==='storage');
    room.terminal=room.structures.find(o=>o.structureType==='terminal');
    room.energyAvailable=room.energyCapacityAvailable=count('spawn')*300+count('extension')*100;
  }
  update();
  Game.getObjectById=id=>room.structures.find(o=>o.id===id);
  for(let i=0;i<4;i++) Object.assign(Game.creeps['worker'+i],{room,
    memory:{home:room.name,colony:room.name,role:i<2?'colonyHarvester':'colonyUpgrader'}});
  const state={};
  Memory.expansion={tasks:{},stage04:{home:{},rooms:{E22S37:{blueprint:state}}},telemetryCounters:{rooms:{}}};
  const tick=()=>{
    Game.time+=5;
    Memory.expansion.telemetryCounters.rooms.E22S37={epoch:'live',eventLogStatus:'covered',
      lastEventTick:Game.time-1,ownedHarvestAmountEvents:Game.time,energyMovementEventAmount:Game.time,
      upgradeControlPointEvents:Game.time,...room.counter};
    w.load('stage04.autonomy').run();
    assert.equal(state.lastError?.reason,room.expectedError,JSON.stringify(state.lastError));
    return state.reason;
  };
  function complete([action,t,x,y]){
    if (action==='destroy') {
      assert(retire[t].some(p=>p[0]===x&&p[1]===y));
      room.structures=room.structures.filter(o=>!(o.pos.x===x&&o.pos.y===y&&o.structureType===t));
    } else {
      assert(target[t].some(p=>p[0]===x&&p[1]===y));
      assert(count(t)<caps[t][room.controller.level-7]);
      room.structures.push(asset(t,x,y));
    }
    update();
  }
  return {w,room,tick,log,complete,state,count,asset};
}

module.exports=function() {
  assert.equal(crypto.createHash('sha256').update(JSON.stringify(target)).digest('hex'),live.targetHash);
  const {w,room,tick,log,complete,state,count}=setup();
  room.controller.level=6;
  tick();tick();assert.equal(log.length,0);
  room.controller.level=7;
  room.hostiles.push({}); assert.equal(tick(),'UNSAFE_ROOM');room.hostiles=[];
  w.Memory.expansion.e22s37Blueprint=false;assert.equal(tick(),'PAUSED');
  w.Memory.expansion.e22s37Blueprint=true;
  room.counter={eventLogStatus:'missing'};tick();tick();delete room.counter;
  room.energyAvailable=100;tick();room.energyAvailable=room.energyCapacityAvailable;
  w.Game.cpu.bucket=0;tick();w.Game.cpu.bucket=10000;
  assert.equal(log.length,0);
  tick();tick();
  assert.deepEqual(log[0],['create','spawn',5,12]);
  room.sites=[{structureType:'spawn',pos:{x:5,y:12},my:true}];
  w.resetModules();tick();tick();assert.equal(log.length,1);room.sites=[];
  complete(log[0]);
  let last=1, first=true, drain=false,rerouted=false;
  for(const level of [7,8]) {
    room.controller.level=level;
    for(let i=0;i<1400;i++) {
      const reason=tick();
      if (reason==='PATH_BLOCKED') rerouted=true;
      if (reason==='AT_LEVEL_TARGET') break;
      if (reason==='DRAIN_STORAGE') {
        assert(!drain);drain=true;
        assert.equal(w.load('e37.construction').buffer(room),room.terminal);
        room.storage.store.energy=0;
        w.Game.time+=100;
        assert.equal(tick(),'VERIFY_ECONOMY');
        assert.equal(tick(),'TERMINAL_RESERVE');
        room.terminal.store.energy=40000;
        continue;
      }
      assert(['CONFIRMED','OBSERVING_INTENT','RETIRING','SITE_REQUESTED','PATH_BLOCKED'].includes(reason),
        JSON.stringify({reason,next:state.next,last:log.slice(-3)}));
      if (last===log.length) continue;
      assert.equal(log.length,++last);
      const action=log[last-1];
      if (action[0]==='destroy' && first) {
        first=false;assert.equal(count('spawn'),2);assert.equal(count('extension'),50);assert.equal(count('tower'),3);
        w.resetModules();
      }
      complete(action);
      assert(count('spawn')>=1 && count('extension')>=40 && count('tower')>=2);
    }
    assert.equal(state.reason,'AT_LEVEL_TARGET',JSON.stringify({reason:state.reason,next:state.next,last:log.slice(-3)}));
    assert.equal(state.matched,level===7?281:301);
  }
  assert(drain && rerouted);assert.equal(state.drain,undefined);
  assert.equal(log.filter(a=>a[0]==='destroy').length,47);
  assert.equal(log.length,243);
  console.log('PASS E22S37 RCL6 hold, threat/CPU/energy gates, reset, 7/8 replay and Storage reserve');
  {
    const {room,w,log,tick,state}=setup();
    room.error=-7;
    for(let i=0;i<150;i++) tick();
    assert.equal(log.length,4);
    assert.equal(state.reason,'RETRY_LIMIT');
    assert(!w.load('e37.construction').managed({...room,name:'E22S38'}));
    assert(!w.load('e37.construction').managed(w.home));
    w.Game.shard.name='shard2';
    assert(!w.load('e37.construction').managed(room));
    console.log('PASS E22S37 limits rejected intents and isolates other rooms and shards');
  }
  {
    const {w,room,tick,log,asset}=setup();
    room.structures=Object.entries(target).flatMap(([t,ps])=>ps.slice(0,caps[t][0]).map(p=>asset(t,...p)));
    const spare=room.structures.find(o=>o.structureType==='spawn' && o.pos.x===13);
    room.structures=room.structures.filter(o=>o!==spare);
    const old=asset('spawn',5,13);
    room.structures.push(old);
    room.structures=room.structures.filter(o=>o.structureType!=='extension'||o.pos.x!==5||o.pos.y!==13);
    room.structures.push(asset('extension',8,24));
    room.storage=room.structures.find(o=>o.structureType==='storage');
    room.energyAvailable=room.energyCapacityAvailable=5600;
    old.spawning={};tick();assert.equal(tick(),'SPAWN_BUSY');
    delete old.spawning;
    w.Memory.colonies={E22S37:{spawnIntents:[{tick:w.Game.time+5}]}};
    assert.equal(tick(),'SPAWN_BUSY');
    room.energyAvailable--;assert.equal(tick(),'REFILL_FIRST');room.energyAvailable++;
    old.my=false;assert.equal(tick(),'UNSAFE_RETIREMENT');old.my=true;
    w.Game.creeps.worker0.ticksToLive=10;assert.equal(tick(),'VERIFY_ECONOMY');
    assert.equal(log.length,0);
    w.Game.creeps.worker0.ticksToLive=1000;tick();assert.equal(tick(),'RETIRING');
    w.resetModules();for(let i=0;i<20;i++){
      if(i===4) room.expectedError='INTENT_NOT_OBSERVED';
      tick();
    }
    assert.equal(tick(),'RETIRE_NOT_CONFIRMED');
    assert.deepEqual(log,[['destroy','spawn',5,13]]);
    console.log('PASS E22S37 protects production and locks an unconfirmed retirement');
  }
  {
    const {w,room,asset,state}=setup();
    const worker=w.load('colony.worker');
    const actions=[];
    room.terminal=asset('terminal',12,20);
    const c=w.Game.creeps.worker0;
    Object.assign(c,{pos:{x:10,y:21,findClosestByPath:list=>list[0]},store:{energy:250,getFreeCapacity(){return 250-this.energy;}},
      transfer(o){actions.push(o);return 0;},withdraw(o){actions.push(o);return 0;},upgradeController(){return 0;}});
    room.storage.store.energy=50000;
    worker.run(c);assert.equal(actions.pop(),room.storage);
    state.drain=true;
    worker.run(c);assert.equal(actions.pop(),room.terminal);
    c.store.energy=0;c.memory.role='colonyUpgrader';
    worker.run(c);assert.equal(actions.pop(),room.storage);
    room.storage=undefined;room.terminal.store.energy=50000;
    worker.run(c);assert.equal(actions.pop(),room.terminal);
    console.log('PASS E22S37 deposits into Terminal and consumes old Storage before the rebuild');
  }
  return 4;
};
