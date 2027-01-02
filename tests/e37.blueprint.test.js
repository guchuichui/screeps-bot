const assert = require('assert/strict');
const crypto = require('crypto');
const setup = require('./blueprint.world');
const {caps} = setup;
const live = require('./e37.live.json');
const {target} = require('../code/e37.blueprint');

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
        assert.equal(w.load('colony.construction').buffer(room),room.terminal);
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
    assert(!w.load('colony.construction').managed({...room,name:'E22S39'}));
    assert(!w.load('colony.construction').managed(w.home));
    w.Game.shard.name='shard2';
    assert(!w.load('colony.construction').managed(room));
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
