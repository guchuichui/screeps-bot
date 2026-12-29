const plan = require('stage04.plan');
const planB = require('stage04.plan-b');
const layout = require('stage04.layout');
const control = require('expansion.control');
const config = require('expansion.config');

// Pause optional queues for live Link sites, including the short gap before
// the next core Link order. Never block the colony queues of another room.
exports.priority = function (room, sites) {
  if (room.name !== config.homeRoom || Game.shard?.name !== 'shard3' || config.homeConstructionHold ||
      control.stopped() || Memory.expansion?.stage04Paused) return false;
  const home = Memory.expansion?.stage04?.home;
  return sites.some(s => s.my && s.structureType === STRUCTURE_LINK) ||
    (home?.phase === 'BUILD_SOURCE_AND_HUB_LINKS' && home.reason === 'WAIT_CONSTRUCTION');
};

let cacheTick, cached;
function objects(room) {
  if (cacheTick === Game.time) return cached;
  cacheTick = Game.time;
  const links = room.find(FIND_MY_STRUCTURES).filter(o => o.structureType === STRUCTURE_LINK && layout.active(o));
  const coordinates = config.homeBlueprint ?
    [...planB.links.slice(0,3),require('home.construction').controllerTile] : config.homePlanB ? planB.links : plan.links;
  const endpoints = coordinates.map(tile => layout.at(links, tile, STRUCTURE_LINK));
  const storageTile = config.homePlanB ? planB.storage : [36, 16];
  cached = endpoints.slice(0, 3).every(Boolean) && layout.active(room.storage) && layout.same(room.storage.pos, storageTile) ?
    { senders: endpoints.slice(0, 2), hub: endpoints[2], controller: endpoints[3] } : null;
  return cached;
}

exports.run = function (room, state) {
  const network = objects(room);
  if (!network) return;
  const receivers = [network.hub, network.controller].filter(Boolean);
  const free = new Map(receivers.map(link => [link.id, link.store.getFreeCapacity(RESOURCE_ENERGY)]));
  const urgent = room.controller?.ticksToDowngrade < 3000;
  if (urgent || (config.homeBlueprint && network.controller && room.energyAvailable >= room.energyCapacityAvailable &&
      room.storage.store[RESOURCE_ENERGY] >= config.homeSupportStorageReserve && network.controller.store[RESOURCE_ENERGY] < 400))
    receivers.reverse();
  for (const source of network.senders) {
    if (source.cooldown !== 0) continue;
    for (const target of receivers) {
      const amount = Math.min(source.store[RESOURCE_ENERGY], free.get(target.id));
      if (amount < 200) continue;
      const code = source.transferEnergy(target, amount);
      if (code === OK) free.set(target.id, free.get(target.id) - amount);
      state.lastLinkIntent = { tick: Game.time, from: source.id, to: target.id, amount, code };
      if (code !== OK) state.lastLinkError = state.lastLinkIntent;
      break;
    }
  }
};

function use(creep, method, target) {
  const code = creep[method](target, RESOURCE_ENERGY);
  if (code === OK) return true;
  return code === ERR_NOT_IN_RANGE && creep.moveTo(target, { range: 1, maxRooms: 1, reusePath: 5 }) !== ERR_NO_PATH;
}

exports.work = function (creep) {
  if (config.homeConstructionHold || creep.room.name !== 'E22S36' || Game.shard?.name !== 'shard3' || control.stopped() ||
      Memory.expansion?.stage04Paused === true) return false;
  const state = Memory.expansion?.stage04?.home;
  if (!state || (!config.homePlanB && (state.phase !== 'OPERATING' || state.reason !== 'LINK_NETWORK_READY'))) return false;
  const room = creep.room;
  if (!room.controller?.my || room.find(FIND_HOSTILE_CREEPS).length || room.find(FIND_HOSTILE_POWER_CREEPS).length) return false;
  const network = objects(room);
  if (!network) return false;
  if (creep.memory.working && creep.store[RESOURCE_ENERGY] >= 50 && room.energyAvailable >= 300) {
    const sender = network.senders.find((link, i) => layout.same(creep.pos, plan.stations[i]) &&
      link.store.getFreeCapacity(RESOURCE_ENERGY) > 0);
    if (sender && use(creep, 'transfer', sender)) return true;
  }
  if (!creep.memory.working && !creep.store[RESOURCE_ENERGY] &&
      network.controller?.store[RESOURCE_ENERGY] >= 50 &&
      creep.pos.getRangeTo(room.controller) <= 3 && use(creep, 'withdraw', network.controller)) {
    if (creep.pos.getRangeTo(network.controller) <= 1) creep.memory.working = true;
    return true;
  }
  const assigned = Game.creeps[state.hubWorker];
  if (!assigned || assigned.room?.name !== room.name || assigned.ticksToLive < 25) {
    state.hubWorker = Object.values(Game.creeps).filter(c => c.room?.name === room.name && c.memory.role === 'worker' &&
      !c.spawning && c.ticksToLive >= 25 && c.getActiveBodyparts(CARRY) && c.getActiveBodyparts(MOVE))
      .sort((a, b) => a.pos.getRangeTo(network.hub) - b.pos.getRangeTo(network.hub) || a.name.localeCompare(b.name))[0]?.name;
  }
  if (creep.name !== state.hubWorker) return false;
  const energy = creep.store[RESOURCE_ENERGY];
  if (energy === 0 && !creep.memory.working) {
    const target = network.hub.store[RESOURCE_ENERGY] >= 50 ? network.hub :
      room.energyAvailable < room.energyCapacityAvailable && room.storage.store[RESOURCE_ENERGY] >= 50 ? room.storage : null;
    if (!target) return false;
    if (use(creep, 'withdraw', target)) {
      creep.memory.stage04LinkDelivery = true;
      return true;
    }
  }
  if (energy > 0 && creep.memory.stage04LinkDelivery) {
    creep.memory.working = true;
    // The native worker refills spawn energy first. When full, buffer into Storage.
    if (room.energyAvailable >= room.energyCapacityAvailable && use(creep, 'transfer', room.storage)) return true;
  }
  if (!energy) delete creep.memory.stage04LinkDelivery;
  return false;
};
