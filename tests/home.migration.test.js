const assert = require('assert/strict');
const target = require('../code/home.blueprint');

module.exports = (setup,test) => {
  // Begin at the actual RCL7 counts, with only previously vacant roads paved.
  function prepared(first='link') {
    const f=setup(), {room,w,at,asset}=f;
    room.storage.store.energy=35000;
    for(const i of [6,7,8,9]) w.Game.creeps['worker'+i]={...w.Game.creeps.worker0,name:'worker'+i};
    const already = (type,from,to) => {
      const s=at(...from);
      assert.equal(s.structureType,type);
      room.structures.splice(room.structures.indexOf(s),1,asset(type,...to));
    };
    if(first!=='link') already('link',[31,18],[15,38]);
    if(['terminal','extension'].includes(first)){
      const labs=room.structures.filter(s=>s.structureType==='lab' && (s.pos.y!==39 || s.pos.x!==34));
      for(const s of labs) already('lab',[s.pos.x,s.pos.y],target.lab.find(p=>!at(...p)));
    }
    if(first==='extension') already('terminal',[32,33],[34,35]);
    for(const [x,y] of target.rampart) {
      const o=at(x,y);
      if(o) room.structures.splice(room.structures.indexOf(o),1,asset('rampart',x,y));
      else room.structures.push(asset('rampart',x,y));
    }
    for(const type of ['constructedWall','road']) for(const p of target[type])
      if(!at(...p)) room.structures.push(asset(type,...p));
    f.tick();
    assert.equal(f.log.length,0);
    return f;
  }
  function advance(f) {
    const n=f.log.length, s=f.tick();
    assert(!s.lastError,JSON.stringify(s.lastError));
    if(f.log.length>n) {
      assert.equal(f.log.length,n+1);
      const action=f.log.at(-1);
      f.complete(action);
      if(action[1]==='extension') {
        f.room.energyCapacityAvailable+=action[0]==='destroy'?-100:100;
        f.room.energyAvailable=f.room.energyCapacityAvailable;
      }
    }
    return s;
  }
  test('RCL7 replays the road pass and all batches on surveyed terrain without dropping below 49 extensions',()=>{
    const f=prepared(), {room,w,log}=f, layout=w.load('stage04.layout');
    const initial=layout.component(layout.snapshot(room));
    let last, min=50, held;
    for(let i=0;i<1800;i++){
      const n=log.length;
      last=advance(f);
      if(i%37===0)w.resetModules();
      if(last.reason==='MIGRATION_COMPLETE')break;
      if(n===log.length)continue;
      const [verb,type,x,y]=log.at(-1);
      const exts=room.structures.filter(o=>o.structureType==='extension').length;
      min=Math.min(min,exts);assert(exts>=49 && exts<=50);
      assert(room.energyCapacityAvailable>=5500);
      if(verb==='destroy'){
        assert(!held);
        assert(['extension','link','terminal','factory','lab'].includes(type));
        assert(!target[type].some(([a,b])=>a===x&&b===y));
        assert(target.road.every(p=>f.at(...p) || p[0]===x&&p[1]===y));
        held=type;
      }else{
        if(held){assert.equal(type,held);held=null;}
        assert(target[type].some(([a,b])=>a===x&&b===y));
      }
      assert(layout.connected(layout.snapshot(room),[],initial));
    }
    assert.equal(last.reason,'MIGRATION_COMPLETE',JSON.stringify([last.reason,last.migrationCheck,last.migration,log.slice(-4)]));
    assert.equal(min,49);assert.equal(last.migrated,27);assert.equal(last.progress.roads,134);
    assert.deepEqual(log.filter(a=>a[0]==='destroy').map(a=>a[1]),
      ['link',...Array(5).fill('lab'),'terminal',...Array(19).fill('extension'),'factory']);
    assert.equal(f.at(32,35).structureType,'factory');
    console.log('MIGRATION simulation',JSON.stringify({moved:last.migrated,roads:last.progress.roads,minExtensions:min}));
  });
  test('no migration on failed road, incomplete site, rejected path, disabled flag or exhausted CPU',()=>{
    for(const change of [
      f=>{f.complete(['destroy','road',28,32]);f.w.Memory.expansion.stage04.home.retries['road/1628']={attempts:5};},
      f=>f.room.sites.push({...f.asset('road',2,4),my:true}),
      f=>f.w.load('stage04.layout').connected=()=>false,
      f=>f.room.lookForAt=()=>[{}],
      f=>f.w.Memory.expansion.autoHomeMigration=false,
      f=>f.w.Game.cpu.bucket=10,
      f=>f.room.hostiles=[{}],
      f=>f.w.Game.getObjectById=()=>null]){
      const f=prepared('extension');change(f);f.tick();assert.equal(f.log.length,0);
    }
  });
  test('stockpile, upgrade, delivery, active/spawning replacement, Pioneer, maximum cost and epoch guards',()=>{
    for(const change of [
      f=>f.room.storage.store.energy=30000, f=>f.room.energyAvailable=5599,
      f=>f.room.oneSource=true, f=>f.counters.epoch='reset',f=>f.counters.upgradeControlPointEvents=0,
      f=>f.counters.ownedHarvestAmountEvents=0, f=>f.counters.economyRoleEvents={},
      f=>f.room.controller.ticksToDowngrade=19000, f=>f.room.find(112)[1].spawning={},
      f=>f.w.Memory.expansion.telemetryCounters.spawnEvents=[{room:'E22S36',tick:f.w.Game.time+5,scheduled:true}],
      f=>f.w.Memory.expansion.tasks.a={homeRoom:'E22S36',pioneerIntentAt:f.w.Game.time+5},
      f=>f.w.config.maxPioneerBodyCost=5501,
      f=>{for(const i of [0,1,2]) f.w.Game.creeps['worker'+i].ticksToLive=10;},
      f=>f.at(36,21).store.energy=799]){
      const f=prepared('extension');change(f);const s=f.tick();assert(!s.lastError);assert.equal(f.log.length,0);
    }
  });
  test('only idle Link, empty labs and terminal with no active order can retire',()=>{
    for(const [type,change] of [
      ['link',f=>f.at(31,18).store.energy=1],
      ['link',f=>f.w.Memory.expansion.telemetryCounters.links[f.at(31,18).id].verifiedSendEvents=1],
      ['lab',f=>f.at(35,36).mineralType='X'],
      ['lab',f=>f.at(35,36).store.energy=10],
      ['lab',f=>f.at(35,36).cooldown=3],
      ['terminal',f=>f.at(32,33).store.getUsedCapacity=()=>500],
      ['terminal',f=>f.w.Game.market={orders:{a:{roomName:'E22S36',remainingAmount:2}}}]]){
      const f=prepared(type);change(f);f.tick();assert.equal(f.log.length,0);
    }
  });
  test('persist one replacement through reset, build, refill, capacity restoration, recovery and road repair',()=>{
    const f=prepared('extension'), {w,room,log}=f;
    let s=advance(f);assert.equal(s.reason,'MIGRATION_RETIRING');
    assert.equal(s.productionReserve.projected,5500);assert.equal(s.productionReserve.floor,3750);
    const job=s.migration;assert.equal(job.type,'extension');
    f.complete(['destroy','road',28,32]);
    w.Memory.expansion.stage04=JSON.parse(JSON.stringify(w.Memory.expansion.stage04));
    w.resetModules();w.Memory.expansion.autoHomeMigration=false;
    s=f.tick();
    assert.equal(log.length,2);assert.deepEqual(log.at(-1),['create','extension',...job.to]);
    const site=f.asset('extension',...job.to);
    room.sites=[site];s=f.tick();assert.equal(s.reason,'MIGRATION_BUILDING');
    room.storage.store.energy=5000;
    assert(w.load('home.construction').allowBuild(room,site));
    room.sites=[];f.complete(log.at(-1));const e=f.at(...job.to);e.store.energy=0;
    assert.equal(f.tick().reason,'MIGRATION_VERIFY');
    room.energyAvailable=room.energyCapacityAvailable=5600;
    assert.equal(f.tick().reason,'MIGRATION_REFILL');
    for(let i=0;i<40;i++)f.tick();
    assert.equal(log.length,2);
    e.store.energy=100;room.storage.store.energy=40000;
    assert.equal(f.tick().reason,'MIGRATION_RESTORED');
    w.Memory.expansion.autoHomeMigration=true;
    advance(f);assert.deepEqual(log.at(-1).slice(0,2),['create','road']);
    for(let i=0;i<23;i++)advance(f);
    assert.equal(log.filter(a=>a[0]==='destroy').length,1);
  });
  test('after RCL transition rebuild the interrupted Extension before spending new level slots',()=>{
    const f=prepared('extension'),s=advance(f);
    const to=s.migration.to;
    f.room.controller.level=8;
    f.tick();
    assert.deepEqual(f.log[1],['create','extension',...to]);
    f.complete(f.log.at(-1));
    f.room.energyAvailable=f.room.energyCapacityAvailable=10600;
    assert.equal(f.tick().reason,'MIGRATION_RESTORED');
    for(let i=0;i<20;i++)advance(f);
    assert.equal(f.room.structures.filter(o=>o.structureType==='extension').length,60);
    assert.equal(f.log.filter(a=>a[0]==='destroy').length,1);
  });
  test('stockpiling uses one surplus worker and stops when upgrade or production health changes',()=>{
    const f=prepared('extension'), {room,w}=f;
    room.storage.store.energy=16000;
    room.storage.store.getFreeCapacity=()=>900000;
    const s=f.tick();
    assert.equal(s.reason,'MIGRATION_STOCKPILE');
    const buffer=w.load('home.economy').buffer;
    const [a,b]=Object.values(w.Game.creeps);
    for(const c of [a,b]) {c.store={energy:200};c.memory.working=true;c.transfer=()=>0;}
    assert(buffer(a));assert(!buffer(b));
    w.Game.time++;room.energyAvailable=5400;assert(!buffer(b));
    room.energyAvailable=5600;delete s.migrationHealth.upgradeAt;assert(!buffer(b));
  });
  test('lab work yields to stalled upgrades and production, then resumes',()=>{
    const f=prepared('lab'), {room,w}=f;
    const s=advance(f), site=f.asset('lab',...s.migration.to);
    const allowed=w.load('home.construction').allowBuild;
    assert(allowed(room,site));room.find(112)[0].spawning={};assert(!allowed(room,site));
    room.find(112)[0].spawning=null;w.Game.time+=155;assert(!allowed(room,site));
    s.migrationHealth.upgradeAt=w.Game.time;assert(allowed(room,site));
    w.Memory.expansion.emergencyStop=true;assert(!allowed(room,site));
  });
  test('an accepted but unobserved destroy holds its lock, even on a reset or a CPU gap',()=>{
    const f=prepared('extension'), s=f.tick();
    assert.equal(s.reason,'MIGRATION_RETIRING');
    f.w.resetModules();
    f.tick();
    assert.equal(s.reason,'MIGRATION_RETIRING');
    assert.equal(f.log.length,1);
    f.room.hostiles=[{}];f.tick(35);
    assert.equal(f.log.length,1);
    assert(s.migration);
    f.room.hostiles=[];f.tick(30);
    assert.equal(s.reason,'MIGRATION_NOT_REMOVED');
    assert.equal(f.log.length,1);
  });
  test('failed and unobserved retirements never demolish a second building',()=>{
    for(const reject of [true,false]){
      const f=prepared('extension'),s=f.w.Memory.expansion.stage04.home;
      const ids=[];
      for(const e of f.room.structures.filter(o=>o.structureType==='extension'))
        e.destroy=()=>{ids.push(e.id);return reject?-7:0;};
      for(let i=0;i<100;i++)f.tick();
      assert.equal(ids.length,5);assert.equal(new Set(ids).size,1);assert.equal(s.reason,'MIGRATION_REVIEW');
    }
  });
  test('unavailable destination and repeated API errors keep the lock and select another blueprint tile',()=>{
    const f=prepared('extension'),s=advance(f);
    f.room.error=-7;
    for(let i=0;i<50;i++)f.tick(500);
    assert.equal(f.log.filter(a=>a[0]==='destroy').length,1);
    assert.equal(f.log.filter(a=>a[0]==='create').length,15);
    assert.equal(s.migration.skipped.length,2);assert.equal(s.reason,'MIGRATION_REVIEW');
    assert(s.migration);
  });
};
