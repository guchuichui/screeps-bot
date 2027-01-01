const control = require('expansion.control');
const rooms = ['E22S36','E22S37','E22S38'];
const protectedTypes = ['spawn','tower','storage','terminal'];
const parts = (c,p) => c.getActiveBodyparts(p);
const military = c => typeof c.getActiveBodyparts!=='function' || parts(c,ATTACK) || parts(c,RANGED_ATTACK) || parts(c,HEAL) ||
  parts(c,WORK) || parts(c,CLAIM);
exports.military = military;
const npc = c => ['Invader','Source Keeper'].includes(c.owner?.username);
const range = (a,b) => a.pos.getRangeTo(b);

// A player assault at a gate merits protection before the first wall falls.
// Do not spend the shard-wide activation on transit, scouts or routine NPC raids.
function danger(room, enemies) {
  const players = enemies.filter(c=>c.owner?.username && !npc(c) && military(c));
  if (!players.length) return;
  const assets = room.find(FIND_STRUCTURES);
  const core = assets.filter(o=>o.my && protectedTypes.includes(o.structureType));
  const barriers = assets.filter(o=>o.structureType===STRUCTURE_WALL ||
    o.my && o.structureType===STRUCTURE_RAMPART);
  const escort = players.some(c=>parts(c,HEAL)>=4);
  for (const c of players) {
    const work=parts(c,WORK), attack=parts(c,ATTACK)+parts(c,RANGED_ATTACK);
    if (parts(c,CLAIM) && range(c,room.controller)<=3) return 'CONTROLLER';
    if (!(work || attack)) continue;
    const boosted=c.body?.some(p=>p.hits && p.boost && [WORK,ATTACK,RANGED_ATTACK].includes(p.type));
    if (core.some(o=>range(c,o)<=(attack?4:1))) return 'CORE';
    if ((work>=10 || attack>=8 || boosted || escort) &&
        barriers.some(o=>range(c,o)<=3)) return 'BREACH';
    if (barriers.some(o=>range(c,o)<=1 && o.hits<5000)) return 'WEAK_GATE';
  }
}

exports.check = function () {
  if (Game.shard?.name!=='shard3' || control.stopped() || !control.flag('autoSafeMode')) return;
  const owned=rooms.map(n=>Game.rooms[n]).filter(r=>r?.controller?.my);
  const occupied=owned.some(r=>r.controller.safeMode>0);
  for (const room of owned) {
    const ctrl=room.controller;
    if (ctrl.safeMode>0) continue;
    const enemies=room.find(FIND_HOSTILE_CREEPS);
    if (!enemies.length) continue;
    const reason=danger(room,enemies);
    if (!reason) continue;
    const root=Memory.expansion ||= {tasks:{}};
    const state=root.stage04 ||= {home:{},rooms:{}};
    const log=state.security ||= {};
    const prev=log[room.name];
    if (prev?.nextAt>Game.time) continue;
    const status=log[room.name]={tick:Game.time,reason,remaining:ctrl.safeModeAvailable,
      players:[...new Set(enemies.map(c=>c.owner?.username))].slice(0,5),nextAt:Game.time+10};
    if (occupied || !ctrl.safeModeAvailable || ctrl.safeModeCooldown || ctrl.upgradeBlocked) {
      status.result='UNAVAILABLE';
      continue;
    }
    status.result=ctrl.activateSafeMode();
    console.log('[defense] '+room.name+' '+JSON.stringify(status));
    if (status.result===OK) return;
  }
};

// Share one target across ready towers. A lone unarmored scout needs one shot.
exports.focus = function (enemies,towers) {
  if (!enemies.length || !towers.length) return null;
  if (enemies.length===1) return enemies[0];
  const score=c=> (parts(c,HEAL)?500:parts(c,WORK)>=5?400:military(c)?300:0) +
    (1-(c.hits/c.hitsMax || 1))*100 - Math.min(...towers.map(o=>o.pos.getRangeTo(c)));
  return enemies.reduce((best,c)=>score(c)>score(best)?c:best);
};
exports.refuel = function (creep) {
  const room=creep.room;
  const order=require('defense.coordination').order(room);
  if (!creep.store || (!order?.heavy && !room.find(FIND_HOSTILE_CREEPS).some(military))) return false;
  if (order?.heavy && !order.supply.includes(creep.name)) return false;
  const towers=room.find(FIND_MY_STRUCTURES).filter(o=>o.structureType===STRUCTURE_TOWER &&
    o.store[RESOURCE_ENERGY]<(order?.heavy?950:850) && (!o.isActive || o.isActive()));
  const refill=order?.heavy && room.energyAvailable<room.energyCapacityAvailable &&
    room.find(FIND_MY_STRUCTURES).filter(o=>[STRUCTURE_SPAWN,STRUCTURE_EXTENSION].includes(o.structureType) &&
      o.store?.getFreeCapacity(RESOURCE_ENERGY)>0);
  if (!towers.length && !refill?.length) return false;
  const loaded=creep.store[RESOURCE_ENERGY]>0;
  const lowest=towers.sort((a,b)=>a.store[RESOURCE_ENERGY]-b.store[RESOURCE_ENERGY])[0];
  const urgent=lowest && (lowest.store[RESOURCE_ENERGY]<500 || order?.state.wait==='COVERED');
  const target=loaded ? (!urgent && refill?.length && creep.pos.findClosestByPath(refill) || lowest) :
    room.storage;
  if (!target) return false;
  if (!loaded && (!target.my || !(target.store[RESOURCE_ENERGY]>(order?.warning?3000:0)))) return false;
  if (!creep.getActiveBodyparts(CARRY)) return false;
  const result=loaded ? creep.transfer(target,RESOURCE_ENERGY) :
    creep.withdraw(target,RESOURCE_ENERGY);
  if (result===ERR_NOT_IN_RANGE) return creep.moveTo(target,{range:1,maxRooms:1,reusePath:4})!==ERR_NO_PATH;
  return result===OK;
};
