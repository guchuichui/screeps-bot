const plans = require('defense.plan');
const layout = require('stage04.layout');
const config = require('expansion.config');
const control = require('expansion.control');
const key = ([x, y]) => y * 50 + x;
const id = p => p.y * 50 + p.x;
const wallTiles = {}, reserved = {};
for (const [name, plan] of Object.entries(plans)) {
  wallTiles[name] = new Set([...plan.walls, ...plan.existing].map(key));
  reserved[name] = new Set([...wallTiles[name], ...plan.gates.map(key)]);
}

// Reserve the perimeter before optional colony structures and roads claim these tiles.
exports.reserved = (room, x, y) => reserved[room.name]?.has(y * 50 + x) && enabled(room);

function enabled(room) {
  return plans[room.name] && Game.shard?.name === 'shard3' && room.controller?.my &&
    control.flag('autoFortify') && !control.stopped() && !Memory.expansion?.stage04Paused &&
    (room.name === config.homeRoom ? !config.homeConstructionHold :
      control.flag('autoBootstrap') && !Memory.expansion?.tasks?.[config.homeRoom + ':' + room.name]?.paused);
}

// Only maintain neutral walls on the surveyed line. Never target unrelated walls.
exports.enabled = enabled;
exports.managedWall = (room, s) => s.structureType === STRUCTURE_WALL && enabled(room) &&
  (require('home.construction').managed(room) ? require('home.construction').planned(s) :
    wallTiles[room.name].has(id(s.pos)) || require('colony.construction').plannedWall(room,s));

// Recheck against live geometry. One new wall may not disconnect any walkable
// tile in the Spawn component other than the proposed tile itself.
function safeWall(data, tile) {
  if (!layout.legal(data, tile) || data.sources.some(s => s.pos.getRangeTo(...tile) <= 1) ||
      data.room.controller.pos.getRangeTo(...tile) <= 1) return false;
  const base = layout.component(data), after = layout.component(data, [tile]);
  return base[key(tile)] && !base.some((v, i) => v && i !== key(tile) && !after[i]) &&
    data.structures.every(o => !o.my || ![STRUCTURE_SPAWN, STRUCTURE_EXTENSION, STRUCTURE_TOWER,
      STRUCTURE_STORAGE, STRUCTURE_LINK].includes(o.structureType) || adjacent(after, o.pos.x, o.pos.y));
}
function adjacent(seen, x, y) {
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) if (seen[(y+j)*50+x+i]) return true;
  return false;
}

exports.run = function (room, state) {
  if (require('colony.construction').managed(room)) return room.name === 'E22S38' ? 'E38_BLUEPRINT' : 'E37_BLUEPRINT';
  if (!enabled(room) || !control.hasCpu() || Game.time < (state.nextAt || 0)) return;
  state.tick = Game.time;
  state.nextAt = Game.time + 20;
  if (room.controller.level < 4 || room.controller.ticksToDowngrade < 5000 ||
      room.energyAvailable < Math.max(500, room.energyCapacityAvailable * 0.50) ||
      room.find(FIND_HOSTILE_CREEPS).length || room.find(FIND_HOSTILE_POWER_CREEPS).length) return 'RESERVE_OR_THREAT';
  const data = layout.snapshot(room);
  if (require('stage04.links').priority(room, data.sites)) return 'LINK_PRIORITY';
  if (!data.spawn || !data.storage || !data.structures.some(o => o.structureType === STRUCTURE_TOWER &&
      layout.active(o) && o.store[RESOURCE_ENERGY] >= 600)) return 'CORE_NOT_READY';
  const units = room.find(FIND_MY_CREEPS).filter(c => !c.spawning && c.ticksToLive > 50 &&
    c.getActiveBodyparts(WORK) && c.getActiveBodyparts(CARRY) && c.getActiveBodyparts(MOVE) &&
    (c.memory.home === room.name || c.memory.colony === room.name));
  if (units.length < 2 || !units.some(c => ['worker', 'colonyHarvester'].includes(c.memory.role))) return 'WORKFORCE_WAIT';
  const plan = plans[room.name];
  const core = data.structures.filter(o => o.my && [STRUCTURE_SPAWN, STRUCTURE_STORAGE, STRUCTURE_TOWER, 'terminal', 'factory'].includes(o.structureType))
    .map(o => [o.pos.x, o.pos.y]);
  const queue = [...core.map(p => [p, STRUCTURE_RAMPART]),
    ...plan.walls.concat(plan.existing).map(p => [p, STRUCTURE_WALL]),
    ...plan.gates.map(p => [p, STRUCTURE_RAMPART])];
  const missing = queue.filter(([p, type]) => {
    const s = layout.at(data.structures, p, type);
    return !s || type === STRUCTURE_RAMPART && (!s.my || s.isPublic);
  });
  state.total = queue.length;
  state.built = queue.length - missing.length;
  if (!missing.length) { delete state.target; delete state.intent; return 'LINE_BUILT'; }
  const active = data.sites.filter(s => s.my);
  const concurrent = room.name === config.homeRoom && active.length === 1 &&
    ['tower','terminal','lab','factory','extractor'].includes(active[0].structureType);
  if ((active.length && !concurrent) || Object.keys(Game.constructionSites).length >= 90) return 'SITE_WAIT';
  if (data.structures.some(o => o.my && o.structureType === STRUCTURE_RAMPART && o.hits < 3000)) return 'REINFORCE';
  const [tile, type] = missing[0];
  const [x, y] = tile;
  state.target = { x, y, type };
  const attempt = state.intent;
  const repeats = attempt && attempt.x === x && attempt.y === y && attempt.type === type &&
    state.built === attempt.built ? attempt.attempts : 0;
  if (repeats >= config.maxSiteAttempts) return 'ATTEMPTS_EXHAUSTED';
  if (room.lookForAt(LOOK_CREEPS, x, y).length || data.sites.some(o => layout.same(o.pos, tile))) return 'OCCUPIED';
  if (x < 2 || x > 47 || y < 2 || y > 47 || (data.terrain.get(x,y) & TERRAIN_MASK_WALL) ||
      data.natural.some(o => layout.same(o.pos, tile))) return 'INVALID_TILE';
  if (type === STRUCTURE_WALL) {
    if (!safeWall(data, tile)) return 'PATH_GUARD';
  } else if (data.structures.some(o => layout.same(o.pos, tile) &&
      !(o.structureType === STRUCTURE_ROAD || (o.my && o.structureType !== STRUCTURE_RAMPART)))) return 'RAMPART_CONFLICT';
  if (!control.hasCpu()) return 'CPU_WAIT';
  const code = room.createConstructionSite(x, y, type);
  state.intent = { x, y, type, code, tick: Game.time, attempts: repeats + 1, built: state.built };
  if (code !== OK) state.nextAt = Game.time + 100 * (repeats + 1);
  return code === OK ? 'SITE_REQUESTED' : 'SITE_REJECTED';
};
