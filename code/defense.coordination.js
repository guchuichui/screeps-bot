// One room-local order per tick. Neighbours share threat estimates only,
// never targets or movement orders. Persistent alerts survive a global reset.
const control = require('expansion.control');
const rooms = ['E22S36','E22S37','E22S38'];
const active = room => Game.shard?.name === 'shard3' && rooms.includes(room.name) &&
  room.controller?.my && !control.stopped() && control.flag('coordinatedDefense');
const range = (a,b) => Math.max(Math.abs(a.pos.x-b.pos.x), Math.abs(a.pos.y-b.pos.y));
const defender = c => ['defender','colonyDefender'].includes(c.memory?.role);
const charge = t => t.store?.[RESOURCE_ENERGY] ?? t.store?.getUsedCapacity?.(RESOURCE_ENERGY) ?? 0;
const ready = t => t.structureType === STRUCTURE_TOWER && (!t.isActive || t.isActive()) && charge(t)>=10;
const towerDamage = d => Math.max(150, Math.min(600, 600-30*(d-5)));
const player = c => c.owner?.username && !['Invader','Source Keeper'].includes(c.owner.username);
let plans = Object.create(null);

function power(c, type, method, base) {
  if (!c.body) return c.getActiveBodyparts(type)*base;
  let total=0;
  for (const p of c.body) if (p.type===type && p.hits>0)
    total+=base*(p.boost && BOOSTS[type]?.[p.boost]?.[method] || 1);
  return total;
}

function stats(c) {
  return {c, heal:power(c,HEAL,'heal',12), rangedHeal:power(c,HEAL,'rangedHeal',4),
    attack:power(c,ATTACK,'attack',30), ranged:power(c,RANGED_ATTACK,'rangedAttack',10),
    work:power(c,WORK,'dismantle',50), claim:c.getActiveBodyparts(CLAIM)};
}

function risk(units) {
  let heal=0, work=0, damage=0;
  for (const u of units) if (player(u.c)) {
    heal+=u.heal; work+=u.work; damage+=u.attack+u.ranged;
  }
  if (work>=500 || damage>=180 || (heal>=48 && work+damage>0))
    return {heal,work,damage};
}

// Compare only damage deliverable right now. A medic may contribute at
// most one heal (or ranged heal) per target estimate. No double counting.
function choose(enemies,towers,guards,assets) {
  let best;
  const healers=enemies.filter(u=>u.heal);
  // Bound target comparisons in an unusually crowded room. All healers
  // still contribute, including ones outside the candidate shortlist.
  const candidates=enemies.length<=16 ? enemies : [...enemies].sort((a,b)=>
    (b.work+b.heal+b.attack+b.ranged+b.claim)-(a.work+a.heal+a.attack+a.ranged+a.claim)).slice(0,16);
  for (const u of candidates) {
    const c=u.c;
    const armed=u.work+u.attack+u.ranged+u.claim+u.heal>0;
    const healing=healers.reduce((n,h)=>{
      const d=range(h.c,c);
      return n+(d<=1?h.heal:d<=3?h.rangedHeal:0);
    },0);
    const volley=towers.reduce((n,t)=>n+towerDamage(range(t,c)),0);
    const melee=guards.reduce((n,g)=>{
      const d=range(g.c,c);
      return n+(d<=1?g.attack:0)+(d<=3?g.ranged:0);
    },0);
    // Conservative approximation for a boosted TOUGH front layer.
    const armor=c.body?.find(p=>p.hits>0);
    const factor=armor?.type===TOUGH && armor.boost ? BOOSTS[TOUGH][armor.boost]?.damage || 1 : 1;
    const net=Math.floor((volley+melee)*factor)-healing;
    const critical=!!(u.attack || u.ranged || u.work || u.claim) &&
      assets.some(o=>range(o,c)<=(u.ranged?3:1));
    const priority=!armed ? 0 : net>0 ? 4 : critical ? 3 : u.work || u.ranged || u.attack || u.claim ? 2 : 1;
    const score=priority*100000 + (net>0 ? 10000/Math.ceil(c.hits/net) : net) +
      (critical?150:0) + (u.heal?50:0);
    if (!best || score>best.score) best={target:c,score,volley,melee,healing,net,critical};
  }
  return best;
}

function muster(room,units,raid,from) {
  const prev=Memory.expansion?.stage04?.defense?.[room.name];
  const local=units.length>0;
  if (!local && !raid && prev && !(prev.until>=Game.time) && prev.mode!=='IDLE') {
    Object.assign(prev,{tick:Game.time,mode:'IDLE',target:null,wanted:0,hold:false,wait:null,
      need:0,committed:0,heal:0,net:0,volley:0,melee:0,supply:[]});
  }
  if (!local && !raid && !(prev?.until>=Game.time)) return;
  if (!raid && !prev && !units.some(u=>u.work || u.attack || u.ranged || u.heal || u.claim)) return;
  const root=Memory.expansion ||= {tasks:{}};
  const stage=root.stage04 ||= {home:{},rooms:{}};
  const book=stage.defense ||= {};
  const state=book[room.name] ||= {};
  if (raid) {
    // Bridge the gap as a squad crosses a border one member at a time.
    if (raid.heal>=(state.peak||0) || !(state.peakAt>=Game.time-15)) {
      state.peak=raid.heal;
      state.peakAt=Game.time;
    }
    state.until=Game.time+90;
    state.from=from;
    state.seenAt=Game.time;
  }
  const heavy=state.until>=Game.time;
  const mine=room.find(FIND_MY_STRUCTURES);
  const towers=mine.filter(ready);
  const guards=Object.values(Game.creeps).filter(c=>defender(c) && c.room?.name===room.name &&
    c.memory.home===room.name);
  const fighters=guards.filter(c=>!c.spawning).map(stats);
  const assets=mine.filter(o=>['tower','spawn','storage','terminal','rampart'].includes(o.structureType));
  assets.push(room.controller);
  if (heavy && local) assets.push(...room.find(FIND_STRUCTURES).filter(o=>o.structureType===STRUCTURE_WALL));
  const decision=local && choose(units,towers,fighters,assets);
  // Reserve fire on distant groups with enough healing. Keep firing at a breach,
  // at close range or alongside defenders; never idle against solo raiders.
  const hold=!!(decision && heavy && decision.net<=0 && !decision.critical && !decision.melee &&
    !towers.some(t=>range(t,decision.target)<=10) && !room.controller.safeMode);
  const localThreat=units.some(u=>player(u.c) && (u.work || u.attack || u.ranged || u.claim));
  const warning=heavy && !localThreat;
  const summary={tick:Game.time,mode:localThreat?'CONTACT':heavy?'ALERT':local?'LOCAL':'IDLE',
    target:decision?.target?.name || null,heal:decision?.healing||0,volley:decision?.volley||0,
    melee:decision?.melee||0,net:decision?.net||0,hold};
  if (heavy && state.mode!==summary.mode) console.log('[defense] '+room.name+' '+summary.mode+' from '+state.from);
  Object.assign(state,summary);
  // Estimate sustained tower support conservatively; at the border a
  // tower contributes only 150. No speculative melee in the fire order.
  const support=Math.min(300*towers.length, localThreat && decision ? decision.volley : 150*towers.length);
  const need=heavy ? Math.max(300, (state.peak||0)+120-support) : 0;
  const committed=guards.reduce((n,c)=>n+(c.spawning ?
    (c.memory.guardPower || 0) : c.ticksToLive<40?0:power(c,ATTACK,'attack',30)),0);
  // Two independent Spawns can finish a pair of 20/20 guards on the
  // historical 5600 energy pool without assuming any replenishment.
  const split=warning && mine.filter(o=>o.structureType===STRUCTURE_SPAWN &&
    (!o.isActive || o.isActive())).length>=2 && room.energyCapacityAvailable>=5500;
  const capacity=Math.max(0,Math.min(split?20:25,Math.floor(((room.energyCapacityAvailable||0)-300)/130)));
  const cap=warning?2:3;
  const wanted=!heavy ? 0 : capacity<5 ? Number(localThreat) :
    Math.min(cap,guards.length+Math.ceil(Math.max(0,need-committed)/(capacity*30)));
  Object.assign(state,{need,committed,wanted});
  // Borrow at most two high-capacity carriers. The remaining
  // workers keep harvesting and refilling production against pure dismantlers.
  const carriers=heavy ? Object.values(Game.creeps).filter(c=>c.room?.name===room.name && c.memory.home===room.name &&
    !c.spawning && ['worker','colonyUpgrader','colonyBuilder','colonyHarvester'].includes(c.memory.role) &&
    c.getActiveBodyparts(CARRY) && c.getActiveBodyparts(MOVE)).sort((a,b)=>
      Number(a.memory.role==='colonyHarvester')-Number(b.memory.role==='colonyHarvester') ||
      b.getActiveBodyparts(CARRY)-a.getActiveBodyparts(CARRY) || (a.name<b.name?-1:1)) : [];
  const supply=carriers.slice(0, Math.min(2,Math.max(0,carriers.length-1))).map(c=>c.name);
  state.supply=supply;
  const plan={tick:Game.time,heavy,warning,state,wanted,guards:guards.length,
    supply,unarmed:units.every(u=>!u.attack && !u.ranged),
    target:decision?.target,hold,localThreat,capacity};
  plans[room.name]=plan;
}

exports.prepare = function () {
  plans=Object.create(null);
  const owned=rooms.map(n=>Game.rooms[n]).filter(r=>r && active(r));
  const groups=owned.map(room=>{
    const units=room.find(FIND_HOSTILE_CREEPS).filter(c=>c.pos && c.getActiveBodyparts).map(stats);
    return {room,units,risk:risk(units)};
  });
  for (const g of groups) {
    const adjacent=groups.filter(a=>a.risk && Math.abs(rooms.indexOf(a.room.name)-rooms.indexOf(g.room.name))===1)
      .sort((a,b)=>b.risk.heal-a.risk.heal)[0];
    const report=g.risk?g:adjacent;
    muster(g.room,g.units,report?.risk,report?.room.name);
  }
};

const order = room => plans[room.name]?.tick===Game.time ? plans[room.name] : undefined;
exports.order=order;

// Reserve a cheap worker. Never pre-empt local economic recovery, and cap
// successful launches even if attackers repeatedly leave and re-enter.
exports.request = function (room,healthy) {
  const plan=order(room);
  if (!plan?.heavy) return null;
  const s=plan.state;
  s.launches=(s.launches||[]).filter(t=>Game.time-t<1500);
  const wait=reason=>{s.wait=reason;return {count:0};};
  if (!healthy || room.controller.ticksToDowngrade<5000) return wait('ECONOMY');
  if (room.controller.safeMode>150) return wait('PROTECTED');
  if (plan.guards>=plan.wanted) return wait('COVERED');
  if (plan.warning && (!room.storage?.my || charge(room.storage)<3000)) return wait('STORAGE');
  if (s.launches.length>=4 || s.launches[s.launches.length-1]===Game.time) return wait('LIMIT');
  if (s.retryAt>Game.time) return wait('RETRY');
  // A recovering room may have only its first Spawn. Permit just one
  // small contact guard, never drain this budget on a neighbouring alert.
  if (plan.capacity<5) {
    if (plan.warning || room.energyAvailable<300) return wait('CAPACITY');
    s.wait='LIGHT_GUARD';
    return {count:1,body:[ATTACK,MOVE],power:30};
  }
  const pairs=Math.min(plan.capacity,Math.floor((room.energyAvailable-300)/130));
  if (pairs<Math.min(10,plan.capacity) || (plan.warning && pairs<plan.capacity)) return wait('ENERGY');
  const body=Array(pairs).fill(ATTACK).concat(Array(pairs).fill(MOVE));
  s.wait='READY';
  return {count:plan.wanted,body,power:pairs*30};
};

exports.record = function (room,result,power) {
  if (!power) return;
  const s=order(room).state;
  s.lastSpawn={tick:Game.time,power,result};
  if (result===OK) s.launches.push(Game.time);
  else s.retryAt=Game.time+10;
};
