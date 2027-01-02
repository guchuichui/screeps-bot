// Disaster recovery is separate from expansion and the normal migration queue.
// Never dismantles anything. Use only the surveyed shard3 rooms and blueprint.
const config = require('expansion.config');
const control = require('expansion.control');
const bp = require('home.blueprint');
const travel = require('expansion.travel');
const work = require('colony.work');
const alert = require('defense.alert');
const home = 'E22S36', primary = 'E22S37', backup = 'E22S38';
const role = 'homeRescuer';
const energy = obj => obj?.store?.[RESOURCE_ENERGY] || 0;
const enabled = () => Game.shard?.name==='shard3' && config.homeRoom===home &&
  !control.stopped() && !Memory.expansion?.stage04Paused && control.flag('homeRescue');
const active = () => Memory.expansion?.stage04?.rescue?.active===true;
exports.active = active;
const usable = c => !c.spawning && c.ticksToLive>150 && [WORK,CARRY,MOVE].every(p=>c.getActiveBodyparts(p));
const quiet = room => room?.controller?.my && (room.controller.safeMode ||
  !room.find(FIND_HOSTILE_CREEPS).some(alert.military) && !room.find(FIND_HOSTILE_POWER_CREEPS).length);
const live = room => room.find(FIND_MY_SPAWNS).filter(o=>!o.isActive || o.isActive());
const match = (o,[x,y]) => o.pos.x===x && o.pos.y===y;
function note(s,code,detail) {
  if (s.reason!==code) {
    (s.history ||= []).push({tick:Game.time,code,detail});
    if (s.history.length>12) s.history.shift();
  }
  s.reason=code;
}
function start(room) {
  const root=Memory.expansion ||= {tasks:{}};
  const stage=root.stage04 ||= {home:{},rooms:{}};
  return stage.rescue={active:true,started:Game.time,level:room.controller.level,
    initial:room.controller.progress,launches:0,errors:0,donors:{},attempts:{}};
}

// Emergency pioneers and reconstruction shuttles use separate finite budgets.
// Only E22S37 can fund the latter. Emergency replacements always take priority.
function supplied(room) {
  // Allow a full load for both shuttles above the 200k donor floor.
  return room?.storage?.my && energy(room.storage)>=200000+2*400 && quiet(room) &&
    !Memory.expansion.tasks?.[home+':'+primary]?.paused &&
    !require('defense.coordination').order(room)?.heavy;
}
exports.offer = function (spawn) {
  if (!active() || !enabled() || !control.flag('autoBootstrap') || !control.hasCpu()) return;
  const s=Memory.expansion.stage04.rescue;
  const room=spawn.room, name=room.name;
  if (![primary,backup].includes(name) || s.checked!==Game.time || !s.need ||
      s.nextLaunch>Game.time || s.errors>=4) return;
  const convoy=s.convoy;
  if (convoy ? name!==primary || (s.tripsStarted||0)>=6 : s.launches>=9) return;
  const wait=reason=>{s.donors[name]={tick:Game.time,reason};};
  if (name===backup && (Game.time-s.started<150 || Game.time-(s.lastPrimary || 0)<150 ||
      (s.backups||0)>=3 || !quiet(Game.rooms[primary]))) return wait('BACKUP_STANDBY');
  if (!quiet(room) || spawn.spawning || !quiet(Game.rooms[home]) ||
      Memory.expansion.tasks?.[home+':'+name]?.paused || room.controller.ticksToDowngrade<30000 ||
      room.find(FIND_HOSTILE_CREEPS).some(alert.military)) return wait('UNSAFE_DONOR');
  const staff=Object.values(Game.creeps).filter(c=>c.memory.colony===name && c.room.name===name && usable(c));
  if (staff.filter(c=>c.memory.role==='colonyHarvester').length<2 ||
      !staff.some(c=>c.memory.role==='colonyUpgrader')) return wait('LOCAL_WORKFORCE');
  const towers=room.find(FIND_MY_STRUCTURES).filter(o=>o.structureType===STRUCTURE_TOWER);
  if (!towers.length || towers.some(o=>energy(o)<600) || energy(room.storage)<50000 ||
      room.energyAvailable<Math.max(2000,room.energyCapacityAvailable*0.9)) return wait('LOCAL_RESERVE');
  if (convoy && (!supplied(room) || room.energyAvailable<2300)) return wait('CONVOY_RESERVE');
  const body=[WORK,WORK,WORK,WORK,CARRY,CARRY,CARRY,CARRY,MOVE,MOVE,MOVE,MOVE];
  if (convoy) body.push(CARRY,CARRY,CARRY,CARRY,MOVE,MOVE,MOVE,MOVE);
  const unit=(convoy?'rebuild-':'rescue-')+name+'-'+Game.time;
  const code=spawn.spawnCreep(body,unit,{memory:{role,home,donor:name,targetRoom:home,convoy:!!convoy}});
  s.donors[name]={tick:Game.time,reason:'SPAWN',code,unit};
  s.nextLaunch=Game.time+100;
  if (code!==OK) { if (code!==ERR_BUSY && code!==ERR_NOT_ENOUGH_ENERGY) s.errors++; return; }
  if (convoy) s.tripsStarted=(s.tripsStarted||0)+1;
  else s.launches++;
  if (name===primary) s.lastPrimary=Game.time;
  else s.backups=(s.backups||0)+1;
  s.need=false;
  s.pending={unit,until:Game.time+(convoy?65:45)};
};

function nextSite(room,s,structures) {
  const count=t=>structures.filter(o=>o.structureType===t && o.my).length;
  const spawns=count('spawn'), ext=count('extension'), towers=count('tower');
  const fortified=control.flag('autoFortify');
  const exists=(type,p)=>structures.some(o=>o.structureType===type && match(o,p));
  const free=(t,p)=>!structures.some(o=>match(o,p) && !(o.my && o.structureType==='rampart' && t!=='rampart'));
  const candidates=(t,ps=bp[t])=>ps.filter(p=>free(t,p));
  if (!spawns) return ['spawn',candidates('spawn',[bp.spawn[1],bp.spawn[0]])];
  if (!towers) return ['tower',candidates('tower')];
  if (fortified) {
    const missing=bp.constructedWall.filter(p=>!exists('constructedWall',p) && free('constructedWall',p));
    if (missing.length) return ['constructedWall',missing];
    const unshielded=structures.filter(o=>o.my && ['spawn','tower','storage'].includes(o.structureType) &&
      bp[o.structureType].some(p=>match(o,p))).map(o=>[o.pos.x,o.pos.y]).filter(p=>!exists('rampart',p));
    if (unshielded.length) return ['rampart',unshielded];
  }
  if (ext<5) return ['extension',candidates('extension')];
  if (towers<2) return ['tower',candidates('tower')];
  if (!room.storage?.my) return ['storage',candidates('storage')];
  if (ext<10) return ['extension',candidates('extension')];
  if (towers<3) return ['tower',candidates('tower')];
  if (ext<20) return ['extension',candidates('extension')];
  if (spawns<2) return ['spawn',candidates('spawn')];
  if (ext<50) return ['extension',candidates('extension')];
}

function plan(room,s,workers) {
  if (!control.flag('autoBuildSpawn') || config.homeConstructionHold) return note(s,'BUILD_PAUSED');
  if (!quiet(room)) return note(s,'THREAT');
  const sites=room.find(FIND_CONSTRUCTION_SITES);
  if (sites.some(o=>o.my)) return note(s,'BUILDING');
  if (Object.keys(Game.constructionSites).length>=90) return note(s,'SITE_LIMIT');
  const structures=room.find(FIND_STRUCTURES);
  const next=nextSite(room,s,structures);
  if (!next) {
    if (workers>=4 && room.energyAvailable>=3750 && s.confirmedUpgrade &&
        room.controller.ticksToDowngrade>=30000 && room.controller.level>=7) {
      s.active=false;
      s.completed=Game.time;
      return note(s,'RECOVERED');
    }
    return note(s,'VERIFY_ECONOMY');
  }
  const [type,tiles]=next;
  const limit=CONTROLLER_STRUCTURES[type]?.[room.controller.level]||0;
  if (structures.filter(o=>o.structureType===type).length>=limit) return note(s,'RCL_WAIT');
  const to=tiles.find(p=>!(room.getTerrain().get(...p)&TERRAIN_MASK_WALL) &&
    !sites.some(o=>match(o,p)) && (type==='rampart'||!room.lookForAt(LOOK_CREEPS,...p).length) &&
    (s.attempts[type+'/'+p]||0)<4);
  if (!to) return note(s,'TILE_WAIT',type);
  if (!control.hasCpu()) return;
  const code=type==='spawn' ? room.createConstructionSite(...to,type,'Home-'+to.join('-')) :
    room.createConstructionSite(...to,type);
  s.lastSite={tick:Game.time,type,to,code};
  const id=type+'/'+to;
  if (![ERR_FULL,ERR_RCL_NOT_ENOUGH].includes(code)) s.attempts[id]=(s.attempts[id]||0)+1;
  s.nextPlan=Game.time+(code===OK?10:75);
  note(s,code===OK?'SITE_REQUESTED':'SITE_ERROR',s.lastSite);
}

function act(c,method,target,range,arg) {
  const result=work.action(c,method,target,range,arg);
  if (result.code==='REPATH_EXHAUSTED') { delete c.memory.navigation; delete c.memory._move; }
  return result;
}
// A local WORK cycle can take many ticks. Keep collecting after the first
// harvest, but spend a partial load immediately if the source runs dry.
function localSupply(c) {
  const m=c.memory, room=c.room;
  if (m.retryLocalAt>Game.time) return true;
  if (!energy(c)) {
    const drop=room.find(FIND_DROPPED_RESOURCES).find(o=>o.resourceType===RESOURCE_ENERGY &&
      o.amount>=20 && c.pos.getRangeTo(o)<=1 &&
      !Object.values(Game.creeps).some(peer=>peer.memory.rebuildPickup?.tick===Game.time &&
        peer.memory.rebuildPickup.id===o.id));
    if (drop && c.pickup(drop)===OK) {
      work.releaseHarvest(c);
      m.rebuildPickup={tick:Game.time,id:drop.id};
      m.working=true;
      travel.record(c,'PICKUP',OK);
      return true;
    }
  }

  // The single station on the west Source belongs to the home workforce.
  // Allow for both shuttles harvesting 8 each before the next tick.
  const rows=work.sources(room).filter(row=>row.slots.length>1 && row.source.energy>=150+2*8);
  const result=work.harvest(c,true,rows);
  if (result.code==='MOVING' || (result.code==='HARVEST' && result.apiCode===OK)) {
    if (result.code==='HARVEST') delete m.localMisses;
    return true;
  }
  work.releaseHarvest(c);
  if (energy(c)) {
    m.working=true;
    return false;
  }

  // Use the warehouse only above both the production and migration reserves.
  const reserve=Math.max(config.homeSupportStorageReserve,config.homeMigrationReserve);
  const free=c.store.getFreeCapacity(RESOURCE_ENERGY);
  if (room.storage?.my && energy(room.storage)>=reserve+2*free && room.energyAvailable>=300 &&
      !(m.storageRetryAt>Game.time)) {
    const load=act(c,'withdraw',room.storage,1,RESOURCE_ENERGY);
    if (load.code==='WITHDRAW' && load.apiCode===OK) { m.working=true; return true; }
    if (load.code==='MOVING') return true;
    m.storageRetryAt=Game.time+30;
  }
  m.localMisses=(m.localMisses||0)+1;
  if (m.localMisses<3) {
    m.retryLocalAt=Game.time+3;
    return true;
  }
  return false;
}

function rebuild(c,room,s) {
  const m=c.memory, donor=Game.rooms[primary];
  const enabled=s.active && control.flag('rebuildConvoy') && control.flag('autoBootstrap');
  const safe=enabled && supplied(donor) && quiet(room) &&
    !require('defense.coordination').order(room)?.heavy;
  if (c.room.name===primary) {
    delete m.returnUntil;
    delete m.retryLocalAt;
    delete m.localMisses;
    if (c.pos.y===0 && !energy(c)) {
      travel.record(c,'ENTER_DONOR',c.move(5));
      return true;
    }
    if (!safe || (c.ticksToLive<100 && !energy(c))) {
      m.role='colonyBuilder';
      m.home=m.colony=primary;
      delete m.targetRoom;
      delete m.convoy;
      return true;
    }
    return false; // Original initial load and north gate.
  }
  if (c.room.name!==home) return false;
  if (!enabled) {
    work.releaseHarvest(c);
    delete m.convoy;
    delete m.returnUntil;
    return false;
  }
  // Commit to a single trip after repeated misses, including across resets.
  // Recheck safety on every tick and abandon a stalled trip.
  const canReturn=safe && c.ticksToLive>=100 && !energy(c);
  if (!canReturn || Game.time>=m.returnUntil) delete m.returnUntil;
  if (c.pos.y===49 && !m.returnUntil) {
    travel.record(c,'ENTER_HOME',c.move(1));
    return true;
  }
  if (!energy(c)) m.working=false;
  else if (!c.store.getFreeCapacity(RESOURCE_ENERGY) || !m.harvestSlotUntil ||
      room.energyAvailable<300 || room.controller.ticksToDowngrade<4000 || !quiet(room)) m.working=true;
  if (m.working) {
    delete m.localMisses;
    delete m.retryLocalAt;
    return false;
  }
  if (!m.returnUntil) {
    if (localSupply(c)) return true;
    delete m.localMisses;
    if (energy(c)) return false;
    if (!canReturn) {
      m.retryLocalAt=Game.time+5;
      travel.record(c,'LOCAL_SUPPLY_WAIT');
      return true;
    }
    m.returnUntil=Game.time+100;
    delete m.navigation;
    delete m._move;
  }
  if (c.pos.y===49) travel.record(c,'CROSS_SOUTH',c.move(5));
  else actMove(c,new RoomPosition(30,49,home));
  return true;
}
function pioneer(c,s,room) {
  if (c.spawning) return;
  const here=c.room;
  if (c.memory.convoy && rebuild(c,room,s)) return;
  if (here.name!==home) {
    if (!quiet(here) || !quiet(room)) return travel.record(c,'THREAT_WAIT');
    if (here.name===c.memory.donor && !energy(c) && energy(here.storage)>50000) {
      return act(c,'withdraw',here.storage,1,RESOURCE_ENERGY);
    }
    // Enter the surveyed private gates instead of the closest sealed exit.
    const x=c.memory.convoy ? 29 : here.name===backup ? 38 : (c.name.charCodeAt(c.name.length-1)%2 ? 29 : 30);
    if (c.pos.y===0) return travel.record(c,'CROSS_NORTH',c.move(1));
    return actMove(c,new RoomPosition(x,0,here.name));
  }
  if (c.pos.y===49) return travel.record(c,'ENTER_HOME',c.move(1));
  if (!s.active) { c.memory.role='worker'; delete c.memory.targetRoom; return; }
  if (!energy(c)) c.memory.working=false;
  if (!c.store.getFreeCapacity(RESOURCE_ENERGY)) c.memory.working=true;
  if (!c.memory.working) {
    const result=work.harvest(c,true);
    if (energy(c) && ['SOURCE_REGEN_WAIT','NO_REACHABLE_HARVEST_SLOT'].includes(result.code)) c.memory.working=true;
    return;
  }
  work.releaseHarvest(c);
  const ctrl=room.controller;
  // Short bursts offset downgrade while leaving most energy for construction.
  if (s.keeper===c.name && Game.time-(s.lastUpgrade||0)>250) s.burst=6;
  if ((s.keeper===c.name && (!s.confirmedUpgrade || s.burst>0 ||
      ctrl.ticksToDowngrade<12000)) || ctrl.ticksToDowngrade<4000) {
    if (act(c,'upgradeController',ctrl,3).apiCode===OK && c.memory.lastAction.code==='UPGRADECONTROLLER')
      { s.lastUpgrade=Game.time; s.burst=Math.max(0,(s.burst||0)-1); }
    return;
  }
  if (alert.refuel(c)) return;
  if (c.memory.convoy && s.convoy && room.energyAvailable>=300) {
    const job=room.find(FIND_MY_CONSTRUCTION_SITES)[0];
    if (job) return act(c,'build',job,3);
  }
  if (work.deliver(c)) return;
  const low=room.find(FIND_MY_STRUCTURES).find(o=>o.structureType===STRUCTURE_TOWER && energy(o)<650);
  if (low) return act(c,'transfer',low,1,RESOURCE_ENERGY);
  const weak=room.find(FIND_STRUCTURES).find(o=>o.hits<10000 &&
    (o.structureType===STRUCTURE_RAMPART && o.my ||
     o.structureType===STRUCTURE_WALL && bp.constructedWall.some(p=>match(o,p))));
  if (weak) return act(c,'repair',weak,3);
  const site=room.find(FIND_MY_CONSTRUCTION_SITES)[0];
  if (site) return act(c,'build',site,3);
  return act(c,'upgradeController',ctrl,3);
}
function actMove(c,pos) {
  const result=travel.to(c,pos,0);
  if (result.code==='REPATH_EXHAUSTED') { delete c.memory.navigation; delete c.memory._move; }
}
exports.run = function () {
  if (!enabled()) return;
  const room=Game.rooms[home];
  if (!room?.controller?.my || room.controller.level<6 || room.controller.pos?.x!==17 ||
      room.controller.pos.y!==37) return;
  let s=Memory.expansion?.stage04?.rescue;
  if (!s && !live(room).length && !room.storage && room.energyCapacityAvailable===0) s=start(room);
  if (!s) return;
  const all=Object.values(Game.creeps);
  const units=all.filter(c=>c.memory.role===role && c.memory.home===home);
  if (!s.active && !units.length) return;
  if (!control.hasCpu()) return;
  const workers=all.filter(c=>c.memory.home===home && c.room.name===home && c.memory.role==='worker' && usable(c));
  s.checked=Game.time;
  if (room.controller.level>s.level || room.controller.progress>s.initial) s.confirmedUpgrade ||= Game.time;
  if (s.pending && (Game.creeps[s.pending.unit] || Game.time>s.pending.until)) delete s.pending;
  const landed=units.filter(c=>!c.spawning && c.room.name===home && c.getActiveBodyparts(WORK));
  if (!landed.some(c=>c.name===s.keeper)) s.keeper=landed.find(c=>!c.memory.convoy)?.name;
  s.living=units.length;
  s.arrived=landed.length;
  const hasSpawn=live(room).length>0;
  s.convoy=!!(s.active && hasSpawn && workers.length>=4 && control.flag('rebuildConvoy') &&
    control.flag('autoBuildSpawn') && !config.homeConstructionHold &&
    room.energyCapacityAvailable<3750 && room.find(FIND_MY_CONSTRUCTION_SITES).length);
  s.need=s.active && !s.pending && (s.convoy ?
    units.length<2 && (s.tripsStarted||0)<6 :
    workers.length<4 && units.length<3 &&
    units.filter(c=>c.spawning || c.ticksToLive>150).length < (hasSpawn?1:3));
  for (const c of units) {
    if (!control.hasCpu()) break;
    try { pioneer(c,s,room); }
    catch (err) { s.unitError={tick:Game.time,name:c.name,reason:String(err)}; }
  }
  if (s.active && Game.time>=(s.nextPlan||0) && control.hasCpu()) {
    s.nextPlan=Game.time+10;
    plan(room,s,workers.length);
  }
};
