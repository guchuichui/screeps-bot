// E22S38 has only one Source but a large stockpile beside the controller.
// Stop recruiting as soon as the reserve, defense or RCL guard changes.
const control=require('expansion.control');
exports.active = room => room.name==='E22S38' && Game.shard?.name==='shard3' &&
  room.controller?.my && room.controller.level===6 && room.storage?.my &&
  room.storage.store[RESOURCE_ENERGY]>=250000 && control.flag('e22s38Rush') &&
  !Memory.expansion?.stage04Paused && Game.cpu.bucket>=3000 &&
  !require('defense.coordination').order(room)?.heavy &&
  !room.find(FIND_HOSTILE_CREEPS).length && !room.find(FIND_HOSTILE_POWER_CREEPS).length;
