const assert = require('assert/strict');
const { world } = require('./world');
const plans = require('../code/defense.plan');

function fixture(index) {
  const w = world({ homePlanB: true, autoBootstrap: true });
  w.Game.shard = { name: 'shard3' };
  w.Memory.expansion = { tasks: {} };
  w.setGlobal('STRUCTURE_LINK', 'link');
  w.setGlobal('FIND_HOSTILE_POWER_CREEPS', 120);
  const room = index < 0 ? w.home : w.target(index, { my: true });
  Object.assign(room, { structures: [], sites: [], memory: {}, energyAvailable: 2000, energyCapacityAvailable: 2000 });
  Object.assign(room.controller, { level: 6, ticksToDowngrade: 30000 });
  room.storage = { my: true, pos: { x: 35, y: 21 }, store: { energy: 80000 } };
  room.find = (kind, opts) => {
    const list = ({ 103: room.hostiles, 107: room.structures, 108: room.structures.filter(s => s.my),
      111: room.sites, 114: room.sites })[kind] || [];
    return opts?.filter ? list.filter(opts.filter) : list;
  };
  w.Game.getObjectById = id => room.structures.find(s => s.id === id);
  const actions = [];
  const make = (id, structureType, hits, [x, y] = [10, 10]) =>
    ({ id, structureType, my: !['road', 'wall', 'container'].includes(structureType), hits, hitsMax: 100000,
      pos: { x, y, roomName: room.name } });
  const wall = make('wall', 'wall', 5000, plans[room.name].walls[0]);
  const road = make('road', 'road', 100);
  room.structures.push(make('foreign', 'wall', 1), make('container', 'container', 1), wall, road);
  function unit(name, role = index < 0 ? 'worker' : 'colonyBuilder') {
    const c = { name, room, my: true, ticksToLive: 800, getActiveBodyparts: () => 1,
      memory: { role, working: true, home: room.name, colony: index < 0 ? undefined : room.name },
      pos: { x: 12, y: 10, roomName: room.name, getRangeTo: () => 2, findClosestByPath: list => list[0] },
      store: { energy: 50, getUsedCapacity() { return this.energy; }, getFreeCapacity: () => 0 },
      moveTo(target, opts) { actions.push(['move', target.id, opts.range]); return 0; } };
    for (const method of ['transfer', 'upgradeController', 'repair', 'build'])
      c[method] = target => { actions.push([method, target.id]); return 0; };
    return w.Game.creeps[name] = c;
  }
  const run = index < 0 ? w.loadReal('starter.worker').run : w.load('colony.worker').run;
  return { w, room, make, wall, road, unit, run, actions };
}

module.exports = function () {
  let passed = 0;
  function test(name, fn) { fn(); passed++; console.log('PASS ' + name); }
  for (const index of [-1, 0, 1]) test('one idle repairer, roads and surveyed walls in E22S3' + (7 + index), () => {
    const { w, room, wall, road, unit, run, actions } = fixture(index);
    const a = unit('a'), b = unit('b');
    run(a); run(b);
    assert.deepEqual(actions.filter(a => a[0] === 'repair'), [['repair', 'road']]);
    delete w.Game.creeps.a;
    road.hits = road.hitsMax;
    w.Game.time++;
    run(b);
    assert.deepEqual(actions.at(-1), ['repair', 'wall']);
    wall.hits = 50000;
    run(b);
    assert.deepEqual(actions.at(-1), ['repair', 'wall']);
    wall.hits = 100000;
    run(b);
    assert.equal(actions.at(-1)[0], 'upgradeController');
    room.structures.push({ ...wall, id: 'gate', my: true, structureType: 'rampart', hits: 10 });
    road.hits = 10;
    run(b);
    assert.deepEqual(actions.at(-1), ['repair', 'gate']);
  });
  test('home wall hardening waits for recovered production and the normal storage buffer', () => {
    const { w, room, wall, road, unit, run, actions } = fixture(-1);
    room.controller.level = 7;
    room.storage.store.energy = 10000;
    road.hits = road.hitsMax;
    wall.hits = 30000;
    const a = unit('a');
    run(a); assert.equal(actions.at(-1)[0], 'upgradeController');
    room.energyCapacityAvailable = 4000;
    w.Game.time++; run(a); assert.equal(actions.at(-1)[0], 'upgradeController');
    room.energyAvailable = 4000;
    w.Game.time++; run(a); assert.deepEqual(actions.at(-1), ['repair', 'wall']);
    room.storage.store.energy = 9000;
    w.Game.time++; run(a); assert.equal(actions.at(-1)[0], 'upgradeController');
  });
  test('keep one upgrader, active harvester and construction jobs, suspend under threat or shortage', () => {
    const { w, room, unit, run, actions, make } = fixture(0);
    const a = unit('a', 'colonyUpgrader'), b = unit('b', 'colonyUpgrader');
    run(a); run(b);
    assert.equal(actions[0][0], 'upgradeController');
    assert.equal(actions[1][0], 'repair');
    room.structures.push({ ...make('storage', 'storage'), store: { getFreeCapacity: () => 50 } });
    run(unit('h', 'colonyHarvester'));
    assert.deepEqual(actions.at(-1), ['transfer', 'storage']);
    room.sites.push(make('site', 'extension'));
    run(unit('c'));
    assert.deepEqual(actions.at(-1), ['build', 'site']);
    const m = w.load('room.maintenance');
    room.hostiles = [{}]; assert(!m.run(b)); room.hostiles = [];
    room.energyAvailable = 100; assert(!m.run(b)); room.energyAvailable = 2000;
    room.controller.ticksToDowngrade = 2000; assert(!m.run(b)); room.controller.ticksToDowngrade = 30000;
    w.Memory.expansion.emergencyStop = true; assert(!m.run(b));
  });
  test('repair lease expires and stuck or unreachable targets do not pin a worker', () => {
    const { w, unit, actions } = fixture(1);
    const a = unit('a'), b = unit('b'), m = w.load('room.maintenance');
    a.repair = () => -9;
    for (let i = 0; i < 5; i++) { assert(m.run(a)); w.Game.time++; }
    assert.deepEqual(actions[0], ['move', 'road', 3]);
    assert(!m.run(a));
    assert(m.run(b));
    w.Game.time += 3;
    a.moveTo = () => -2;
    assert(!m.run(a));
    assert.equal(a.memory.workBlock.id, 'wall');
  });
  test('Link beats tower construction and walls, blocked path tries second Link, empty refiller releases lock', () => {
    const { w, room, unit, make, actions, run } = fixture(-1);
    const a = unit('a'), b = unit('b');
    const tower = { ...make('tower', 'tower', 100000), store: { getCapacity: () => 1000, getUsedCapacity: () => 500 } };
    room.structures.push(tower);
    room.sites.push(make('tower-site', 'tower'), make('L1', 'link'), make('L2', 'link'));
    run(a);
    assert.deepEqual(actions.pop(), ['transfer', 'tower']);
    b.build = target => target.id === 'L1' ? -9 : (actions.push(['build', target.id]), 0);
    b.moveTo = (s, opts) => { assert.equal(opts.range, 3); return -2; };
    run(b); assert.deepEqual(actions.pop(), ['build', 'L2']);
    a.store.energy = 0;
    run(b); assert.deepEqual(actions.pop(), ['transfer', 'tower']);
    room.controller.ticksToDowngrade = 2000;
    tower.store.getUsedCapacity = () => 900;
    run(b); assert.equal(actions.pop()[0], 'upgradeController');
    const spawn = make('spawn', 'spawn', 100000);
    spawn.store = { getFreeCapacity: () => 10 };
    room.structures.push(spawn); room.energyAvailable--;
    run(b); assert.deepEqual(actions.pop(), ['transfer', 'spawn']);
    assert.equal(w.load('defense.perimeter').run(room, {}), 'RESERVE_OR_THREAT');
    room.controller.ticksToDowngrade = 30000;
    assert.equal(w.load('defense.perimeter').run(room, {}), 'LINK_PRIORITY');
  });
  test('only one parallel Link builder above production reserve with safe towers and sufficient workers', () => {
    const { w, room, make, unit, run, actions } = fixture(-1);
    room.controller.level = 7;
    const tower = make('tower', 'tower', 100000);
    tower.store = { energy: 900 };
    const spawn = make('spawn', 'spawn', 100000);
    spawn.store = { getFreeCapacity: () => 100 };
    room.structures.push(tower, spawn);
    room.sites.push(make('L1', 'link'));
    const a = unit('a'), b = unit('b');
    room.energyAvailable = 1100;
    run(a); assert.deepEqual(actions.pop(), ['transfer', 'spawn']);
    unit('c');
    room.energyAvailable = 1099; run(a); assert.equal(actions.pop()[0], 'transfer');
    room.energyAvailable = 1100; tower.store.energy = 490; run(a); assert.equal(actions.pop()[0], 'transfer');
    tower.store.energy = 900;
    room.hostiles = [{}]; run(a); assert.equal(actions.pop()[0], 'transfer'); room.hostiles = [];
    run(a); run(b);
    assert.deepEqual(actions, [['build', 'L1'], ['transfer', 'spawn']]);
    a.store.energy = 0; w.Game.time++;
    run(b); assert.deepEqual(actions.at(-1), ['build', 'L1']);
  });
  test('Tower protects 800 energy and only intervenes in nearby emergencies or critically weak distant gates', () => {
    const { w, room, actions, make } = fixture(-1);
    let energy = 809, range = 5;
    const tower = { ...make('tower', 'tower', 100000), store: { getUsedCapacity: () => energy },
      pos: { getRangeTo: () => range }, repair: s => actions.push(s.id) };
    const gate = make('gate', 'rampart', 301);
    room.structures.push(tower, gate);
    const colony = w.load('starter.colony');
    colony.run(); energy = 810; range = 6; colony.run();
    assert.deepEqual(actions, []);
    range = 5; colony.run(); gate.hits = 3000; colony.run();
    assert.deepEqual(actions, ['gate']);
    room.structures.push(make('spawn', 'spawn', 500));
    colony.run();
    assert.deepEqual(actions, ['gate', 'spawn']);
    range = 24; gate.hits = 1; colony.run();
    assert.equal(actions.at(-1), 'gate');
  });
  for (const i of [-1,0,1]) test('creep builds and reinforces, then nearest Tower takes over in E22S3'+(7+i),()=>{
    const {w,room,run,unit,actions,make,road,wall}=fixture(i);
    road.hits=road.hitsMax;wall.hits=wall.hitsMax;
    const a=unit('builder');
    const tower=(id,range)=>({...make(id,'tower',100000),pos:{getRangeTo:()=>range},
      store:{energy:950,getCapacity:()=>1000,getUsedCapacity(){return this.energy;}},
      repair(s){actions.push([id,s.id]);return 0;}});
    const near=tower('near',8),far=tower('far',18);
    room.structures.push(far,near);
    const gate=make('gate','rampart',9999);
    room.sites.push(gate);
    run(a);assert.deepEqual(actions.pop(),['build','gate']);
    room.sites=[];room.structures.push(gate);
    const maintenance=w.load('room.maintenance'),colony=w.load('starter.colony');
    assert(maintenance.run(a));assert.deepEqual(actions.pop(),['repair','gate']);
    w.Game.time++;gate.hits=10000;
    assert(!maintenance.run(a));
    // Exercise towers separately from the native role loop.
    delete w.Game.creeps.builder;
    colony.run();assert.deepEqual(actions,[['near','gate']]);actions.length=0;
    w.Game.time++;gate.hits=99999;room.structures.push(make('weaker','rampart',60000));
    colony.run();assert.deepEqual(actions,[['near','weaker']]);actions.length=0;
    room.structures.pop();w.Game.time++;gate.hits=100000;colony.run();
    assert.equal(actions.length,0);
    gate.hits=80000;far.store.energy=near.store.energy=809;colony.run();
    assert.equal(actions.length,0);
    w.Game.creeps.builder=a;
    run(a);assert.equal(actions.pop()[0],'transfer');
    delete w.Game.creeps.builder;
    far.store.energy=near.store.energy=950;
    w.Memory.expansion.towerRamparts=false;
    colony.run();assert.equal(actions.length,0);
    assert(maintenance.run(a));assert.deepEqual(actions.pop(),['repair','gate']);
  });
  test('no double repair in either execution order, no routine work during shortage, pause or downgrade',()=>{
    const {w,room,actions,make,unit,road,wall}=fixture(-1);
    road.hits=road.hitsMax;wall.hits=wall.hitsMax;
    const gate=make('gate','rampart',1),a=unit('a');
    delete w.Game.creeps.a;
    const tower={...make('tower','tower',100000),store:{getUsedCapacity:()=>950},
      pos:{getRangeTo:()=>1},repair(s){actions.push(['tower',s.id]);return 0;}};
    room.structures.push(tower,gate);
    const m=w.load('room.maintenance'),colony=w.load('starter.colony');
    assert(m.run(a));colony.run();assert.deepEqual(actions,[['repair','gate']]);
    w.Game.time++;colony.run();assert(!m.run(a));assert.equal(actions.length,2);
    w.Game.time++;gate.hits=50000;room.energyAvailable=300;colony.run();
    room.energyAvailable=2000;room.controller.ticksToDowngrade=4000;colony.run();
    room.controller.ticksToDowngrade=30000;w.Memory.expansion.stage04Paused=true;colony.run();
    assert.equal(actions.length,2);
    w.Memory.expansion.stage04Paused=false;tower.isActive=()=>false;
    assert(m.run(a));assert.deepEqual(actions.pop(),['repair','gate']);
  });
  test('count confirmed repairs by actor, preserve missing energy and avoid duplicate ticks', () => {
    const { w, room, unit, make } = fixture(1);
    w.setGlobal('EVENT_REPAIR', 4); w.setGlobal('EVENT_HARVEST', 5);
    room.structures.push(make('tower', 'tower', 10000), unit('c'));
    room.structures.at(-1).id = 'c';
    room.structures.push(make('ramp','rampart',90000));
    room.getEventLog = () => [
      { event: 4, objectId: 'tower', data: { targetId: 'ramp', amount: 200, energySpent: 10 } },
      { event: 4, objectId: 'tower', data: { targetId: 'wall', amount: 800, energySpent: 10 } },
      { event: 4, objectId: 'c', data: { targetId: 'road', amount: 100 } }];
    const metrics = w.load('telemetry.metrics');
    metrics.tick(); metrics.tick();
    const counts = w.Memory.expansion.telemetryCounters.rooms[room.name].repairs;
    assert.equal(counts.creep.missingEnergy, 1);
    assert.equal(counts.creep.last.type, 'road');
    assert.equal(counts.tower.energy, 20);
    assert.equal(counts.tower.hits, 1000);
    assert.equal(counts.tower.rampartEvents,1);
    assert.equal(counts.tower.rampartHits,200);
  });
  return passed;
};
