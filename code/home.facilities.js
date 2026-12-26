// Additive RCL7 queue. Stage04 owns the Spawn/Extension/Storage/Link lifecycle.
const plan = require('stage04.plan-b');
const layout = require('stage04.layout');
const config = require('expansion.config');
const control = require('expansion.control');

const queue = [
  ['tower', [plan.southTower], 3],
  ['terminal', [plan.terminal], 1],
  ['factory', [plan.factory], 1],
  ['lab', plan.labs, 6],
  ['extractor', [plan.extractor], 1],
];

function safe(data, type, tile) {
  const base = layout.component(data);
  if (type === 'extractor') {
    // A Mineral is normally on wall terrain. Only this structure may overlap it.
    return data.room.find(FIND_MINERALS).some(m => layout.same(m.pos, tile)) &&
      !data.structures.concat(data.sites).some(o => layout.same(o.pos, tile)) &&
      base.some((v, i) => v && Math.max(Math.abs(i % 50 - tile[0]), Math.abs(Math.floor(i / 50) - tile[1])) === 1);
  }
  if (!layout.legal(data, tile)) return false;
  const reserved = [...plan.spawns, ...plan.links, ...plan.extensions].filter(p =>
    !data.structures.concat(data.sites).some(o => layout.same(o.pos, p)));
  return layout.connected(data, [tile, ...reserved], base);
}

exports.run = function (room, state, population) {
  state.tick = Game.time;
  if (!room.controller?.my || room.controller.level < 7 || room.name !== config.homeRoom ||
      !control.flag('autoRcl7') || control.stopped() || Memory.expansion?.stage04Paused ||
      config.homeConstructionHold || !control.hasCpu()) return 'PAUSED';
  if (room.find(FIND_HOSTILE_CREEPS).length || room.find(FIND_HOSTILE_POWER_CREEPS).length ||
      room.controller.ticksToDowngrade < 10000 || population.workers < 3 || population.work < 6 ||
      room.energyAvailable < Math.max(3750, room.energyCapacityAvailable * 0.75)) return 'RESERVE_OR_THREAT';
  const data = layout.snapshot(room);
  if (!data.spawn || !layout.active(layout.at(data.structures, plan.spawns[0], STRUCTURE_SPAWN)) ||
      !data.storage || !layout.same(data.storage.pos, plan.storage)) return 'CORE_WAIT';
  if (state.intent) {
    const {type, tile} = state.intent;
    if (layout.at(data.structures, tile, type) || layout.at(data.sites, tile, type)) {
      state.lastObserved = { type, tile, tick: Game.time };
      delete state.intent;
    }
  }
  if (require('stage04.links').priority(room, data.sites)) return 'LINK_PRIORITY';
  const active = data.sites.filter(o => o.my);
  if (active.length >= 2 || active.some(o => ![STRUCTURE_WALL, STRUCTURE_RAMPART, STRUCTURE_LINK].includes(o.structureType)) ||
      Object.keys(Game.constructionSites).length >= 90) return 'SITE_WAIT';
  for (const [type, tiles, target] of queue) {
    const cap = CONTROLLER_STRUCTURES[type]?.[room.controller.level];
    if (!cap) return 'RCL_OR_LIMIT_WAIT';
    const count = data.structures.filter(s => s.structureType === type).length;
    if (count >= Math.min(target, cap)) continue;
    const tile = tiles.find(p => !layout.at(data.structures, p, type));
    if (!tile) return 'LAYOUT_MISMATCH';
    state.target = { type, tile };
    if (type !== 'tower' && !(data.storage.store[RESOURCE_ENERGY] >= config.homeSupportStorageReserve)) return 'STORAGE_RESERVE';
    const previous = state.intent;
    const repeated = previous?.type === type && previous.tile[0] === tile[0] && previous.tile[1] === tile[1];
    if (repeated && previous.attempts >= config.maxSiteAttempts) return 'ATTEMPTS_EXHAUSTED';
    if (repeated && Game.time < previous.nextAt) return 'BACKOFF';
    if (!safe(data, type, tile)) return 'TILE_OR_PATH_BLOCKED';
    if (!control.hasCpu()) return 'CPU_WAIT';
    const code = room.createConstructionSite(...tile, type);
    const attempts = repeated ? previous.attempts + 1 : 1;
    state.intent = { tick: Game.time, type, tile, code, attempts, nextAt: Game.time + 100 * attempts };
    return code === OK ? 'SITE_REQUESTED' : 'SITE_REJECTED';
  }
  delete state.target;
  return 'RCL7_BUILT';
};
