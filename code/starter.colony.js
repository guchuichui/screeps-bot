const containerPolicy = require('colony.container-policy');
const worker = require('starter.worker');
const defender = require('starter.defender');
const planner = require('starter.planner');

const defense = require('defense.coordination');
const roleModules = { worker, defender };

module.exports.run = function () {
  try { require('defense.alert').check(); }
  catch (error) { (Memory.expansion ||= {}).defenseError={tick:Game.time,reason:String(error)}; }
  try { defense.prepare(); }
  catch (error) { (Memory.expansion ||= {}).coordinationError={tick:Game.time,reason:String(error.stack||error)}; }
  if (!Memory.creeps) Memory.creeps = {};
  for (const name in Memory.creeps) if (!Game.creeps[name]) delete Memory.creeps[name];

  const counts = {};
  for (const creep of Object.values(Game.creeps)) {
    // Preserve expansion roles even while disabled, stopped, completed or quarantined.
    if (creep.memory.role === 'homeRescuer' || creep.memory.expansionTask || creep.memory.colony) continue;
    if (!creep.memory.home) creep.memory.home = creep.room.name;
    const roomName = creep.memory.home;
    if (!counts[roomName]) counts[roomName] = emptyCounts();
    const role = normalizeRole(creep);
    // Count every living or spawning Defender against the emergency cap.
    // Broken legacy workers must not block economic replacements.
    if (role === 'defender' || isUsefulWorker(creep)) counts[roomName][role]++;
    const mod = roleModules[role];
    if (mod) {
      try { mod.run(creep); }
      catch (error) { console.log(`Role error ${creep.name} (${role}): ${error}`); }
    }
  }

  const rooms = {};
  for (const spawn of Object.values(Game.spawns)) {
    const room = spawn.room;
    if (!room || !room.controller || !room.controller.my) continue;
    rooms[room.name] = room;
  }
  // Include claimed rooms before their first Spawn exists.
  for (const room of Object.values(Game.rooms)) if (room.controller && room.controller.my) rooms[room.name] = room;
  for (const room of Object.values(rooms)) {
    try {
      if (!runColony('manages', room.name)) planner.run(room);
      runDefense(room);
    }
    catch (error) { console.log(`Colony error ${room.name}: ${error}`); }
  }

  runExpansion('run');
  runColony('run');
  try { require('home.rescue').run(); }
  catch (error) { (Memory.expansion ||= {}).stage04Error={tick:Game.time,reason:String(error.stack||error)}; }

  for (const spawn of Object.values(Game.spawns)) {
    const room = spawn.room;
    if (!room || !rooms[room.name] || spawn.spawning) continue;
    if (runColony('manages', room.name)) { runColony('trySpawn', spawn); continue; }
    const c = counts[room.name] || (counts[room.name] = emptyCounts());
    const hostiles = room.find(FIND_HOSTILE_CREEPS);
    const siteCount = containerPolicy.buildSites(room).length;
    const order = defense.order(room);
    if (order?.heavy && order.state.lastSpawn?.tick===Game.time && order.state.lastSpawn.result===OK) continue;
    const heavy = defense.request(room,c.worker>=3);
    const targets = {
      // Unified workers harvest, fuel the room, build, repair and upgrade.
      worker: Math.min(10, 6 + (siteCount >= 3 ? 2 : 0) + Math.max(0, room.controller.level - 3)),
      defender: heavy ? heavy.count : defender.needsDefense(hostiles) ? 1 : 0,
    };
    const total = c.worker + c.defender;
    const cap = Math.min(18, 5 + room.controller.level * 2);
    // Necessary support gets a separate safety gate, before optional full staffing.
    if (!order?.heavy && runExpansion('trySupport', spawn, c, targets)) continue;
    if (total >= cap) continue;

    const priority = targets.defender ? ['defender', 'worker'] : ['worker'];
    const role = priority.find(r => c[r] < targets[r]);
    if (!role) { if (!order?.heavy) runExpansion('trySpawn', spawn, c, targets); continue; }
    if (role==='worker' && order?.heavy && c.worker>=3 && order.state.wait==='ENERGY') continue;
    // Wait for a useful worker body instead of spending energy on weak partial bodies.
    if (role !== 'defender' && room.energyAvailable < 250) continue;
    if (role==='worker' && Memory.expansion?.stage04?.rescue?.active && c.worker>=3 &&
        room.energyAvailable<Math.min(800,room.energyCapacityAvailable)) continue;
    const body = role === 'defender' ? (heavy?.body || defender.body(room.energyAvailable)) :
      require('home.economy').body(room, c.worker) || workerBody(room.energyAvailable);
    if (!body.length) continue;
    const name = `${role}-${room.name}-${spawn.name}-${Game.time}`;
    const memory = { role, home: room.name };
    if (role==='defender' && heavy?.power) memory.guardPower=heavy.power;
    const result = spawn.spawnCreep(body, name, { memory });
    defense.record(room,result,memory.guardPower);
    try { require('telemetry.metrics').spawn(spawn, result, role, body); } catch (error) { if (Game.time % 25 === 0) console.log(`Spawn telemetry error: ${error}`); }
    if (result === OK) { c[role]++; console.log(`Spawning ${role} (${body.length} parts) in ${room.name}`); }
    else if (result !== ERR_NOT_ENOUGH_ENERGY && result !== ERR_BUSY) console.log(`Spawn error ${spawn.name}: ${result}`);
  }
};

function runExpansion(method, ...args) {
  try { return require('expansion.manager')[method](...args); }
  catch (error) {
    // Module loading and expansion execution must not stop the established colony.
    if (Game.time % 25 === 0) console.log(`Expansion error: ${error}`);
    if (!Memory.expansion) Memory.expansion = { tasks: {} };
    Memory.expansion.lastError = { tick: Game.time, scope: `expansion.${method}`, reason: String(error.stack || error) };
  }
}
function runColony(method, ...args) {
  try { return require('colony.manager')[method](...args); }
  catch (error) { if (Game.time % 25 === 0) console.log(`New colony error: ${error.stack || error}`); }
}

function emptyCounts() { return { worker: 0, defender: 0 }; }
function normalizeRole(creep) {
  let role = String(creep.memory.role || '').toLowerCase();
  if (roleModules[role]) return role;
  if (role.includes('defend') || role.includes('guard') || creep.getActiveBodyparts(ATTACK) + creep.getActiveBodyparts(RANGED_ATTACK) > 0) role = 'defender';
  else role = 'worker';
  creep.memory.role = role;
  return role;
}
function isUsefulWorker(creep) {
  return creep.getActiveBodyparts(WORK) > 0 && creep.getActiveBodyparts(CARRY) > 0 && creep.getActiveBodyparts(MOVE) > 0;
}
function workerBody(energy) {
  const pattern = [WORK, WORK, CARRY, MOVE];
  const basic = [WORK, CARRY, MOVE];
  if (energy < 200) return [];
  const patternCost = pattern.reduce((sum, part) => sum + BODYPART_COST[part], 0);
  const body = energy >= patternCost ? pattern.slice() : basic.slice();
  let cost = body.reduce((sum, part) => sum + BODYPART_COST[part], 0);
  while (body.length + pattern.length <= 50) {
    if (cost + patternCost > energy) break;
    body.push(...pattern); cost += patternCost;
  }
  const fillers = [MOVE, WORK, CARRY];
  for (const part of fillers) {
    const partCost = BODYPART_COST[part];
    if (body.length < 50 && cost + partCost <= energy) { body.push(part); cost += partCost; }
  }
  return body;
}
module.exports.workerBody = workerBody;

function runDefense(room) {
  const hostiles = room.find(FIND_HOSTILE_CREEPS);
  const structures = room.find(FIND_MY_STRUCTURES);
  const towers = structures.filter(s => s.structureType === STRUCTURE_TOWER && (!s.isActive || s.isActive()));
  const construction = require('home.construction');
  const maintenance = require('room.maintenance');
  const ramparts = maintenance.towerDuty(room);
  const available = [], covered = new Set();
  const order = defense.order(room);
  const focus = order?.target || require('defense.alert').focus(hostiles,towers);
  let scoutHit = false;
  for (const tower of towers) {
    if (!(tower.store?.getUsedCapacity(RESOURCE_ENERGY) >= 10)) continue;
    if (focus) {
      if (order?.hold) {
        const hurt = tower.pos.findClosestByRange(room.find(FIND_MY_CREEPS).filter(c=>c.hits<c.hitsMax));
        if (hurt) tower.heal(hurt);
        continue;
      }
      if (!scoutHit && tower.attack(focus) === OK && hostiles.length===1 &&
          focus.body?.length===1 && focus.body[0].type===MOVE) scoutHit=true;
      continue;
    }
    const wounded = room.find(FIND_MY_CREEPS, { filter: creep => creep.hits < creep.hitsMax });
    const patient = wounded.length ? tower.pos.findClosestByRange(wounded) : null;
    if (patient) { tower.heal(patient); continue; }
    // Repairs cost 10. Never spend the last 800 on maintenance. Combat and
    // healing above can use the entire reserve, even with a distant target.
    if (tower.store.getUsedCapacity(RESOURCE_ENERGY) < 810) continue;
    const emergency = structures.filter(s => s.my && !covered.has(s.id) && !maintenance.claimed(s) &&
      (tower.pos.getRangeTo(s) <= 5 || ramparts && s.structureType === STRUCTURE_RAMPART && (s.hits <= 300 ||
          room.name==='E22S37' && room.storage?.store[RESOURCE_ENERGY]>=50000) ||
        construction.active(room) && s.structureType === STRUCTURE_RAMPART &&
        construction.planned(s)) &&
      (s.structureType === STRUCTURE_RAMPART ? s.hits < 3000 :
        [STRUCTURE_SPAWN, STRUCTURE_STORAGE, STRUCTURE_TOWER].includes(s.structureType) && s.hits < s.hitsMax / 4))
      .sort((a, b) => a.hits - b.hits)[0];
    if (emergency) {
      if (tower.repair(emergency) === OK) maintenance.mark(emergency);
      covered.add(emergency.id);
    }
    else available.push(tower);
  }
  if (available.length && !hostiles.length && construction.roadDuty(room) &&
      !room.find(FIND_HOSTILE_POWER_CREEPS).length) {
    // One repair intent per road. Spend energy from the closest ready Tower.
    const roads = room.find(FIND_STRUCTURES).filter(s => s.structureType === STRUCTURE_ROAD &&
      s.hits < s.hitsMax * 0.85).sort((a,b) => a.hits/a.hitsMax - b.hits/b.hitsMax);
    for (const road of roads) {
      if (!available.length) break;
      available.sort((a,b) => a.pos.getRangeTo(road) - b.pos.getRangeTo(road));
      available.shift().repair(road);
    }
  }
  // One routine repair per room and tick, after combat, triage and existing
  // road service. Never target a wall or a rampart still being commissioned.
  if (ramparts && available.length && !hostiles.length && !room.find(FIND_HOSTILE_POWER_CREEPS).length &&
      room.energyAvailable >= Math.max(500,room.energyCapacityAvailable*0.5) &&
      room.controller.ticksToDowngrade >= 5000) {
    const weakest = structures.filter(s => maintenance.towerTarget(room,s) && !maintenance.claimed(s))
      .sort((a,b) => a.hits-b.hits)[0];
    if (!weakest) return;
    const nearest = available.sort((a,b) => a.pos.getRangeTo(weakest)-b.pos.getRangeTo(weakest))[0];
    if (nearest.repair(weakest) === OK) maintenance.mark(weakest);
  }
}
