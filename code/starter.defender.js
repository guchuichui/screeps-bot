const PARTS = [TOUGH, MOVE, ATTACK, MOVE, RANGED_ATTACK, MOVE, HEAL, MOVE];
module.exports.body = function (energy) {
  let body = [];
  let cost = 0;
  for (const part of PARTS) {
    const p = BODYPART_COST[part];
    if (cost + p > energy || body.length >= 12) break;
    body.push(part); cost += p;
  }
  return body.includes(ATTACK) || body.includes(RANGED_ATTACK) ? body : [];
};
module.exports.needsDefense = function (hostiles) {
  return hostiles.some(creep => [ATTACK, RANGED_ATTACK, WORK, HEAL, CLAIM].some(part => creep.getActiveBodyparts(part) > 0));
};
// maxRooms alone still allows stepping on a border tile. Block every exit.
function stayInside(name, costs) {
  for (let i=0;i<50;i++) {
    costs.set(i,0,255); costs.set(i,49,255);
    costs.set(0,i,255); costs.set(49,i,255);
  }
  return costs;
}
module.exports.run = function (creep) {
  if (creep.spawning || creep.room.name!==creep.memory.home || !creep.room.controller?.my) return;
  const order = require('defense.coordination').order(creep.room);
  const move = (target,range) => creep.moveTo(target,{range,maxRooms:1,reusePath:2,costCallback:stayInside});
  const enemies = creep.room.find(FIND_HOSTILE_CREEPS);
  const target = order?.target || creep.pos.findClosestByPath(enemies);
  if (!target) {
    const spawn = creep.room.find(FIND_MY_SPAWNS)[0];
    if (order?.warning) {
      // Stage inside our gates. Do not chase a target into another room.
      const north = order.state.from < creep.room.name;
      const gates = creep.room.find(FIND_MY_STRUCTURES).filter(o=>o.structureType===STRUCTURE_RAMPART &&
        (north?o.pos.y<=10:o.pos.y>=32));
      const gate=creep.pos.findClosestByPath(gates);
      if (gate) { if (creep.pos.getRangeTo(gate)>2) move(gate,2); return; }
    }
    if (spawn && creep.pos.getRangeTo(spawn) > 3) move(spawn,3);
    return;
  }
  if (creep.getActiveBodyparts(HEAL) && creep.hits < creep.hitsMax) creep.heal(creep);
  const range = creep.pos.getRangeTo(target);
  if (range <= 1 && creep.getActiveBodyparts(ATTACK)) creep.attack(target);
  if (range <= 3 && creep.getActiveBodyparts(RANGED_ATTACK)) creep.rangedAttack(target);
  if (range > 1 && (creep.getActiveBodyparts(ATTACK) || range > 3)) {
    // A sealed wall can hide the focus. Hold a reachable private gate.
    if (move(target,1)===ERR_NO_PATH) {
      const gates=creep.room.find(FIND_MY_STRUCTURES).filter(o=>o.structureType===STRUCTURE_RAMPART);
      const gate=target.pos.findClosestByRange(gates);
      if (gate && creep.pos.getRangeTo(gate)>1) move(gate,1);
    }
  }
};
