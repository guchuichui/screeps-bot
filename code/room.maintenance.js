const perimeter = require('defense.perimeter');
const travel = require('expansion.travel');
const construction = require('home.construction');
const control = require('expansion.control');

// Use observed hits, including after resets and damage. No permanent job
// assignment to a particular gate, worker, or tower.
const handoff = 10000;
// Home usually stops banking at its support reserve. Only increase the
// targets there after production capacity and immediate energy have recovered.
const stocked = room => room.storage?.store[RESOURCE_ENERGY] >= 50000 ||
  (room.name === 'E22S36' && room.controller.level >= 7 && room.energyCapacityAvailable >= 3750 &&
    room.energyAvailable >= room.energyCapacityAvailable * 0.8 &&
    room.storage?.store[RESOURCE_ENERGY] >= require('expansion.config').homeSupportStorageReserve);
const goal = room => room.controller.level >= 6 ?
  (stocked(room) ? 200000 : 100000) : 10000;
const towerDuty = room => perimeter.enabled(room) && control.flag('towerRamparts');
exports.towerDuty = towerDuty;
exports.towerTarget = (room,s) => s.my && s.structureType === STRUCTURE_RAMPART &&
  s.hits >= handoff && s.hits < Math.min(goal(room),s.hitsMax);

// Home workers act before towers, colony workers afterwards. Share accepted
// intents for this tick so an emergency repair never spends twice.
let repairTick;
const repairs = new Set();
exports.claimed = s => repairTick === Game.time && repairs.has(s.id);
exports.mark = s => {
  if (repairTick !== Game.time) { repairTick = Game.time; repairs.clear(); }
  repairs.add(s.id);
};

// Both building and repairing work from range 3. A blocked target should
// never keep a worker from attempting another job in this room.
function perform(creep, target, method, label) {
  const mem = creep.memory;
  if (mem.workBlock && mem.workBlock.id === target.id && mem.workBlock.until > Game.time) return false;
  const code = creep[method](target);
  if (code === OK) {
    if (method === 'repair' && target.structureType === STRUCTURE_RAMPART) exports.mark(target);
    delete mem.workApproach;
    travel.record(creep, label, code);
    return true;
  }
  if (code !== ERR_NOT_IN_RANGE) return false;
  const pos = creep.pos.y * 50 + creep.pos.x;
  const last = mem.workApproach;
  const stalled = last?.id === target.id && last.pos === pos && last.tick === Game.time - 1 && !creep.fatigue
    ? last.stalled + 1 : 0;
  const result = stalled >= 5 ? ERR_NO_PATH :
    creep.moveTo(target, { range: 3, maxRooms: 1, reusePath: 4 });
  if (result === OK || result === ERR_TIRED) {
    mem.workApproach = { id: target.id, tick: Game.time, pos, stalled };
    travel.record(creep, 'MOVE_' + label, result);
    return true;
  }
  delete mem.workApproach;
  mem.workBlock = { id: target.id, until: Game.time + 15 };
  travel.record(creep, label + '_BLOCKED', result);
  return false;
}

exports.buildOne = function (creep, site) {
  const room = creep.room, lease = room.memory.blueprintBuilder;
  const owner = lease && Game.creeps[lease.name];
  if (lease?.until >= Game.time && lease.id === site.id && owner?.room?.name === room.name &&
      owner.memory.working && owner.store[RESOURCE_ENERGY] && owner.name !== creep.name) return false;
  if (creep.name === Memory.expansion?.stage04?.home?.hubWorker || creep.ticksToLive < 20) return false;
  if (!perform(creep, site, 'build', 'BUILD_' + site.structureType.toUpperCase())) return false;
  room.memory.blueprintBuilder = { name: creep.name, id: site.id, until: Game.time + 2 };
  return true;
};

exports.buildLink = function (creep, sites) {
  const links = sites.filter(s => s.structureType === STRUCTURE_LINK)
    .sort((a, b) => creep.pos.getRangeTo(a) - creep.pos.getRangeTo(b) || b.progress - a.progress);
  return links.some(site => perform(creep, site, 'build', 'BUILD_LINK'));
};

// A full room needs no dedicated builder. During replenishment, reserve at
// most one loaded worker once the same energy floor as homeB is satisfied.
exports.parallelLink = function (creep) {
  const room = creep.room;
  if (!room.controller?.my || room.controller.level < 7 || room.controller.ticksToDowngrade < 5000 ||
      room.energyAvailable < room.energyCapacityAvailable * 0.55 || creep.ticksToLive < 25 ||
      room.find(FIND_HOSTILE_CREEPS).length || room.find(FIND_HOSTILE_POWER_CREEPS).length) return false;
  const sites = room.find(FIND_MY_CONSTRUCTION_SITES);
  if (construction.managed(room)) return false;
  if (!require('stage04.links').priority(room, sites) || !sites.some(s => s.structureType === STRUCTURE_LINK) ||
      sites.some(s => [STRUCTURE_SPAWN, STRUCTURE_STORAGE].includes(s.structureType))) return false;
  const lease = room.memory.linkBuilder;
  const owner = lease && Game.creeps[lease.name];
  if (lease && lease.until >= Game.time && owner?.room?.name === room.name &&
      owner.store[RESOURCE_ENERGY] > 0 && lease.name !== creep.name) return false;
  const towers = room.find(FIND_MY_STRUCTURES).filter(s => s.structureType === STRUCTURE_TOWER);
  if (!towers.length || towers.some(s => s.store[RESOURCE_ENERGY] < 500)) return false;
  const workers = Object.values(Game.creeps).filter(c => c.room?.name === room.name &&
    c.memory.home === room.name && c.memory.role === 'worker' && !c.spawning && c.ticksToLive >= 150 &&
    c.getActiveBodyparts(WORK) && c.getActiveBodyparts(CARRY) && c.getActiveBodyparts(MOVE));
  if (workers.length < 3 || !workers.includes(creep) || !exports.buildLink(creep, sites)) return false;
  room.memory.linkBuilder = { name: creep.name, until: Game.time + 2 };
  return true;
};

function priority(room, s, towerAvailable) {
  if (s.structureType === STRUCTURE_ROAD && !construction.roadDuty(room) && s.hits < s.hitsMax * 0.8) return 1;
  if (s.structureType === STRUCTURE_RAMPART && s.my) {
    if (exports.claimed(s)) return Infinity;
    if (s.hits < handoff) return 0;
    if (!towerAvailable && s.hits < goal(room)) return 2;
  }
  if (perimeter.managedWall(room, s) && s.hits < (stocked(room) ? 100000 : 10000))
    return s.hits < 3000 ? 0 : 2;
  return Infinity;
}

// Keep the primary upgrader on duty. A local builder between sites, a spare
// upgrader or a loaded harvester with no available deposit may take the lease.
function available(creep) {
  const room = creep.room;
  if (creep.memory.role !== 'colonyUpgrader') return true;
  return room.storage?.my && room.storage.store[RESOURCE_ENERGY] >= 1000 &&
    Object.values(Game.creeps).some(c => c.name < creep.name && c.room?.name === room.name &&
      c.memory.colony === room.name && c.memory.role === 'colonyUpgrader' && !c.spawning &&
      c.getActiveBodyparts(WORK) && c.getActiveBodyparts(CARRY) && c.getActiveBodyparts(MOVE));
}

exports.run = function (creep) {
  const room = creep.room;
  if (!perimeter.enabled(room) || room.energyAvailable < Math.max(500, room.energyCapacityAvailable * 0.5) ||
      room.controller.ticksToDowngrade < 5000 || !creep.store[RESOURCE_ENERGY] || creep.ticksToLive < 10 ||
      room.find(FIND_HOSTILE_CREEPS).length || room.find(FIND_HOSTILE_POWER_CREEPS).length || !available(creep)) return false;
  const lease = room.memory.maintenance;
  const owner = lease && Game.creeps[lease.name];
  const valid = lease && lease.until >= Game.time && owner?.room?.name === room.name &&
    owner.memory.working && owner.store[RESOURCE_ENERGY] > 0;
  if (valid && lease.name !== creep.name) return false;
  const towerAvailable = towerDuty(room) && room.find(FIND_MY_STRUCTURES)
    .some(o => o.structureType === STRUCTURE_TOWER && (!o.isActive || o.isActive()));
  const rank = s => priority(room, s, towerAvailable);
  let target = valid && Game.getObjectById(lease.id);
  if (construction.managed(room)) {
    const weak = room.find(FIND_MY_STRUCTURES).filter(s => s.structureType === STRUCTURE_RAMPART &&
      construction.planned(s) && s.hits < 10000).sort((a,b)=>a.hits-b.hits)[0];
    if (weak && (!target || target.structureType !== STRUCTURE_RAMPART || target.hits >= 10000)) target = weak;
  }
  if (!target || target.pos.roomName !== room.name || !Number.isFinite(rank(target))) {
    const blocked = creep.memory.workBlock;
    target = room.find(FIND_STRUCTURES)
      .filter(s => Number.isFinite(rank(s)) && !(blocked && blocked.id === s.id && blocked.until > Game.time))
      .sort((a, b) => rank(a) - rank(b) ||
        Math.floor(a.hits / 3000) - Math.floor(b.hits / 3000) ||
        creep.pos.getRangeTo(a) - creep.pos.getRangeTo(b))[0];
  }
  if (!target || !perform(creep, target, 'repair', 'REPAIR_' + target.structureType.toUpperCase())) {
    delete room.memory.maintenance;
    return false;
  }
  room.memory.maintenance = { name: creep.name, id: target.id, until: Game.time + 2 };
  return true;
};
