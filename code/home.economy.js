const config = require('expansion.config');
const control = require('expansion.control');
const work = require('colony.work');
const plan = require('stage04.plan-b');

function enabled(room) {
  return room.name === config.homeRoom && Game.shard?.name === 'shard3' && room.controller?.my &&
    room.controller.level >= 6 && control.flag('balanceHarvest') && !control.stopped() &&
    !Memory.expansion?.stage04Paused;
}

// Limit regular replacement costs without changing emergency bodies or Plan B's
// 3750-energy retirement guard. Five unboosted WORK can saturate a normal Source.
exports.body = function (room, workers) {
  if (!enabled(room) || workers < 3) return null;
  if (room.energyAvailable < 1100) return null;
  return Array(5).fill(WORK).concat(Array(6).fill(CARRY), Array(6).fill(MOVE));
};

function buffer(room) {
  const storage = room.storage;
  return storage?.my && storage.pos.x === plan.storage[0] && storage.pos.y === plan.storage[1] ? storage : null;
}

exports.collect = function (creep) {
  const room = creep.room;
  if (!enabled(room)) return false;
  const storage = buffer(room);
  const energy = creep.store[RESOURCE_ENERGY];
  const shortage = room.energyAvailable < room.energyCapacityAvailable * 0.75;
  const available = storage?.store[RESOURCE_ENERGY] || 0;
  const nearby = storage && creep.pos.getRangeTo(storage) <= 4;
  if (!energy && available >= 50 && (shortage || (nearby && available > config.homeSupportStorageReserve &&
      room.find(FIND_MY_CONSTRUCTION_SITES).length))) {
    const code = creep.withdraw(storage, RESOURCE_ENERGY);
    if (code === OK) {
      work.releaseHarvest(creep);
      creep.memory.working = true;
      creep.memory.fromBuffer = true;
      return true;
    }
    if (code === ERR_NOT_IN_RANGE && creep.moveTo(storage, { range: 1, maxRooms: 1, reusePath: 5 }) !== ERR_NO_PATH) {
      work.releaseHarvest(creep);
      return true;
    }
  }
  delete creep.memory.fromBuffer;
  const result = work.harvest(creep, true);
  if (['NO_REACHABLE_HARVEST_SLOT', 'SOURCE_REGEN_WAIT'].includes(result.code)) {
    if (energy) creep.memory.working = true;
    else if (available > config.homeSupportStorageReserve && creep.memory.harvestWaitSince && Game.time - creep.memory.harvestWaitSince >= 5) {
      const code = creep.withdraw(storage, RESOURCE_ENERGY);
      if (code === OK) {
        creep.memory.working = true;
        creep.memory.fromBuffer = true;
        delete creep.memory.harvestWaitSince;
      } else if (code === ERR_NOT_IN_RANGE) creep.moveTo(storage, {range: 1, maxRooms: 1, reusePath: 5});
    } else creep.memory.harvestWaitSince ??= Game.time;
  } else delete creep.memory.harvestWaitSince;
  return true;
};

exports.buffer = function (creep) {
  const room = creep.room;
  if (!enabled(room) || creep.memory.fromBuffer || room.energyAvailable < room.energyCapacityAvailable ||
      room.controller.ticksToDowngrade < 10000) return false;
  const storage = buffer(room);
  if (!storage || storage.store[RESOURCE_ENERGY] >= config.homeSupportStorageReserve ||
      !storage.store.getFreeCapacity(RESOURCE_ENERGY)) return false;
  // Only one depositor per trip, others continue upgrading.
  const owner = Game.creeps[room.memory.depositor];
  if (owner && owner.name !== creep.name && owner.room?.name === room.name &&
      owner.memory.working && owner.store[RESOURCE_ENERGY] > 0 && room.memory.depositUntil > Game.time) return false;
  const code = creep.transfer(storage, RESOURCE_ENERGY);
  if (code === OK) { delete room.memory.depositor; return true; }
  if (code !== ERR_NOT_IN_RANGE || creep.moveTo(storage, { range: 1, maxRooms: 1, reusePath: 5 }) === ERR_NO_PATH) return false;
  room.memory.depositor = creep.name;
  room.memory.depositUntil = Game.time + 3;
  return true;
};
