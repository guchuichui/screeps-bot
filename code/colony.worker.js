const containerPolicy = require('colony.container-policy');
const config = require('expansion.config');
const work = require('colony.work');
const travel = require('expansion.travel');
const salvage = require('expansion.salvage');
exports.run = function (creep) {
  const home = creep.memory.colony;
  if (creep.spawning) return;
  const alert = require('defense.alert');
  const combat=require('defense.coordination').order(creep.room);
  const hostile=creep.room.find(FIND_HOSTILE_CREEPS).some(alert.military) && !creep.room.controller?.safeMode;
  if ((hostile || combat?.heavy) && creep.room.name===home && alert.refuel(creep)) return;
  if (hostile && !(combat?.heavy && combat.unarmed)) {
    travel.record(creep, 'HOSTILE_WAIT'); return;
  }
  if (travel.go(creep, home).code !== 'ARRIVED') return;
  if (!creep.room.controller || !creep.room.controller.my) { travel.record(creep, 'OWNERSHIP_WAIT'); return; }
  if (creep.memory.role === 'colonyHauler') { haul(creep); return; }
  if (creep.store[RESOURCE_ENERGY] === 0) creep.memory.working = false;
  if (creep.store.getFreeCapacity(RESOURCE_ENERGY) === 0) creep.memory.working = true;
  if (creep.memory.working) work.releaseHarvest(creep);
  if (work.urgentUpgrade(creep)) {
    delete creep.memory.harvestSlotUntil;
    return;
  }
  if (creep.memory.role==='colonyUpgrader' && require('colony.rush').active(creep.room)) {
    work.releaseHarvest(creep);
    if (!creep.memory.working) {
      work.action(creep,'withdraw',creep.room.storage,1,RESOURCE_ENERGY);
      return;
    }
    if (creep.room.energyAvailable<1000 && work.deliver(creep)) return;
    const low=creep.room.find(FIND_MY_STRUCTURES).find(o=>o.structureType===STRUCTURE_TOWER &&
      o.store[RESOURCE_ENERGY]<600);
    if (low) work.action(creep,'transfer',low,1,RESOURCE_ENERGY);
    else work.action(creep,'upgradeController',creep.room.controller,3);
    return;
  }
  const buffer = require('colony.construction').buffer(creep.room);
  if (!creep.memory.working) {
    if (salvage.collect(creep, { withdrawOnly: true })) {
      delete creep.memory.harvestSlotUntil;
      return;
    }
    if (require('stage04.recovery').drain(creep)) {
      work.releaseHarvest(creep);
      return;
    }
    if (buffer && creep.memory.role !== 'colonyHarvester' && !creep.room.storage &&
        buffer.store[RESOURCE_ENERGY] > 0) {
      work.releaseHarvest(creep);
      work.action(creep, 'withdraw', buffer, 1, RESOURCE_ENERGY);
    } else if (creep.memory.role === 'colonyHarvester') work.harvest(creep);
    else work.collect(creep);
    return;
  }
  if (work.deliver(creep)) return;
  const sites = containerPolicy.buildSites(creep.room);
  const order = [STRUCTURE_SPAWN, STRUCTURE_STORAGE, STRUCTURE_EXTENSION, STRUCTURE_TOWER, STRUCTURE_CONTAINER, STRUCTURE_ROAD];
  const priority = type => order.includes(type) ? order.indexOf(type) : order.length;
  sites.sort((a, b) => priority(a.structureType) - priority(b.structureType));
  const pushRcl = config.e22s37Growth && creep.room.name === 'E22S37' && creep.room.controller.level < 4;
  // Keep miners cycling when a local builder can draw on a stocked Storage.
  const supplied = creep.room.storage?.my && creep.room.storage.store[RESOURCE_ENERGY] >= 1000;
  const builderReady = sites.length && supplied && creep.memory.role === 'colonyHarvester' &&
    Object.values(Game.creeps).some(c => c.room?.name === home && c.memory.colony === home &&
      c.memory.role === 'colonyBuilder' && !c.spawning && c.getActiveBodyparts(WORK) &&
      c.getActiveBodyparts(CARRY) && c.getActiveBodyparts(MOVE) &&
      !['NO_PATH', 'REPATH_EXHAUSTED', 'NO_PROGRESS'].includes(c.memory.lastAction?.code));
  const mayBuild = !builderReady &&
    creep.memory.role !== 'colonyUpgrader' && (!pushRcl || creep.memory.role === 'colonyBuilder');
  if (mayBuild && sites.length) {
    work.action(creep, 'build', sites[0], 3); return;
  }
  const refill = require('room.maintenance').towerDuty(creep.room) ? 0.9 : 0.8;
  const towers = creep.room.find(FIND_MY_STRUCTURES).filter(s => s.structureType === STRUCTURE_TOWER &&
    s.store.getUsedCapacity(RESOURCE_ENERGY) < s.store.getCapacity(RESOURCE_ENERGY) * refill)
    .sort((a,b) => a.store[RESOURCE_ENERGY] - b.store[RESOURCE_ENERGY]);
  if (towers.length) { work.action(creep, 'transfer', towers[0], 1, RESOURCE_ENERGY); return; }
  // A completed fortification no longer counts as a site. Keep one
  // harvester available for the handoff even when the builder has expired.
  if (home==='E22S38' && creep.memory.role==='colonyHarvester' && !sites.length &&
      creep.room.controller.level>=7 && helpFortify(creep)) return;
  if (creep.memory.role === 'colonyHarvester') {
    const storage = buffer ? (buffer.store.getFreeCapacity(RESOURCE_ENERGY) > 0 ? [buffer] : []) :
      creep.room.find(FIND_STRUCTURES).filter(s =>
      (s.structureType === STRUCTURE_CONTAINER || s.my && s.structureType === STRUCTURE_STORAGE) &&
      containerPolicy.allows(creep.room, s.structureType) && s.store && s.store.getFreeCapacity(RESOURCE_ENERGY) > 0);
    const target = creep.pos.findClosestByPath(storage);
    if (target) { work.action(creep, 'transfer', target, 1, RESOURCE_ENERGY); return; }
  }
  if (home==='E22S38' && creep.room.controller.level===7 && creep.memory.role==='colonyUpgrader' &&
      require('expansion.control').flag('e22s38Rush') && sites[0]?.structureType===STRUCTURE_TOWER) {
    work.action(creep,'build',sites[0],3); return;
  }
  if (builderReady && !creep.room.storage.store.getFreeCapacity(RESOURCE_ENERGY)) {
    work.action(creep, 'build', sites[0], 3); return;
  }
  if (pushRcl) {
    work.action(creep, 'upgradeController', creep.room.controller, 3); return;
  }
  const managed = require('defense.perimeter').enabled(creep.room);
  if (managed && require('room.maintenance').run(creep)) return;
  const damaged = creep.room.find(FIND_STRUCTURES).find(s =>
    (s.structureType === STRUCTURE_CONTAINER || !managed && s.structureType === STRUCTURE_ROAD) &&
    containerPolicy.allows(creep.room, s.structureType) && s.hits < s.hitsMax * 0.5);
  if (damaged && creep.memory.role !== 'colonyUpgrader') { work.action(creep, 'repair', damaged, 3); return; }
  work.action(creep, 'upgradeController', creep.room.controller, 3);
};

function helpFortify(creep) {
  const state=Memory.expansion?.stage04?.rooms?.E22S38?.blueprint;
  if (state?.reason!=='FORTIFY_FIRST' || !state.job ||
      !require('expansion.control').hasCpu() ||
      !require('expansion.control').flag('e22s38Blueprint')) return false;
  return require('room.maintenance').run(creep);
}

function haul(creep) {
  const storage = creep.room.storage;
  if (!storage?.my || creep.room.controller.level < 4) { travel.record(creep, 'HAUL_STORAGE_WAIT'); return; }
  const energy = creep.store[RESOURCE_ENERGY];
  if (energy > 0) {
    if (creep.memory.haulRefill && work.deliver(creep)) return;
    if (storage.store.getFreeCapacity(RESOURCE_ENERGY) > 0) {
      work.action(creep, 'transfer', storage, 1, RESOURCE_ENERGY); return;
    }
    if (!work.deliver(creep)) travel.record(creep, 'HAUL_STORAGE_FULL');
    return;
  }
  delete creep.memory.haulRefill;
  if (creep.room.energyAvailable < creep.room.energyCapacityAvailable && storage.store[RESOURCE_ENERGY] > 0) {
    const result = work.action(creep, 'withdraw', storage, 1, RESOURCE_ENERGY);
    if (result.code === 'WITHDRAW' && result.apiCode === OK) creep.memory.haulRefill = true;
    return;
  }
  travel.record(creep, 'HAUL_REFILL_WAIT');
}
