const assert=require('assert/strict');
const crypto=require('crypto');
const setup=require('./blueprint.world');
const live=require('./e38.live.json');
const {target}=require('../code/e38.blueprint');
const {terrain}=require('./defense.terrain.json').E22S38;

module.exports=function() {
  assert.equal(crypto.createHash('sha256').update(JSON.stringify(target)).digest('hex'),live.targetHash);
  const {w,room,tick,log,state,count,complete,update}=setup(1);
  room.controller.level=6;
  tick(); tick(); assert.equal(log.length,0);
  room.controller.level=7;
  w.Memory.expansion.e22s38Blueprint=false;
  assert.equal(tick(),'PAUSED');
  w.Memory.expansion.e22s38Blueprint=true;
  room.hostiles.push({}); assert.equal(tick(),'UNSAFE_ROOM');room.hostiles=[];
  room.counter={eventLogStatus:'missing'};tick();tick();delete room.counter;
  room.energyAvailable=100; tick();update();
  w.Game.cpu.limit=20;
  w.Game.cpu.getUsed=()=>15;
  tick();assert(!log.length);
  let calls=0;
  w.Game.cpu.getUsed=()=>++calls<12 ? 8:10;
  tick();assert.equal(state.reason,'CPU_WAIT');assert(!log.length);
  w.Game.cpu.getUsed=()=>8;
  tick();assert.deepEqual(log[0],['create','spawn',32,35]);
  room.sites=[{structureType:'spawn',pos:{x:32,y:35},my:true}];
  w.resetModules();tick();tick();assert.equal(log.length,1);room.sites=[];
  complete(log[0]);
  console.log('PASS E22S38 RCL6 hold, independent pause, CPU preemption, health and existing site');
  let last=1, drain=false, reset=false;
  for (const level of [7,8]) {
    room.controller.level=level;
    update();
    w.Game.time+=100;
    for(let i=0;i<1500;i++) {
      const reason=tick();
      if (reason==='AT_LEVEL_TARGET') break;
      if (reason==='DRAIN_STORAGE') {
        assert(!drain && room.storage.store.energy>0);
        assert.equal(w.load('colony.construction').buffer(room),room.terminal);
        drain=true;
        room.storage.store.energy=0;
        w.Game.time+=100;
        assert.equal(tick(),'VERIFY_ECONOMY');
        assert.equal(tick(),'TERMINAL_RESERVE');
        room.terminal.store.energy=40000;
        continue;
      }
      assert(['CONFIRMED','OBSERVING_INTENT','RETIRING','SITE_REQUESTED','VERIFY_ECONOMY','PATH_BLOCKED'].includes(reason),
        JSON.stringify({reason,next:state.next,last:log.slice(-3)}));
      if (last===log.length) continue;
      assert.equal(log.length,++last);
      const action=log[last-1];
      if (action[0]==='destroy') {
        assert.equal(level,8);
        assert(count('spawn')===3 && count('extension')===60 && count('tower')===6);
        if (!reset) { w.resetModules();reset=true; }
      }
      complete(action);
      assert(count('spawn')>=1 && count('extension')>=40 && count('tower')>=2);
    }
    assert.equal(state.reason,'AT_LEVEL_TARGET',JSON.stringify({reason:state.reason,next:state.next,last:log.slice(-3)}));
    assert.equal(state.matched,state.goal);
    if (level===7) {
      assert.equal(count('spawn'),2);assert.equal(count('extension'),50);assert.equal(count('tower'),3);
      assert.equal(count('link'),4);assert.equal(room.storage.pos.x,22);
      console.log('PASS E22S38 RCL7 additions only',last);
    }
  }
  const actual=room.structures.filter(o=>o.structureType!=='terminalNode').map(o=>[o.structureType,o.pos.x,o.pos.y].join('/')).sort();
  const expected=Object.entries(target).flatMap(([t,ps])=>ps.map(p=>[t,...p].join('/'))).sort();
  assert.deepEqual(actual,expected);
  assert.equal(actual.length,312);
  assert.equal(log.filter(a=>a[0]==='destroy').length,90);
  assert.equal(log.length,357);
  assert(drain && reset && !state.drain);
  console.log('PASS E22S38 RCL8 exact replay, gate changes, single replacements, drain and reset');
  {
    const {w,room,tick,log,state}=setup(1);
    const raw=Uint8Array.from(terrain,Number);
    room.getTerrain=()=>({get:(x,y)=>raw[y*50+x],getRawBuffer:()=>raw});
    raw[30*50+11]=1;
    tick();tick();assert.equal(state.reason,'PATH_BLOCKED');assert(!log.length);
    raw[30*50+11]=0;
    w.Game.time+=25;tick();tick();
    assert.equal(log.length,1);
    console.log('PASS E22S38 mining station obstruction and recovery with raw terrain');
  }
  {
    const {w,room,asset,state}=setup(1);
    const worker=w.load('colony.worker');
    const c=w.Game.creeps.worker0;
    const gate=asset('rampart',32,35);
    gate.hits=500;
    room.structures.push(gate);
    room.storage.store.energy=50000;
    let repaired;
    Object.assign(c,{pos:{x:31,y:35,getRangeTo:()=>1,findClosestByPath:list=>list[0]},
      store:{energy:250,getFreeCapacity:()=>0},repair(o){repaired=o;return 0;},transfer(){return 0;}});
    state.reason='FORTIFY_FIRST';
    state.job={type:'rampart',to:[32,35]};
    worker.run(c);
    assert.equal(repaired,gate);
    gate.hits=10000;
    repaired=null;
    w.Game.time++;
    worker.run(c);
    assert.notEqual(repaired,gate);
    assert(w.load('room.maintenance').towerTarget(room,gate));
    console.log('PASS E22S38 fortification handoff without a surviving builder');
  }
  {
    const {w,room,tick,state,log}=setup(1);
    const raw=Uint8Array.from(terrain,Number);
    raw[20*50]=1; // one west exit
    room.getTerrain=()=>({get:(x,y)=>raw[y*50+x],getRawBuffer:()=>raw});
    tick();tick();assert.equal(state.reason,'PATH_BLOCKED');
    w.Game.time+=25;
    room.controller.level=8;
    room.controller.ticksToDowngrade=100;
    assert.equal(tick(),'UNSAFE_ROOM');
    room.controller.ticksToDowngrade=150000;
    state.job={type:'spawn',to:[33,36],level:8};
    room.controller.level=7;
    assert.equal(tick(),'RCL8_WAIT');
    assert(!log.length);
    console.log('PASS E22S38 refuses a lost exit and suspends RCL8 work on downgrade');
  }
  {
    const {w,room,asset,update,tick,log}=setup(1);
    room.controller.level=8;
    room.structures=Object.entries(target).flatMap(([t,ps])=>ps.map(p=>asset(t,...p)));
    const old=asset('spawn',20,22);
    room.structures=room.structures.filter(o=>o.structureType!=='spawn'||o.pos.x!==33);
    room.structures.push(old);
    update();
    old.spawning={};tick();assert.equal(tick(),'SPAWN_BUSY');
    delete old.spawning;
    room.energyAvailable--;assert.equal(tick(),'REFILL_FIRST');update();
    w.Memory.colonies={E22S38:{spawnIntents:[{tick:w.Game.time+5}]}};
    assert.equal(tick(),'SPAWN_BUSY');
    w.Memory.expansion.tasks['E22S36:E22S38']={paused:true};
    assert.equal(tick(),'PAUSED');
    assert(!log.length);
    console.log('PASS E22S38 refuses retirement during spawning, refill and room pause');
  }
  return 7;
};
