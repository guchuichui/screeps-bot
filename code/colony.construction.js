const plans = {
  E22S37: {...require('e37.blueprint'), flag:'e22s37Blueprint', source:[12,30], controller:[15,6]},
  E22S38: {...require('e38.blueprint'), flag:'e22s38Blueprint', source:[11,29], controller:[25,18]}
};
const layout = require('stage04.layout');
const control = require('expansion.control');

const key = ([x,y]) => 50*y+x;
const has = (list,p) => list?.some(t => key(t) === key(p));
const neutral = t => t === 'road' || t === 'constructedWall';
const limit = (room,t) => CONTROLLER_STRUCTURES[t]?.[room.controller.level] || 0;
const energy = o => o?.store?.[RESOURCE_ENERGY] || 0;
const owned = room => (room.name==='E22S37' || room.name==='E22S38') && Game.shard?.name === 'shard3' && room.controller?.my;
const managed = room => owned(room) && room.controller.level >= 7;
exports.managed = managed;
// Do not let radius planning fill future blueprint tiles with Labs or Terminal.
exports.reserveLayout = room => owned(room) && room.controller.level === 6 && control.flag(plans[room.name].flag);
exports.plannedWall = (room,s) => managed(room) && has(plans[room.name].target.constructedWall,[s.pos.x,s.pos.y]);
function enabled(room) {
  return managed(room) && !control.stopped() && !Memory.expansion?.stage04Paused &&
    !Memory.expansion?.tasks?.['E22S36:'+room.name]?.paused &&
    ['autoBootstrap','autoRcl7',plans[room.name].flag].every(control.flag);
}

// During the warehouse move only, harvesters deposit in Terminal. Consumers
// spend the old stock first, then use the reserve while rebuilding.
exports.buffer = function(room) {
  if (!Memory.expansion?.stage04?.rooms?.[room.name]?.blueprint?.drain || !enabled(room)) return;
  const {target,retire}=plans[room.name];
  if (room.storage && !layout.same(room.storage.pos,retire.storage[0])) return;
  if (layout.active(room.terminal) && layout.same(room.terminal.pos,target.terminal[0])) return room.terminal;
};

function healthy(room,s) {
  const name=room.name;
  const row = Memory.expansion.telemetryCounters?.rooms?.[name];
  const prev = s.health;
  const h = {tick:Game.time,epoch:row?.epoch,harvest:row?.ownedHarvestAmountEvents,
    upgrade:row?.upgradeControlPointEvents,transfer:row?.energyMovementEventAmount};
  const metrics = ['harvest','transfer','upgrade'];
  const workers = Object.values(Game.creeps).filter(c => c.room?.name === name && c.memory.colony === name &&
    !c.spawning && c.ticksToLive >= 100 && c.getActiveBodyparts(WORK) &&
    c.getActiveBodyparts(CARRY) && c.getActiveBodyparts(MOVE));
  if (!h.epoch || row.eventLogStatus !== 'covered' || !(row.lastEventTick >= Game.time-3) ||
      !metrics.every(k => Number.isFinite(h[k])) ||
      workers.filter(c=>c.memory.role==='colonyHarvester').length < 2 ||
      !workers.some(c=>c.memory.role==='colonyUpgrader')) {
    delete s.health;
    return false;
  }
  s.health = h;
  if (prev?.epoch !== h.epoch || prev.tick < Game.time-(name==='E22S38'?35:15) || metrics.some(k => prev[k]>h[k])) return false;
  for (const k of metrics) h[k+'At'] = prev[k]<h[k] ? Game.time : prev[k+'At'];
  return metrics.every(k=>h[k+'At'] >= Game.time-200);
}

function adjacent(seen,[x,y],range=1) {
  for(let j=y-range;j<=y+range;j++) for(let i=x-range;i<=x+range;i++)
    if (i>=0 && i<50 && j>=0 && j<50 && seen[j*50+i]) return true;
  return false;
}

// Check the real component before and after the proposed change, including
// every remaining energy consumer and all three working tiles of this Source.
function safe(data,type,p,old) {
  if (data.south) return require('e38.migration').safe(data,type,p,old);
  const before = layout.component(data);
  const structures = data.structures.filter(o=>o!==old);
  const spawn = structures.find(o=>o.structureType==='spawn' && layout.active(o));
  if (!spawn) return false;
  const block = type && type!=='road' && type!=='rampart';
  const after = layout.component({...data,structures,spawn},block ? [p] : []);
  if (before.some((v,i)=>v && !after[i] && (i<50 || i>=2450 || i%50===0 || i%50===49))) return false;
  return [29,30,31].every(y=>after[y*50+11]) && adjacent(after,[15,6],3) &&
    (!type || adjacent(after,p,neutral(type)||type==='rampart'?3:1)) &&
    structures.every(o=>!o.my || ['controller','rampart','road'].includes(o.structureType) ||
      adjacent(after,[o.pos.x,o.pos.y]));
}

function vacant(data,type,p,old) {
  if (data.south) return require('e38.migration').vacant(data,type,p,old);
  return has(data.plan.target[type],p) && !(data.terrain.get(...p)&TERRAIN_MASK_WALL) &&
    !data.natural.some(o=>layout.same(o.pos,p)) &&
    data.structures.every(o=>o===old || !layout.same(o.pos,p) ||
      o.structureType==='rampart' && o.my && type!=='constructedWall' && type!=='rampart');
}

const core = ['spawn','extension','tower'];
function choose(data,offset) {
  const {structures,room} = data;
  const {target,retire} = data.plan;
  const at = (t,p) => data.built[t]?.has(key(p));
  const old = t => retire[t].find(p=>data.tiles ?
    data.tiles.get(key(p))?.some(o=>o.structureType===t) : layout.at(structures,p,t));
  const roomFor = t => (data.counts ? data.counts[t]||0 :
    structures.filter(o=>o.structureType===t).length) < limit(room,t);
  const free = t => {
    const points = data.stage7?.[t] || target[t];
    for (let i=0;i<points.length;i++) {
      const p=points[(i+offset)%points.length];
      if (!at(t,p) && vacant(data,t,p)) return p;
    }
  };
  // Use the extra RCL quota before touching any working building.
  if (!data.storage) return {type:'storage',to:target.storage[0]};
  const priorities=data.stage7 && control.flag('e22s38Rush') ? ['tower','spawn','extension'] : core;
  for (const type of [...priorities,'terminal','road']) {
    const to = roomFor(type) && free(type);
    if (to) return {type,to};
  }
  if (data.stage7) return require('e38.migration').additions(data,free,roomFor);
  for (const type of ['spawn','tower','extension']) {
    const from = old(type);
    if (!from) continue;
    const to = free(type);
    if (!to || roomFor(type)) return {wait:'CORE_CONFLICT',type,from};
    return {remove:type,from,type,to};
  }
  if (data.south) return require('e38.migration').finish(data,free,roomFor,old);
  const road = old('road');
  if (road) return {remove:'road',from:road};
  for (const type of ['link','lab','factory','powerSpawn','nuker','rampart','constructedWall']) {
    if (['rampart','constructedWall'].includes(type) && !control.flag('autoFortify')) continue;
    const to = roomFor(type) && free(type);
    if (to) return {type,to};
  }
  if (control.flag('autoFortify')) {
    // Open replacement gates before sealing the old ones. Keep the shield over
    // the old Storage until it is empty and gone.
    for (const remove of ['constructedWall','rampart']) {
      const from = retire[remove].find(p=>at(remove,p) && !at('storage',p));
      if (!from) continue;
      const type = remove==='constructedWall'?'rampart':'constructedWall';
      return has(target[type],from) ? {remove,from,type,to:from} : {remove,from};
    }
  }
  const from = old('storage');
  if (from) return {remove:'storage',from,type:'storage',to:target.storage[0]};
}

function retirement(data,s,old,job) {
  const {structures,room}=data;
  const {remove,from}=job;
  const name=room.name;
  const {target,retire}=data.plan;
  if (data.south && room.controller.level<8) return 'RCL8_WAIT';
  if (!has(retire[remove],from) || has(target[remove],from) || !old?.id ||
      old.pos.roomName!==name || (!neutral(remove) && !layout.active(old)) ||
      Game.getObjectById(old.id)?.id!==old.id) return 'UNSAFE_RETIREMENT';
  const others = t => structures.filter(o=>o!==old && o.structureType===t && layout.active(o));
  if (!others('spawn').length || others('spawn').some(o=>o.spawning) || old.spawning ||
      Memory.colonies?.[name]?.spawnIntents?.some(i=>i.tick===Game.time)) return 'SPAWN_BUSY';
  if (!(room.energyAvailable >= room.energyCapacityAvailable) ||
      (['spawn','extension'].includes(remove) && room.energyAvailable-energy(old)<2300)) return 'REFILL_FIRST';
  if (remove!=='storage' && energy(data.storage)+energy(room.terminal)<10000) return 'STOCK_RESERVE';
  if (core.includes(remove) && others(remove).length < limit(room,remove)-1) return 'CAPACITY_FIRST';
  if (others('tower').filter(o=>energy(o)>=600).length<2) return 'DEFENSE_RESERVE';
  if (remove==='spawn' && !others('spawn').some(o=>has(target.spawn,[o.pos.x,o.pos.y]) &&
      o.store.getFreeCapacity(RESOURCE_ENERGY)===0)) return 'SPAWN_NOT_READY';
  if (remove==='storage') {
    const terminal = room.terminal;
    if (!layout.active(terminal) || !layout.same(terminal.pos,target.terminal[0])) return 'TERMINAL_REQUIRED';
    s.drain = true;
    if (old.store.getUsedCapacity()!==0) {
      s.nextAt=Game.time+100;
      return 'DRAIN_STORAGE';
    }
    if (energy(terminal)<40000) return 'TERMINAL_RESERVE';
  }
  if (room.lookForAt(LOOK_CREEPS,...from).length) return 'OCCUPIED';
}

exports.run = function(data,s,ready,act) {
  const {room,structures,sites}=data;
  if (!enabled(room)) return 'PAUSED';
  if (!control.hasCpu()) return 'CPU_WAIT';
  const name=room.name;
  data.plan=plans[name];
  const {source,controller,target}=data.plan;
  data.south=name==='E22S38';
  if (!data.spawn || data.sources.length!==1 || !layout.same(data.sources[0].pos,source) ||
      !layout.same(room.controller.pos,controller) || !(room.controller.ticksToDowngrade>=10000) ||
      room.find(FIND_HOSTILE_CREEPS).length || room.find(FIND_HOSTILE_POWER_CREEPS).length) {
    delete s.health;
    return 'UNSAFE_ROOM';
  }
  if (data.budget && !data.budget()) return 'CPU_WAIT';
  const producing = healthy(room,s);
  if (!ready) return 'OBSERVING_INTENT';
  if (sites.length) {
    if (data.south) s.nextAt=Game.time+20;
    return 'BUILDING';
  }
  if (Object.keys(Game.constructionSites).length>=90) return 'SITE_LIMIT';
  if (room.energyAvailable<Math.max(500,room.energyCapacityAvailable*0.65)) return 'ENERGY_RESERVE';
  if (!producing && !s.job) return 'VERIFY_ECONOMY';
  if (s.job && data.south && room.controller.level===7 && s.job.level===8) return 'RCL8_WAIT';
  if (s.job) {
    const {type,to}=s.job;
    const built=layout.at(structures,to,type);
    if (built) {
      if (!neutral(type) && !layout.active(built)) return 'WAIT_ACTIVE';
      if (core.includes(type) && (room.energyAvailable<room.energyCapacityAvailable ||
          type==='tower' && energy(built)<600)) return 'REFILL_REPLACEMENT';
      if ((type==='rampart'||type==='constructedWall') && built.hits<10000) return 'FORTIFY_FIRST';
      if (type==='storage') delete s.drain;
      delete s.job;
      delete s.retry;
      s.nextAt=Game.time+5;
      return 'CONFIRMED';
    }
  }
  if (data.south) require('e38.migration').index(data);
  if (!s.job) {
    data.built={};
    for (const o of structures) {
      const t=o.structureType;
      if (!target[t] || (!neutral(t) && !layout.active(o))) continue;
      (data.built[t] ||= new Set()).add(o.pos.y*50+o.pos.x);
    }
    s.level=room.controller.level;
    const phase=data.stage7 || target;
    s.matched=0;
    s.goal=0;
    for (const [t,ps] of Object.entries(phase)) {
      s.goal+=Math.min(limit(room,t),ps.length);
      for (const p of ps) if (data.built[t]?.has(key(p))) s.matched++;
    }
    if (data.budget && !data.budget()) return 'CPU_WAIT';
  }
  const next = s.job || choose(data,s.offset||0);
  if (data.budget && !data.budget()) return 'CPU_WAIT';
  s.next=next;
  if (!next) {
    s.nextAt=Game.time+100;
    return s.matched===s.goal ? 'AT_LEVEL_TARGET' : 'CHECK_CONFLICTS';
  }
  const {remove,from,type,to}=next;
  if (s.job && remove) return 'INVALID_JOB';
  if (next.wait) return next.wait;
  if (type==='spawn' && !control.flag('autoBuildSpawn')) return 'SPAWN_PAUSED';
  if ([remove,type].some(t=>['rampart','constructedWall'].includes(t)) &&
      !control.flag('autoFortify')) return 'FORTIFY_PAUSED';
  const old=remove && layout.at(structures,from,remove);
  // An accepted destroy is not proof of removal. Never schedule a second
  // retirement while an existing replacement is unresolved.
  if (next.oldId && structures.some(o=>o.id===next.oldId)) return 'RETIRE_NOT_CONFIRMED';
  if (type && !vacant(data,type,to,old)) return 'TILE_CONFLICT';
  if (remove) {
    const wait=retirement(data,s,old,next);
    if (wait) return wait;
  }
  if (type && structures.filter(o=>o!==old && o.structureType===type).length>=limit(room,type))
    return 'RCL_LIMIT';
  const id=[remove,from,type,to].join('/');
  if (s.retry?.id!==id) s.retry={id,count:0};
  if (s.retry.count>=4) return 'RETRY_LIMIT';
  if (type && type!=='road' && room.lookForAt(LOOK_CREEPS,...to).length) return 'OCCUPIED';
  if (!control.hasCpu()) return 'CPU_WAIT';
  const path=safe(data,type,to,old);
  if (path===undefined) return 'CPU_WAIT';
  if (!path) {
    // A later destination may be accessible before an old road lane is clear.
    if (!s.job && type) s.offset=(target[type].indexOf(to)+1)%target[type].length;
    s.nextAt=Game.time+25;
    return 'PATH_BLOCKED';
  }
  if (!control.hasCpu() || data.budget && !data.budget()) return 'CPU_WAIT';
  const code=old ? old.destroy() : type==='spawn' ?
    room.createConstructionSite(...to,type,name+'-'+to.join('-')) : room.createConstructionSite(...to,type);
  act(old?'destroy':'create',remove||type,from||to,code,old?.id);
  s.retry.count++;
  if (code!==OK) {
    s.nextAt=Game.time+50*s.retry.count;
    return 'API_REJECTED';
  }
  if (type) s.job={type,to,level:room.controller.level,oldId:old?.id || next.oldId};
  delete s.offset;
  s.nextAt=Game.time+5;
  return old?'RETIRING':'SITE_REQUESTED';
};
