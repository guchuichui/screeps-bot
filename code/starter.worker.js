const containerPolicy = require('colony.container-policy');
const config = require('expansion.config');
const plan = require('stage04.plan');
const planB = require('stage04.plan-b');
const construction = require('home.construction');
// All-purpose colony worker. Old harvester/builder/upgrader creeps are
// automatically migrated to this role by starter.colony.
module.exports.run = function (creep) {
  // Switch to work only when full, and stay in work mode until all energy is
  // spent. This prevents a creep from harvesting again after every work action.
  if (creep.memory.working === undefined) creep.memory.working = false;
  if (!creep.memory.working && creep.store.getFreeCapacity(RESOURCE_ENERGY) === 0) {
    creep.memory.working = true;
  } else if (creep.memory.working && creep.store.getUsedCapacity(RESOURCE_ENERGY) === 0) {
    creep.memory.working = false;
  }

  if (creep.spawning) return;
  if (require('defense.alert').refuel(creep)) return;
  const economy = require('home.economy');
  if (creep.memory.working) require('colony.work').releaseHarvest(creep);
  if (require('stage04.links').work(creep)) return;

  // If sources are temporarily empty, wait and retry while in collection mode.
  if (!creep.memory.working) {
    const state = Memory.expansion?.stage04?.home;
    const storage = creep.room.storage;
    if (config.homePlanB && creep.room.name === config.homeRoom && state?.reason === 'DRAIN_OLD_STORAGE' &&
        storage?.my && storage.pos.x === planB.oldStorage[0] && storage.pos.y === planB.oldStorage[1] &&
        storage.store[RESOURCE_ENERGY] > 0) {
      const code = creep.withdraw(storage, RESOURCE_ENERGY);
      if (code === OK) { creep.memory.working = true; return; }
      if (code === ERR_NOT_IN_RANGE && moveToTarget(creep, storage) !== ERR_NO_PATH) return;
    }
    if (economy.collect(creep)) return;
    const source = creep.pos.findClosestByPath(FIND_SOURCES_ACTIVE);
    if (source) {
      const result = creep.harvest(source);
      if (result === ERR_NOT_IN_RANGE) moveToTarget(creep, source);
    }
    return;
  }

  const maintenance = require('room.maintenance');
  if (creep.room.energyAvailable < creep.room.energyCapacityAvailable) {
    if (creep.room.name === config.homeRoom && Game.shard?.name === 'shard3' && maintenance.parallelLink(creep)) return;
    const targets = creep.room.find(FIND_MY_STRUCTURES, {
      filter: s => [STRUCTURE_SPAWN, STRUCTURE_EXTENSION].includes(s.structureType) &&
        s.store && s.store.getFreeCapacity(RESOURCE_ENERGY) > 0,
    });
    const target = closestByPriority(creep, targets, energyPriority);
    if (target && transferEnergy(creep, target)) return;
  }

  // Tower energy is not part of room spawn energy. A room-memory lock assigns
  // one worker to one low-energy Tower until it reaches its reserve.
  const tower = getTowerToRefill(creep);
  if (tower) {
    if (transferEnergy(creep, tower)) return;
    releaseTowerLock(creep, tower, true);
  }

  if (require('colony.work').urgentUpgrade(creep)) return;
  const sites = containerPolicy.buildSites(creep.room).filter(site => {
    if (creep.room.name !== config.homeRoom || Game.shard?.name !== 'shard3') return true;
    if (construction.managed(creep.room)) return construction.allowBuild(creep.room, site);
    if (config.homePlanB && site.structureType === STRUCTURE_EXTENSION &&
        planB.obsoleteSites.some(([x, y]) => site.pos.x === x && site.pos.y === y)) return false;
    if (['lab','factory','terminal','extractor'].includes(site.structureType) &&
        (creep.room.controller.level >= 7 && creep.room.energyAvailable < 3750 || creep.room.controller.ticksToDowngrade < 10000 ||
        creep.room.find(FIND_HOSTILE_CREEPS).length)) return false;
    if (!config.homeConstructionHold) return true;
    const tiles = site.structureType === STRUCTURE_EXTENSION ? [...plan.extensions, ...(Memory.expansion?.stage04?.home?.infill || [])] :
      site.structureType === STRUCTURE_ROAD ? plan.roads : site.structureType === STRUCTURE_LINK ? plan.links : [];
    return !tiles.some(([x, y]) => site.pos.x === x && site.pos.y === y);
  });
  if (construction.managed(creep.room) && sites.length) {
    if (maintenance.buildOne(creep, sites[0])) return;
    sites.length = 0;
  }
  const linkPriority = require('stage04.links').priority(creep.room, sites);
  if (linkPriority && maintenance.buildLink(creep, sites)) return;
  const site = closestByPriority(creep, linkPriority ? sites.filter(s => s.structureType !== STRUCTURE_LINK) : sites, sitePriority);
  if (site) {
    const result = creep.build(site);
    if (result === OK) return;
    if (result === ERR_NOT_IN_RANGE && moveToTarget(creep, site) !== ERR_NO_PATH) return;
  }

  // One spare worker per owned perimeter. Leave the others available for
  // replenishing reserves and controller progress.
  const managed = require('defense.perimeter').enabled(creep.room);
  if (managed && maintenance.run(creep)) return;
  const damaged = creep.room.find(FIND_STRUCTURES, {
    // Roads are neutral structures and are omitted by FIND_MY_STRUCTURES.
    filter: s => (s.structureType === STRUCTURE_ROAD ? !managed && !construction.roadDuty(creep.room) : s.my) &&
      containerPolicy.allows(creep.room, s.structureType) &&
      s.hits < s.hitsMax * repairThreshold(s) &&
      s.structureType !== STRUCTURE_WALL && s.structureType !== STRUCTURE_RAMPART,
  });
  const repairTarget = closestByPriority(creep, damaged, repairPriority);
  if (repairTarget) {
    const result = creep.repair(repairTarget);
    if (result === OK) return;
    if (result === ERR_NOT_IN_RANGE && moveToTarget(creep, repairTarget) !== ERR_NO_PATH) return;
  }

  if (economy.buffer(creep)) return;
  const controller = creep.room.controller;
  if (controller) {
    const result = creep.upgradeController(controller);
    if (result === ERR_NOT_IN_RANGE) moveToTarget(creep, controller);
  }
};

function transferEnergy(creep, target) {
  const result = creep.transfer(target, RESOURCE_ENERGY);
  if (result === OK) return true;
  if (result === ERR_NOT_IN_RANGE) return moveToTarget(creep, target) !== ERR_NO_PATH;
  return false;
}

function moveToTarget(creep, target) {
  return creep.moveTo(target, { reusePath: 5, maxRooms: 1 });
}

function closestByPriority(creep, targets, priorityOf) {
  const priorities = [...new Set(targets.map(priorityOf))].sort((a, b) => a - b);
  for (const priority of priorities) {
    const group = targets.filter(target => priorityOf(target) === priority);
    const target = creep.pos.findClosestByPath(group);
    if (target) return target;
  }
  return null;
}

function energyPriority(s) {
  if (s.structureType === STRUCTURE_SPAWN) return 0;
  if (s.structureType === STRUCTURE_EXTENSION) return 1;
  return 2;
}
function sitePriority(s) {
  if (s.structureType === STRUCTURE_TOWER) return 0;
  if (s.structureType === STRUCTURE_SPAWN || s.structureType === STRUCTURE_STORAGE) return 1;
  if (s.structureType === STRUCTURE_EXTENSION || s.structureType === STRUCTURE_RAMPART ||
      s.structureType === STRUCTURE_WALL) return 2;
  if (s.structureType === STRUCTURE_ROAD) return 4;
  return 3;
}
function repairThreshold(s) {
  if (s.structureType === STRUCTURE_TOWER) return 0.9;
  if (s.structureType === STRUCTURE_ROAD) return 0.8;
  return 0.7;
}
function repairPriority(s) {
  if (s.structureType === STRUCTURE_TOWER) return 0;
  if (s.structureType === STRUCTURE_ROAD) return 1;
  return 2;
}

function getTowerToRefill(creep) {
  const room = creep.room;
  let lock = room.memory.towerRefill;
  const refill = construction.roadDuty(room) || require('room.maintenance').towerDuty(room) ? 0.9 : 0.8;

  if (lock) {
    const tower = Game.getObjectById(lock.towerId);
    const owner = Game.creeps[lock.creepName];
    const threshold = tower && tower.store.getCapacity(RESOURCE_ENERGY) * refill;
    if (!tower || !owner || owner.spawning || owner.room?.name !== room.name ||
        !owner.store[RESOURCE_ENERGY] || !(lock.until >= Game.time) || tower.store.getUsedCapacity(RESOURCE_ENERGY) >= threshold) {
      delete room.memory.towerRefill;
      lock = null;
    } else {
      if (lock.creepName !== creep.name) return null;
      lock.until = Game.time + 3;
      if (creep.pos.getRangeTo(tower) <= 1 || creep.pos.findPathTo(tower.pos, { range: 1, maxRooms: 1 }).length) return tower;
      releaseTowerLock(creep, tower, true);
    }
  }

  const towers = room.find(FIND_MY_STRUCTURES, {
    filter: s => s.structureType === STRUCTURE_TOWER &&
      s.store.getUsedCapacity(RESOURCE_ENERGY) < s.store.getCapacity(RESOURCE_ENERGY) * refill &&
      !isTowerTemporarilyBlocked(creep, s.id),
  });
  const target = creep.pos.findClosestByPath(towers);
  if (!target) return null;

  room.memory.towerRefill = { creepName: creep.name, towerId: target.id, until: Game.time + 3 };
  return target;
}

function releaseTowerLock(creep, tower, temporarilyBlock) {
  const lock = creep.room.memory.towerRefill;
  if (lock && lock.creepName === creep.name && lock.towerId === tower.id) {
    delete creep.room.memory.towerRefill;
  }
  if (temporarilyBlock) {
    if (!creep.memory.unreachableTowers) creep.memory.unreachableTowers = {};
    creep.memory.unreachableTowers[tower.id] = Game.time + 25;
  }
}

function isTowerTemporarilyBlocked(creep, towerId) {
  const blocked = creep.memory.unreachableTowers;
  if (!blocked || !blocked[towerId]) return false;
  if (blocked[towerId] < Game.time) {
    delete blocked[towerId];
    return false;
  }
  return true;
}
