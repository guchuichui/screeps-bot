const config = require('expansion.config');
const control = require('expansion.control');
const layout = require('stage04.layout');
const target = require('home.blueprint');
const current = require('stage04.plan-b');
const migration = require('home.migration');
const key = ([x, y]) => 50 * y + x;
const matches = (o, p) => layout.same(o.pos, p);
const tiles = Object.fromEntries(Object.entries(target).map(([type, points]) => [type, new Set(points.map(key))]));
const planned = o => tiles[o.structureType]?.has(o.pos.y * 50 + o.pos.x);
const managed = room => config.homeBlueprint && room.name === 'E22S36' && room.name === config.homeRoom &&
  Game.shard?.name === 'shard3' && room.controller?.my;
const active = room => managed(room) && !control.stopped() && !config.homeConstructionHold &&
  !Memory.expansion?.stage04Paused && control.flag('autoRcl7');
const safe = room => room.controller.level >= 7 && room.controller.ticksToDowngrade >= 10000 &&
  !room.find(FIND_HOSTILE_CREEPS).length && !room.find(FIND_HOSTILE_POWER_CREEPS).length;
const surplus = room => room.energyAvailable >= Math.max(3750, room.energyCapacityAvailable * 0.8) &&
  room.storage?.my && room.storage.store[RESOURCE_ENERGY] >= config.homeSupportStorageReserve;
const controllerTile = target.link.find(([x, y]) => x === 15 && y === 38);
const core = current.links.slice(0, 3);
const targetCount = Object.values(target).reduce((n,list)=>n+list.length,0);
const north = target.rampart.filter(p => p[1] < 10).reverse();
// Replace the outer layer first. Keep the inner wall until BOTH outer
// gates are private and fortified, including the diagonal approach.
const south = [[29,46],[30,46],[29,45],[30,45]];
const roads = [...target.road].sort((a,b) => rank(a)-rank(b));
function rank([x,y]) {
  if (x === 23 && y === 23) return 999;
  if (x <= 28 && y >= 32) return 28 - x;
  if (y <= 28 && x >= 29) return 20 + Math.abs(y-25);
  if (y >= 32 && y <= 37) return 50 + Math.abs(x-30);
  return 80;
}
exports.managed = managed;
exports.active = active;
exports.planned = planned;
exports.controllerTile = controllerTile;
exports.roadDuty = room => active(room) && control.flag('towerRoads') && room.controller.level >= 7;

// The old queues must stay disabled even when the new queue is paused.
exports.allowBuild = function (room, site) {
  if (!managed(room)) return true;
  if (require('home.rescue').active() && active(room) && control.flag('homeRescue')) {
    return planned(site) || site.structureType===STRUCTURE_RAMPART &&
      ['tower','storage','spawn'].some(t=>target[t].some(p=>matches(site,p)));
  }
  if (!active(room) || !safe(room) || !planned(site) || room.energyAvailable < 3750) return false;
  if (['rampart','constructedWall'].includes(site.structureType) && !control.flag('autoFortify')) return false;
  const state = Memory.expansion?.stage04?.home;
  if (state?.migration) {
    const job = state.migration;
    if (site.structureType !== job.type || !matches(site,job.to) ||
        room.find(FIND_MY_SPAWNS).some(s=>s.spawning)) return false;
    // Recover lost capacity first. Expensive optional construction yields
    // to upgrading if observed upgrade progress stops.
    if (job.type === STRUCTURE_EXTENSION) return room.energyAvailable === room.energyCapacityAvailable;
    if (!(state.migrationHealth?.upgradeAt >= Game.time-150)) return false;
  }
  return site.structureType === STRUCTURE_RAMPART || surplus(room) &&
    !room.find(FIND_MY_SPAWNS).some(s=>s.spawning);
};

function usableGate(data, p, hits) {
  const o = layout.at(data.structures, p, STRUCTURE_RAMPART);
  return o?.my && !o.isPublic && o.hits >= hits;
}
function existing(data, type, tile) {
  const o = layout.at(data.structures, tile, type);
  return o && (type === STRUCTURE_WALL || type === STRUCTURE_ROAD || layout.active(o)) ? o : null;
}

// Track a bounded failure history per tile. A successful API call is not
// completion. Only a real building (reinforced for gates) clears its retries.
function issue(data, state, type, tile, note, remove) {
  const [x,y] = tile, room = data.room;
  if (!tiles[type]?.has(key(tile))) return 'OUTSIDE_BLUEPRINT';
  const id = type + '/' + key(tile);
  const retry = state.retries[id];
  if (retry?.attempts >= config.maxSiteAttempts) return 'ATTEMPTS_EXHAUSTED';
  if (retry?.next > Game.time) return 'BACKOFF';
  if (!control.hasCpu()) return 'CPU_WAIT';
  if (remove) {
    const wall = type === STRUCTURE_RAMPART && remove.structureType === STRUCTURE_WALL &&
      south.some(p => key(p) === key(tile)) && !remove.owner;
    if (!wall || !matches(remove,tile) || remove.pos.roomName !== room.name ||
        !remove.id || Game.getObjectById(remove.id)?.id !== remove.id || !safe(room)) return 'RETIREMENT_BLOCKED';
    const code = remove.destroy();
    note('destroy', remove.structureType, tile, code, remove.id);
    state.retries[id] = { attempts: (retry?.attempts || 0)+1, next: Game.time+(code === OK ? 5 : 100) };
    if (code === OK) return 'REPLACEMENT_PENDING';
    return 'RETIREMENT_REJECTED';
  }
  if (!layout.legal(data, tile)) return 'OCCUPIED';
  const limit = CONTROLLER_STRUCTURES[type]?.[room.controller.level] || 0;
  const used = data.structures.concat(data.sites).filter(s => s.structureType === type).length;
  if (used >= limit) return 'RCL_LIMIT';
  if (![STRUCTURE_ROAD,STRUCTURE_RAMPART].includes(type)) {
    if (room.lookForAt(LOOK_CREEPS,x,y).length) return 'TILE_BUSY';
    if (!layout.connected(data,[tile],layout.component(data))) return 'PATH_GUARD';
  }
  if (!control.hasCpu()) return 'CPU_WAIT';
  const code = type === STRUCTURE_SPAWN ? room.createConstructionSite(x,y,type,room.name+'-'+x+'-'+y) :
    room.createConstructionSite(x,y,type);
  note('create',type,tile,code);
  const attempts = (retry?.attempts || 0) + 1;
  state.retries[id] = { attempts, next: Game.time + 100 * attempts };
  return code === OK ? 'SITE_REQUESTED' : 'SITE_REJECTED';
}

exports.run = function (data, state, defense, population, note, ready) {
  const room = data.room;
  state.plan = 'E22S36_RCL8_85178759';
  if (require('home.rescue').active()) {
    state.phase='RESCUE';
    state.linksReady=false;
    return Memory.expansion.stage04.rescue.reason || 'RESCUE';
  }
  state.phase = 'BLUEPRINT';
  state.retries ||= {};
  state.linksReady = core.every(p => existing(data,STRUCTURE_LINK,p)) && layout.active(room.storage);
  const built = new Set();
  for (const s of data.structures) {
    if (!planned(s) || (s.structureType === STRUCTURE_RAMPART && (!s.my || s.isPublic))) continue;
    const id = s.structureType + '/' + (s.pos.y * 50 + s.pos.x);
    built.add(id);
    if (s.structureType !== STRUCTURE_RAMPART || s.hits >= 5000) delete state.retries[id];
  }
  state.progress = { tick: Game.time, built: built.size, total: targetCount,
    roads: target.road.filter(p => built.has('road/'+key(p))).length, roadTarget: roads.length };
  defense.tick = Game.time;
  defense.total = target.constructedWall.length + target.rampart.length;
  defense.built = target.constructedWall.filter(p => existing(data,STRUCTURE_WALL,p)).length +
    target.rampart.filter(p => usableGate(data,p,1)).length;
  defense.reason = defense.built === defense.total ? 'LINE_BUILT' : 'BLUEPRINT_PENDING';
  if (!active(room)) return 'PAUSED';
  if (!safe(room)) return 'RCL_DOWNGRADE_OR_THREAT';
  const towers = data.structures.filter(o=>o.structureType === STRUCTURE_TOWER && layout.active(o));
  const spawns = data.structures.filter(o=>o.structureType === STRUCTURE_SPAWN && layout.active(o));
  migration.observe(state, room);
  const order = (type,p,remove) => {
    state.target = { type, x:p[0], y:p[1] };
    return issue(data,state,type,p,note,remove);
  };
  // A retired building owns the queue across resets, even if another road decays.
  if (state.migration) return migration.resume(data,state,order,ready);
  if (spawns.length < 2 || !layout.active(room.storage) || towers.length < 3 ||
      population.workers < 4 || population.work < 10 || room.energyAvailable < 3750) return 'PRODUCTION_RESERVE';
  const full = room.energyAvailable === room.energyCapacityAvailable && !spawns.some(s=>s.spawning) &&
    !Memory.expansion.telemetryCounters?.spawnEvents?.some(e=>e.room===room.name && e.tick===Game.time && e.scheduled);
  const stats = Memory.expansion.telemetryCounters?.rooms?.[room.name];
  const harvest = stats?.ownedHarvestAmountEvents;
  const prev = state.economy;
  const recent = stats?.eventLogStatus === 'covered' && stats.lastEventTick >= Game.time-3 &&
    prev?.epoch === stats.epoch && prev?.tick >= Game.time-15 && harvest >= prev.harvest;
  state.economy = { tick:Game.time, epoch:stats?.epoch, harvest,
    harvestedAt: recent ? (harvest > prev.harvest ? Game.time : prev.harvestedAt) : null };
  if (!ready || data.sites.some(s=>s.my) || Object.keys(Game.constructionSites).length >= 90) return 'SITE_WAIT';
  const canReplace = full && recent && state.economy.harvestedAt >= Game.time-150 && surplus(room) && towers.every(o=>o.store[RESOURCE_ENERGY]>=800) &&
    population.workers >= 6 && population.work >= 20 && state.linksReady;
  // Put a paved route to the upgrade area first, even if an old defense
  // queue exhausted its retries. Do not reserve work for every worker.
  const free = (type,p) => {
    const retry = state.retries[type+'/'+key(p)];
    return !(retry?.next > Game.time) && !(retry?.attempts >= config.maxSiteAttempts) && layout.legal(data,p);
  };
  const availableRoad = p => free(STRUCTURE_ROAD,p);
  const road = roads.find(availableRoad);
  const gates = [...north,...south];
  const weak = gates.find(p => existing(data,STRUCTURE_RAMPART,p) && !usableGate(data,p,5000));
  if (weak) defense.reason = 'REINFORCE';
  if (weak && control.flag('autoFortify') && !existing(data,STRUCTURE_RAMPART,weak).isPublic)
    return 'REINFORCE';
  const bridge = road && rank(road) === 0 && surplus(room);
  const fortify = control.flag('autoFortify');
  if (fortify && !weak && !bridge) {
    for (const p of gates) {
      if (usableGate(data,p,5000)) continue;
      const wall = existing(data,STRUCTURE_WALL,p);
      if (wall) {
        if (!canReplace || !south.some(q => key(q) === key(p))) break;
        if (p[1] === 45 && !south.slice(0,2).every(q=>usableGate(data,q,10000))) {
          defense.reason = 'OUTER_GATE_RESERVE'; break;
        }
        if (p[1] === 46 && !south.slice(2).every(q=>existing(data,STRUCTURE_WALL,q) ||
            usableGate(data,q,10000))) break;
        if (!layout.connected(data) || data.sites.some(s=>matches(s,p))) break;
      }
      const result = order(STRUCTURE_RAMPART,p,wall);
      defense.reason = result;
      if (result === 'SITE_REQUESTED' || result === 'REPLACEMENT_PENDING' || state.pending) return result;
      break;
    }
  }
  if (!surplus(room)) return 'STORAGE_OR_ENERGY_RESERVE';
  // Close the old passage only after the new one has been verified live.
  if (fortify && south.every(p=>usableGate(data,p,10000))) {
    const wall = target.constructedWall.find(p=>free(STRUCTURE_WALL,p));
    if (wall && canReplace) {
      const result = order(STRUCTURE_WALL,wall);
      if (state.pending || result === 'SITE_REQUESTED') return result;
      defense.reason = result;
    }
  }
  if (road) return order(STRUCTURE_ROAD,road);
  // Backoff or an exhausted retry budget is not evidence of a finished road.
  if (!migration.roadsReady(data,state)) return 'ROAD_INCOMPLETE';
  const limit = CONTROLLER_STRUCTURES.link[room.controller.level];
  const links = data.structures.filter(s=>s.structureType===STRUCTURE_LINK);
  if (!existing(data,STRUCTURE_LINK,controllerTile) && layout.legal(data,controllerTile)) {
    if (links.length < limit && free(STRUCTURE_LINK,controllerTile)) {
      const result = order(STRUCTURE_LINK,controllerTile);
      if (result !== 'PATH_GUARD' && result !== 'TILE_BUSY') return result;
    }
  }
  // Respect live quotas at both levels. Never consume the last free slot
  // by removing a working Spawn, Extension, Tower or a productive Link.
  for (const type of ['spawn','tower','extension','lab','terminal','factory','powerSpawn','nuker']) {
    const cap = CONTROLLER_STRUCTURES[type]?.[room.controller.level] || 0;
    if (data.structures.filter(s=>s.structureType===type).length >= cap) continue;
    if (!full || room.storage.store[RESOURCE_ENERGY] < 20000) break;
    const tile = target[type].find(p => free(type,p));
    if (tile) {
      const result = order(type,tile);
      if (result !== 'PATH_GUARD' && result !== 'TILE_BUSY') return result;
      state.retries[type+'/'+key(tile)] = { attempts:0, next:Game.time+250 };
    }
  }
  delete state.target;
  return migration.start(data,state,population,note,canReplace,core);
};
