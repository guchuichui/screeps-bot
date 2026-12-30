const assert = require('assert/strict');

const {world} = require('./world');
const caps = {spawn:[2,3],extension:[50,60],tower:[3,6],link:[4,6],storage:[1,1],terminal:[1,1],
  lab:[6,10],factory:[1,1],constructedWall:[2500,2500],rampart:[2500,2500],road:[2500,2500],
  powerSpawn:[0,1],nuker:[0,1],extractor:[1,1]};
module.exports=function setup(index=0) {
  const name=index?'E22S38':'E22S37';
  const live=require(index?'./e38.live.json':'./e37.live.json');
  const {terrain}=require('./defense.terrain.json')[name];
  const {target,retire}=require(index?'../code/e38.blueprint':'../code/e37.blueprint');
  const w=world({autoBootstrap:true,autoBuildSpawn:true,e22s37Growth:true});
  const {Game,Memory}=w;
  Game.shard={name:'shard3'};
  Game.time=102+index;
  w.setGlobal('STRUCTURE_LINK','link');
  w.setGlobal('STRUCTURE_WALL','constructedWall');
  w.setGlobal('FIND_HOSTILE_POWER_CREEPS',120);
  w.setGlobal('LOOK_CREEPS','creep');
  for(const [t,[a,b]] of Object.entries(caps)) w.constants.CONTROLLER_STRUCTURES[t]={7:a,8:b};
  const pos=(x,y)=>({x,y,roomName:name});
  const room=w.target(index,{level:7,ticksToDowngrade:150000,my:true,pos:index?pos(25,18):pos(15,6)});
  const log=[];
  let id=1;
  function asset(type,x,y) {
    const capacity=({tower:1000,spawn:300,extension:room.controller.level===7?100:200,storage:1000000,terminal:300000})[type]||0;
    return {id:String(id++),structureType:type,pos:pos(x,y),my:!['road','constructedWall','terminalNode'].includes(type),
      hits:10000,hitsMax:100000,store:{energy:type==='terminal'?0:capacity,getCapacity(){return capacity;},
        getFreeCapacity(){return capacity-this.energy;},getUsedCapacity(){return this.energy;}},
      destroy(){log.push(['destroy',type,x,y]);return 0;}};
  }
  Object.assign(room,{getTerrain:()=>({get:(x,y)=>Number(terrain[y*50+x])}),
    structures:Object.entries(live.structures).flatMap(([t,ps])=>ps.map(p=>asset(t,...p))),
    lookForAt:()=>[],createConstructionSite(x,y,type){log.push(['create',type,x,y]);return room.error||0;},
    find(k){return ({103:this.hostiles,105:[{pos:index?pos(11,29):pos(12,30)}],107:this.structures,108:this.structures.filter(o=>o.my),
      111:this.sites,112:this.structures.filter(o=>o.structureType==='spawn'),114:this.sites,116:[{pos:index?pos(7,2):pos(36,27)}]})[k]||[];}});
  const count=t=>room.structures.filter(o=>o.structureType===t).length;
  function update(){
    room.storage=room.structures.find(o=>o.structureType==='storage');
    room.terminal=room.structures.find(o=>o.structureType==='terminal');
    room.energyAvailable=room.energyCapacityAvailable=count('spawn')*300+count('extension')*(room.controller.level===7?100:200);
  }
  update();
  Game.getObjectById=id=>room.structures.find(o=>o.id===id);
  for(let i=0;i<4;i++) Object.assign(Game.creeps['worker'+i],{room,
    memory:{home:room.name,colony:room.name,role:i<2?'colonyHarvester':'colonyUpgrader'}});
  const state={};
  Memory.expansion={tasks:{},stage04:{home:{},rooms:{[name]:{blueprint:state}}},telemetryCounters:{rooms:{}}};
  const tick=()=>{
    Game.time+=5;
    Memory.expansion.telemetryCounters.rooms[name]={epoch:'live',eventLogStatus:'covered',
      lastEventTick:Game.time-1,ownedHarvestAmountEvents:Game.time,energyMovementEventAmount:Game.time,
      upgradeControlPointEvents:Game.time,...room.counter};
    w.load('stage04.autonomy').run();
    assert.equal(state.lastError?.reason,room.expectedError,JSON.stringify(state.lastError));
    return state.reason;
  };
  function complete([action,t,x,y]){
    if (action==='destroy') {
      assert(retire[t].some(p=>p[0]===x&&p[1]===y));
      room.structures=room.structures.filter(o=>!(o.pos.x===x&&o.pos.y===y&&o.structureType===t));
    } else {
      assert(target[t].some(p=>p[0]===x&&p[1]===y));
      assert(count(t)<caps[t][room.controller.level-7]);
      room.structures.push(asset(t,x,y));
    }
    update();
  }
  return {w,room,tick,log,complete,state,count,asset,update};
};
module.exports.caps=caps;
