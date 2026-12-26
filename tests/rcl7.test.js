const assert = require('assert/strict');
const {world} = require('./world');
const plan = require('../code/stage04.plan-b');
const f = require('./defense.terrain.json').E22S36;

function setup() {
  const w = world({ homePlanB: true });
  w.Game.shard = { name: 'shard3' };
  const room = w.home;
  const pos = (x,y) => ({ x,y,roomName:room.name });
  const asset = (structureType,x,y) => ({ structureType, my: true, pos: pos(x,y),
    store: { energy: 0, getUsedCapacity() {return this.energy;}, getFreeCapacity() {return 800 - this.energy;} } });
  const limits = { tower:3, link:4, lab:6, factory:1, terminal:1, extractor:1, spawn:2, extension:50, road:2500 };
  for (const [type,cap] of Object.entries(limits)) {
    w.setGlobal('STRUCTURE_'+type.toUpperCase(),type);
    w.constants.CONTROLLER_STRUCTURES[type] = {7:cap};
  }
  w.setGlobal('FIND_HOSTILE_POWER_CREEPS',120);
  w.Memory.expansion = { tasks:{}, telemetryCounters:{rooms:{}} };
  room.controller = { level:7, pos:pos(...f.controller), my:true, ticksToDowngrade:120000 };
  room.structures = f.assets.map(t=>asset(...t)).concat(f.roads.map(t=>asset('road',...t)),
    f.walls.map(t=>asset('constructedWall',...t)));
  room.storage = room.structures.find(s=>s.structureType==='storage');
  room.energyAvailable = room.energyCapacityAvailable = 5600;
  room.getTerrain = () => ({get:(x,y)=>Number(f.terrain[50*y+x])});
  room.sites = [];
  room.find = kind => ({103:room.hostiles,105:f.sources.map(t=>({pos:pos(...t)})),107:room.structures,
    108:room.structures.filter(s=>s.my),111:room.sites,116:f.minerals.map(t=>({pos:pos(...t)}))})[kind] || [];
  room.createConstructionSite = (x,y,type) => { w.calls.push([type,x,y]); return room.error ?? 0; };
  for (const c of Object.values(w.Game.creeps)) c.room=room;
  const state = {};
  const run = () => { w.Game.time+=25; return w.load('home.facilities').run(room,state,{workers:6,work:30}); };
  return { w,room,asset,state,run };
}

module.exports = function () {
  {
    const {w,room,asset,state,run} = setup();
    room.controller.level=6; assert.equal(run(),'PAUSED');room.controller.level=7;
    room.hostiles=[{}];assert.equal(run(),'RESERVE_OR_THREAT');room.hostiles=[];
    w.Memory.expansion.autoRcl7=false;assert.equal(run(),'PAUSED');delete w.Memory.expansion.autoRcl7;
    room.energyAvailable=3000;assert.equal(run(),'RESERVE_OR_THREAT');room.energyAvailable=5600;
    room.sites.push(asset('rampart',30,34));
    assert.equal(run(),'SITE_REQUESTED');
    assert.deepEqual(w.calls,[['tower',...plan.southTower]]);
    w.resetModules();assert.equal(run(),'BACKOFF');
    room.sites.push(asset(...w.calls[0]));assert.equal(run(),'SITE_WAIT');
    room.structures.push(room.sites.pop());room.sites=[];
    assert.equal(run(),'STORAGE_RESERVE');room.storage.store.energy=10000;
    for(const type of ['terminal','factory',...Array(6).fill('lab'),'extractor']) {
      assert.equal(run(),'SITE_REQUESTED',JSON.stringify(state));
      assert.equal(w.calls.at(-1)[0],type);
      room.structures.push(asset(...w.calls.at(-1)));
    }
    assert.equal(run(),'RCL7_BUILT');
    const labs=plan.labs;
    for(const [x,y] of labs.slice(2)) for(const [a,b] of labs.slice(0,2)) assert(Math.max(Math.abs(x-a),Math.abs(y-b))<=2);
    assert.equal(new Set(w.calls.map(c=>c.slice(1).join())).size,10);
    const layout=w.load('stage04.layout'), data=layout.snapshot(room);
    const future=[...plan.links,plan.spawns[1],...plan.extensions.filter(p=>!layout.at(data.structures,p,'extension'))];
    assert(layout.connected(data,future,layout.component(data)));
  }
  {
    const {w,room,asset,run} = setup();
    room.structures.push(asset('road',...plan.southTower));assert.equal(run(),'TILE_OR_PATH_BLOCKED');
    room.structures.pop();room.error=-7;
    for(let i=0;i<5;i++){ w.Game.time+=600;assert.equal(run(),'SITE_REJECTED'); }
    assert.equal(run(),'ATTEMPTS_EXHAUSTED');assert.equal(w.calls.length,5);
  }
  {
    const {w,room,asset}=setup();
    const tick=t=>{w.Game.time=t;w.load('stage04.autonomy').run();return w.Memory.expansion.stage04;};
    assert.equal(tick(100).home.phase,'BUILD_SOURCE_AND_HUB_LINKS');
    room.sites.push(asset(...w.calls[0]));
    assert.equal(tick(104).facilities.reason,'SITE_REQUESTED');
    assert.equal(w.calls[1][0],'tower');
    room.structures.push(room.sites.pop(),asset(...w.calls[1]));
    for (const t of [105,110]) { tick(t); room.structures.push(asset(...w.calls.at(-1))); }
    const links=room.structures.filter(s=>s.structureType==='link');
    assert.equal(links.length,4);
    let sent=0;
    links[1].store.energy=300;links[1].cooldown=0;
    links[1].transferEnergy=target=>{assert.equal(target,links[3]);sent++;return 0;};
    const state=tick(115).home;
    assert.equal(state.reason,'ECONOMY_VERIFICATION');assert(state.linksReady);assert.equal(sent,1);
    assert.equal(w.calls.length,4);
    assert.equal(links[0].pos.x,31);
    assert.equal(links[0].pos.y,18);
    assert.equal(state.lastError,undefined);
  }
  console.log('PASS RCL7 facility sequence, path and retry guards, three-link handover under stale refill evidence');
  return 3;
};
