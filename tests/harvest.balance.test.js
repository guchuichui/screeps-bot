const assert = require('assert/strict');
const {world} = require('./world');

module.exports = function () {
  const w = world({autoBootstrap:true});
  w.Game.shard = {name:'shard3'};
  w.Memory.expansion = { tasks: {} };
  const room = w.home, economy = w.load('home.economy');
  room.memory = {};
  room.controller.level = 7;
  room.controller.ticksToDowngrade = 100000;
  room.energyAvailable = room.energyCapacityAvailable = 5600;
  const body = economy.body(room, 6);
  assert.equal(body.filter(p=>p==='work').length,5);
  assert.equal(body.reduce((n,p)=>n+w.constants.BODYPART_COST[p],0),1100);
  assert.equal(economy.body(room, 2),null);
  room.energyAvailable=300;assert.equal(economy.body(room, 6),null);
  room.energyAvailable=5600;
  const north={id:'N',pos:{x:30,y:22},energy:3000},east={id:'E',pos:{x:38,y:28},energy:3000};
  room.find = kind => kind===105 ? [north,east] : [];
  room.getTerrain = () => ({get:(x,y)=> x<=31 && !(x===29 && y===23) ? 1 : 0});
  const unit = name => w.Game.creeps[name]={
    name, room, memory:{home:room.name,role:'worker'}, ticksToLive:800,
    store:{energy:0,getFreeCapacity:()=>300},
    pos:{x:33,y:29,getRangeTo:p=>Math.max(Math.abs(33-p.x),Math.abs(29-p.y)),findPathTo:p=>[p]},
    getActiveBodyparts:()=>5, moveTo:()=>0, transfer:()=>0, withdraw:()=>0
  };
  const a=unit('a'), b=unit('b');
  economy.collect(a);economy.collect(b);
  assert.equal(a.memory.sourceId,'N');assert.equal(b.memory.sourceId,'E');
  a.pos.findPathTo=()=>{throw Error('lease should avoid a new path search');};
  w.Game.time++;economy.collect(a);
  delete w.Game.creeps.a;
  const c=unit('c');economy.collect(c);assert.equal(c.memory.sourceId,'N');
  north.energy=0;economy.collect(c);assert.equal(c.memory.sourceId,'E');
  east.energy=0;c.store.energy=25;economy.collect(c);
  assert.equal(c.memory.working,true);assert.equal(c.memory.harvestSlotUntil,undefined);
  room.storage={my:true,pos:{x:30,y:33},store:{energy:3000,getFreeCapacity:()=>10000}};
  const d=unit('d');
  room.energyAvailable=300;
  economy.collect(d);assert(d.memory.working && d.memory.fromBuffer);
  room.energyAvailable=5600;
  assert.equal(economy.buffer(d),false);
  assert.equal(economy.buffer(c),true);
  w.Memory.expansion.balanceHarvest=false;
  assert.equal(economy.collect(c),false);assert.equal(economy.body(room,6),null);

  const colony=w.target(0,{my:true,level:6,ticksToDowngrade:10000});
  colony.storage=room.storage;colony.storage.structureType='storage';
  colony.structures=[colony.storage];colony.sites=[{structureType:'constructedWall'}];
  const miner=unit('miner'), builder=unit('builder'), actions=[];
  for (const u of [miner,builder]) {
    u.memory={colony:colony.name,role:u===miner?'colonyHarvester':'colonyBuilder',working:true};
    u.room=colony;u.store.energy=100;u.pos.findClosestByPath=list=>list[0];
    u.build=()=>{actions.push('build');return 0;};
    u.transfer=()=>{actions.push('store');return 0;};
  }
  const worker=w.load('colony.worker');
  worker.run(miner);worker.run(builder);delete w.Game.creeps.builder;worker.run(miner);
  assert.deepEqual(actions,['store','build','build']);
  console.log('PASS body fallback, single-slot lease, depletion, buffer, colony builder fallback');
  return 5;
};
