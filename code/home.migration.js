// E22S36 only. The blueprint describes destinations, never permission to retire
// arbitrary occupants. One persisted replacement owns the construction queue.
const config = require('expansion.config');
const control = require('expansion.control');
const layout = require('stage04.layout');
const target = require('home.blueprint');
const previous = require('stage04.plan-b');
const id = ([x,y]) => y * 50 + x;
const includes = (points,p) => points.some(q => id(q) === id(p));
const at = (data,type,p) => layout.at(data.structures,p,type);
const count = (data,type) => data.structures.filter(o => o.structureType === type && layout.active(o)).length;
const labMoves = [
  [[35,36],[33,39]], [[34,37],[32,40]], [[36,37],[33,40]],
  [[35,38],[35,40]], [[36,39],[34,41]]
];
const roadExtensions = [...previous.extensions,...previous.retainedExtensions].filter(p =>
  !includes(target.extension,p) && includes(target.road,p));
const moves = [
  ['link',[31,18],target.link.find(([x,y])=>x===15 && y===38)],
  ...labMoves.map(([from,to])=>['lab',from,to]),
  ['terminal',previous.terminal,target.terminal[0]],
  ...roadExtensions.map(from=>['extension',from]),
  ['extension',[32,35]], // frees the new Factory tile
  ['factory',previous.factory,target.factory[0]]
];

exports.roadsReady = function (data,state) {
  const occupied = new Set(data.structures.filter(o => o.structureType === STRUCTURE_ROAD ||
    (layout.active(o) && ['extension','link','tower','lab','terminal','factory','storage','spawn'].includes(o.structureType)))
    .map(o=>o.pos.y*50+o.pos.x));
  const missing = target.road.find(p=>!occupied.has(id(p)));
  state.roadCheck = {tick:Game.time, missing, built:state.progress.roads,
    blocked:target.road.filter(p=>occupied.has(id(p))).length-state.progress.roads};
  return !missing && !data.sites.length;
};

// Compare real events only within a fresh, monotone observation window.
exports.observe = function (state,room) {
  const row = Memory.expansion.telemetryCounters?.rooms?.[room.name];
  const prev = state.migrationHealth;
  const now = {tick:Game.time, epoch:row?.epoch, harvest:row?.ownedHarvestAmountEvents,
    upgrade:row?.upgradeControlPointEvents, delivery:row?.economyRoleEvents?.worker?.deliveredEnergy};
  if (!now.epoch || row.eventLogStatus !== 'covered' || !(row.lastEventTick >= Game.time-3) ||
      ![now.harvest,now.upgrade,now.delivery].every(Number.isFinite)) {
    delete state.migrationHealth;
    return;
  }
  if (prev?.epoch === now.epoch && prev.tick >= Game.time-15 &&
      now.harvest >= prev.harvest && now.upgrade >= prev.upgrade && now.delivery >= prev.delivery) {
    for (const k of ['harvest','upgrade','delivery'])
      now[k+'At'] = now[k] > prev[k] ? Game.time : prev[k+'At'];
  }
  state.migrationHealth = now;
};

function producing(room) {
  return room.find(FIND_MY_SPAWNS).some(s=>s.spawning) ||
    Memory.expansion.telemetryCounters?.spawnEvents?.some(e=>e.room===room.name && e.tick===Game.time && e.scheduled) ||
    Object.values(Memory.expansion.tasks || {}).some(t=>t.homeRoom===room.name &&
      (t.spawnIntentAt===Game.time || t.pioneerIntentAt===Game.time));
}

function empty(o) {
  if (!o.store || o.cooldown !== 0 || o.effects?.length) return false;
  // Limited stores (lab/link) can return null without a resource argument.
  if (o.structureType === 'lab' || o.structureType === 'link')
    return o.store.getUsedCapacity(RESOURCE_ENERGY) === 0 && !o.mineralType &&
      !Object.values(o.store).some(v=>typeof v==='number' && v>0);
  return o.store.getUsedCapacity() === 0;
}

function productionSafe(data,state,o) {
  const room = data.room;
  const cap = CONTROLLER_STRUCTURES.extension[room.controller.level];
  if (count(data,'extension') !== cap || room.energyAvailable !== room.energyCapacityAvailable ||
      producing(room)) return false;
  const cost = parts=>parts.reduce((n,p)=>n+BODYPART_COST[p],0);
  const floor = Math.max(3750, cost(require('starter.colony').workerBody(Infinity)),
    cost(require('starter.defender').body(Infinity)), config.maxPioneerBodyCost,
    BODYPART_COST[CLAIM]+5*BODYPART_COST[MOVE]);
  const loss = o.structureType==='extension' ? o.store?.getCapacity(RESOURCE_ENERGY) : 0;
  if (o.structureType==='extension' && (!(loss>0) || o.store.getUsedCapacity(RESOURCE_ENERGY)!==loss)) return false;
  const projected = room.energyAvailable-loss;
  state.productionReserve = {tick:Game.time, floor, projected, capacity:room.energyCapacityAvailable};
  return projected >= floor && projected >= 5500;
}

function candidate(data) {
  for (const [type,from,preferred] of moves) {
    const o = at(data,type,from);
    if (!o) continue;
    if (type==='link' && layout.active(at(data,type,preferred))) continue;
    const to = preferred && !at(data,type,preferred) ? preferred :
      target[type].find(p=>layout.legal(data,p));
    return {type,from,to,o};
  }
}

exports.start = function (data,state,population,note,canReplace,core) {
  const room = data.room;
  if (!control.flag('autoHomeMigration')) return 'MIGRATION_DISABLED';
  if (room.name!=='E22S36' || Game.shard?.name!=='shard3' || !room.controller?.my ||
      state.migration || state.pending || state.roadCheck?.tick!==Game.time || state.roadCheck.missing ||
      state.progress.roads<109) return 'MIGRATION_LAYOUT_WAIT';
  const next = candidate(data);
  if (!next) { delete state.migrationCheck; return 'MIGRATION_COMPLETE'; }
  const {type,from,to,o} = next;
  state.migrationCheck = {tick:Game.time,type,from,to};
  const health = state.migrationHealth;
  if (!canReplace || population.workers < 8 || population.work < 30 || !health ||
      !(health.harvestAt >= Game.time-150 && health.upgradeAt >= Game.time-150 &&
        health.deliveryAt >= Game.time-300) || room.controller.ticksToDowngrade < 20000 ||
      !productionSafe(data,state,o)) return 'MIGRATION_ECONOMY_WAIT';
  if (state.lastMigration && (Game.time < state.lastMigration.finished+150 ||
      health.upgradeAt <= state.lastMigration.finished)) return 'MIGRATION_RECOVERY';
  if (!(room.storage.store[RESOURCE_ENERGY] > config.homeMigrationReserve)) return 'MIGRATION_STOCKPILE';
  if (!o.id || !layout.active(o) || o.pos.roomName !== room.name || !layout.same(o.pos,from) ||
      Game.getObjectById(o.id)?.id !== o.id || includes(target[type],from) || !to || !includes(target[type],to) ||
      count(data,type) !== CONTROLLER_STRUCTURES[type][room.controller.level] ||
      !layout.legal(data,to) || room.lookForAt(LOOK_CREEPS,...to).length ||
      state.retries[type+'/'+id(to)] || data.sites.length) return 'MIGRATION_TILE_WAIT';
  if (type==='terminal' && (!Game.market?.orders || Object.values(Game.market.orders).some(order=>
      order.roomName===room.name && order.remainingAmount>0))) return 'MIGRATION_MARKET_ORDER';
  if (type!=='extension' && !empty(o)) return 'MIGRATION_IN_USE';
  if (type==='link') {
    const links = Memory.expansion.telemetryCounters.links;
    if (links?.[o.id]?.verifiedSendEvents !== 0 || !core.slice(0,2).every(p=>
        links?.[at(data,'link',p)?.id]?.verifiedSendEvents > 0)) return 'MIGRATION_LINK_IN_USE';
  }
  const actors = Object.values(Memory.expansion.telemetryCounters.harvestActors || {});
  if (data.sources.length!==2 || !data.sources.every(source=>actors.some(event=>
      event.sourceId===source.id && event.room===room.name && event.ownerConfirmed &&
      event.tick>=Game.time-100))) return 'MIGRATION_SOURCE_WAIT';
  const attempt = state.retirement;
  if (attempt?.id===o.id && attempt.attempts>=config.maxSiteAttempts) return 'MIGRATION_REVIEW';
  if (!control.hasCpu() || !layout.connected(data,[to],layout.component(data)) || !control.hasCpu())
    return 'MIGRATION_PATH_OR_CPU';
  const job = {type,from,to,id:o.id,started:Game.time,count:count(data,type),capacity:room.energyCapacityAvailable};
  state.retirement = {id:o.id,attempts:attempt?.id===o.id ? attempt.attempts+1 : 1};
  state.migration = job;
  const code = o.destroy();
  note('destroy',type,from,code,o.id);
  if (code!==OK) { delete state.migration; return 'MIGRATION_RETIRE_REJECTED'; }
  // Reconcile the intent on the next planning tick. A still-present object
  // keeps its pending lock until the existing confirmation timeout.
  state.nextAt = Game.time+5;
  return 'MIGRATION_RETIRING';
};

exports.resume = function (data,state,order,ready) {
  const room = data.room, job = state.migration;
  const {type,from,to} = job;
  state.phase = 'REPLACE_ONE';
  if (!moves.some(([kind,p])=>kind===type && id(p)===id(from)) ||
      !includes(target[type],to)) return 'MIGRATION_REVIEW';
  if (at(data,type,from) || Game.getObjectById(job.id)) {
    if (!ready || Game.time===job.started) return 'MIGRATION_RETIRING';
    // A rejected intent cannot authorize a different removal. Revalidate the
    // same live object on a later pass through the full preflight.
    if (at(data,type,from)?.id !== job.id) return 'MIGRATION_REVIEW';
    delete state.migration;
    return 'MIGRATION_NOT_REMOVED';
  }
  const replacement = at(data,type,to);
  if (replacement) {
    if (!layout.active(replacement) || count(data,type)<job.count ||
        room.energyCapacityAvailable<job.capacity || room.energyAvailable!==room.energyCapacityAvailable ||
        producing(room)) return 'MIGRATION_VERIFY';
    if (type==='extension' && (replacement.store.getFreeCapacity(RESOURCE_ENERGY)!==0 ||
        !(replacement.store.getUsedCapacity(RESOURCE_ENERGY)>0))) return 'MIGRATION_REFILL';
    state.lastMigration = {...job,finished:Game.time,replacement:replacement.id};
    state.migrated = (state.migrated||0)+1;
    delete state.migration;
    delete state.retirement;
    delete state.migrationCheck;
    return 'MIGRATION_RESTORED';
  }
  const site = layout.at(data.sites,to,type);
  if (site?.my) {
    if (job.progress!==site.progress) { job.progress=site.progress; job.progressAt=Game.time; }
    return Game.time-job.progressAt>500 ? 'MIGRATION_BUILD_STALLED' : 'MIGRATION_BUILDING';
  }
  if (!ready || data.sites.length || Object.keys(Game.constructionSites).length>=90) return 'MIGRATION_SITE_WAIT';
  if (!data.spawn || !data.storage || count(data,type)!==job.count-1) return 'MIGRATION_COUNT_CHANGED';
  const result = order(type,to);
  if (result==='TILE_BUSY') {
    job.busySince ??= Game.time;
    if (Game.time-job.busySince<150) return 'MIGRATION_TILE_BUSY';
  } else delete job.busySince;
  if (!['OCCUPIED','ATTEMPTS_EXHAUSTED','PATH_GUARD','TILE_BUSY'].includes(result)) return 'MIGRATION_'+result;
  // Keep the lock. Recover on a different approved tile if an intent failed
  // repeatedly or another structure now occupies the original destination.
  if (!['extension','lab'].includes(type)) return 'MIGRATION_REVIEW';
  const alternative = target[type].find(p=>id(p)!==id(to) && layout.legal(data,p) &&
    !state.retries[type+'/'+id(p)] && !job.skipped?.includes(id(p)));
  if (!alternative || (job.skipped?.length||0)>=2) return 'MIGRATION_REVIEW';
  (job.skipped ||= []).push(id(to));
  delete job.busySince;
  job.to = alternative;
  return 'MIGRATION_ALTERNATE';
};
