const assert = require('assert/strict');
const { world } = require('./world');
const fixtures = require('./defense.terrain.json');
const plans = require('../code/defense.plan');
const index = ([x,y]) => 50*y + x;
function fixture(name) {
  const w = world({ autoBootstrap: true });
  const f = fixtures[name], room = w.target(0, { my: true, level: 6, ticksToDowngrade: 100000 });
  const pos = (x,y) => ({ x, y, roomName: name, getRangeTo: (a,b) => Math.max(Math.abs(a-x), Math.abs(b-y)) });
  const asset = (type,x,y) => ({ structureType: type, pos: pos(x,y), my: !['road','constructedWall'].includes(type),
    hits: 5000, store: {energy: 900} });
  w.Game.shard = {name:'shard3'};
  w.setGlobal('STRUCTURE_WALL','constructedWall');
  w.setGlobal('STRUCTURE_LINK','link');
  w.setGlobal('FIND_HOSTILE_POWER_CREEPS',120);
  w.setGlobal('LOOK_CREEPS','creep');
  w.Memory.expansion = {tasks:{}};
  room.name = name;
  room.controller.pos = pos(...f.controller);
  room.sources = f.sources.map((p,i) => ({id:String(i),pos:pos(...p),energy:3000}));
  room.getTerrain = () => ({get: (x,y) => Number(f.terrain[50*y+x])});
  room.lookForAt = () => [];
  room.structures = f.assets.map(a => asset(...a)).concat(f.walls.map(p => asset('constructedWall',...p)),
    f.roads.map(p => asset('road',...p)));
  room.storage = room.structures.find(o => o.structureType === 'storage');
  const find = room.find.bind(room);
  room.find = kind => kind === 102 ? [1,2].map(() => ({ticksToLive:800,getActiveBodyparts:()=>1,
    memory:{home:name,role:'worker'}})) : kind === 116 ? f.minerals.map(p=>({pos:pos(...p)})) : find(kind);
  room.energyAvailable = room.energyCapacityAvailable = 2000;
  const state = {};
  const run = () => { w.Game.time += 20; return w.load('defense.perimeter').run(room,state); };
  return { w, room, run, state, asset, f };
}

module.exports = function () {
  let count = 0;
  for (const name of Object.keys(plans)) {
    const {w,room,run,state,asset,f} = fixture(name);
    const plan = plans[name];
    if (name === 'E22S38') {
      assert([...plan.walls,...plan.existing,...plan.gates].every(([x,y]) => y===2 || y===47 || x===5));
      assert(![...f.terrain].some((c,i)=>i%50===49 && c!=='1'));
    }
    if (name === 'E22S37') {
      assert([...plan.walls,...plan.gates].every(([x,y]) => x===2 || x===18 || y===4 || y===34));
      assert(w.load('defense.perimeter').reserved(room,18,23));
    }
    const layout = w.load('stage04.layout');
    const before = layout.component(layout.snapshot(room));
    const used = new Set();
    for (let i=0; i<120; i++) {
      const reason = run();
      if (reason === 'LINE_BUILT') break;
      assert.equal(reason,'SITE_REQUESTED',name + ' ' + JSON.stringify(state));
      const {x,y,site} = w.calls.at(-1);
      assert(!used.has(index([x,y])));
      used.add(index([x,y]));
      const s = asset(site,x,y);
      room.sites.push({...s,my:true});
      assert.equal(run(),'SITE_WAIT');
      room.sites.length=0;
      room.structures.push(s);
      if (i===1) w.resetModules();
    }
    assert.equal(state.built,state.total);
    const after = layout.component(layout.snapshot(room));
    const exits = [...before.keys()].filter(i=>before[i] && (i<50 || i>=2450 || i%50===0 || i%50===49));
    assert.equal(exits.length,f.exits);
    assert(exits.every(i=>after[i]));
    for (const p of f.reserved.concat(f.roads)) assert(!before[index(p)] || after[index(p)]);
    for (const [x,y] of f.sources) for(let a=-1;a<=1;a++) for(let b=-1;b<=1;b++) {
      const i=index([x+a,y+b]);
      assert(!before[i] || after[i]);
    }
    // Hostile flood with no help from destructible non-defense assets.
    const blocked = new Set([...plan.walls,...plan.existing,...plan.gates].map(index));
    const reachable = new Set();
    for(let i=0;i<2500;i++) if ((i<50||i>=2450||i%50===0||i%50===49) && f.terrain[i]!=='1') reachable.add(i);
    for (const i of reachable) for (let x=i%50-1;x<=i%50+1;x++) for (let y=Math.floor(i/50)-1;y<=Math.floor(i/50)+1;y++) {
      const k=index([x,y]);
      if(x>=0&&x<50&&y>=0&&y<50&&f.terrain[k]!=='1'&&!blocked.has(k)) reachable.add(k);
    }
    assert(f.core.every(p=>!reachable.has(index(p))));
    if (name==='E22S37') {
      const interior = new Set([index([5,13])]);
      for (const i of interior) for (let x=i%50-1;x<=i%50+1;x++) for (let y=Math.floor(i/50)-1;y<=Math.floor(i/50)+1;y++) {
        const k=index([x,y]);
        if (x>=0 && x<50 && y>=0 && y<50 && f.terrain[k]!=='1' && !blocked.has(k)) interior.add(k);
      }
      assert.equal(interior.size,371);
      assert.equal(plan.gates.filter(p=>after[index(p)]).length,13);
    }
    console.log('PASS',name,used.size,'orders, preserved',exits.length,'exit tiles and isolated core');
    count++;
  }
  {
    const {w,room,run,state} = fixture('E22S37');
    w.Memory.expansion.emergencyStop = true; run(); delete w.Memory.expansion.emergencyStop;
    w.Memory.expansion.autoFortify=false;run();delete w.Memory.expansion.autoFortify;
    w.Game.cpu.bucket=0;run();w.Game.cpu.bucket=10000;
    room.hostiles=[{}];assert.equal(run(),'RESERVE_OR_THREAT');room.hostiles=[];
    room.energyAvailable=100;assert.equal(run(),'RESERVE_OR_THREAT');room.energyAvailable=2000;
    room.lookForAt=()=>[{}];assert.equal(run(),'OCCUPIED');room.lookForAt=()=>[];
    assert.equal(w.calls.length,0);
    room.createConstructionSite=()=>-7;
    for(let i=0;i<5;i++){w.Game.time+=600;assert.equal(run(),'SITE_REJECTED');assert.equal(run(),undefined);}
    w.Game.time+=600;assert.equal(run(),'ATTEMPTS_EXHAUSTED');assert.equal(state.intent.attempts,5);
    count++;
  }
  {
    const {w,room,run,asset} = fixture('E22S37');
    room.structures.push(asset('road',...plans.E22S37.walls[0]));assert.equal(run(),'PATH_GUARD');assert.equal(w.calls.length,0);
    const f=fixture('E22S36'), managed=f.w.load('defense.perimeter').managedWall;
    const walls = f.room.structures.filter(s=>s.structureType==='constructedWall');
    assert.equal(walls.filter(s=>managed(f.room,s)).length,plans.E22S36.existing.length);
    assert(!managed(f.room,walls[0]));
    assert(!managed(f.room,f.asset('constructedWall',1,1)));
    count++;
  }
  return count;
};
