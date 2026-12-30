// Only used by the shard3 E22S38 blueprint. All positions are from the export
// or the surveyed retirement list. No live objects are cached across ticks.
const {target,retire} = require('e38.blueprint');
const control = require('expansion.control');
const key = ([x,y]) => y*50+x;
const tile = o => o.pos.y*50+o.pos.x;
const includes = (points,p) => points.some(q=>key(q)===key(p));
const allowed = Object.fromEntries(Object.entries(target).map(([t,ps])=>[t,new Set(ps.map(key))]));
const legacy = new Set(Object.values(retire).flat().map(key));
const stage7 = {
  spawn:target.spawn.slice(0,1), extension:target.extension.slice(0,10), tower:target.tower.slice(0,1),
  terminal:target.terminal, link:target.link,
  // A legacy road under an old Extension may decay before RCL8.
  road:target.road.filter(p=>!legacy.has(key(p))),
  rampart:target.rampart.filter(p=>[[32,35],[32,32],[16,37],[36,2],[37,2],[16,47],[17,47]]
    .some(q=>key(q)===key(p)))
};
exports.index = data => {
  data.tiles = new Map();
  data.counts = {};
  for (const o of data.structures) {
    const k=tile(o);
    data.counts[o.structureType]=(data.counts[o.structureType]||0)+1;
    if (!data.tiles.has(k)) data.tiles.set(k,[]);
    data.tiles.get(k).push(o);
  }
  if (data.room.controller.level===7) data.stage7=stage7;
};
exports.vacant = (data,t,p,old) => {
  if (!allowed[t]?.has(key(p))) return false;
  if (t==='extractor') {
    if (!data.room.find(FIND_MINERALS).some(o=>tile(o)===key(p))) return false;
  } else if (data.terrain.get(...p)&TERRAIN_MASK_WALL || data.natural.some(o=>tile(o)===key(p))) return false;
  return !data.tiles.get(key(p))?.some(o=>o!==old &&
    !(o.structureType==='rampart' && o.my && t!=='constructedWall' && t!=='rampart') &&
    !(t==='rampart' && o.my && o.structureType!=='rampart' && allowed[o.structureType]?.has(key(p))));
};

exports.additions = (data,free,roomFor) => {
  const types=data.stage7 ? ['link','rampart'] : ['link','lab','factory','extractor','powerSpawn','nuker','rampart'];
  for (const type of types) {
    if (type==='rampart' && !control.flag('autoFortify')) continue;
    const to=roomFor(type) && free(type);
    if (to) return {type,to};
  }
};

exports.finish = (data,free,roomFor,old) => {
  const build=exports.additions(data,free,roomFor);
  if (build) return build;
  const at=(t,p)=>data.built[t]?.has(key(p));
  const covered=p=>data.tiles.get(key(p))?.some(o=>o.my && o.structureType==='rampart' && o.hits>=10000);
  if (!control.flag('autoFortify')) return {wait:'FORTIFY_PAUSED'};
  // Outer gates must already be operational before opening the inner wall.
  for (const [from,shield] of [
    [[5,35],[4,35]],[[5,36],[4,36]],[[29,47],[29,46]],[[30,47],[30,46]],[[16,41],[16,46]]
  ]) {
    if (!at('constructedWall',from)) continue;
    if (!covered(shield) || from[1]===41 && !covered([16,47])) return {wait:'GATE_RESERVE',from};
    return includes(target.rampart,from) ? {remove:'constructedWall',from,type:'rampart',to:from} :
      {remove:'constructedWall',from};
  }
  const wall=free('constructedWall');
  if (wall) return {type:'constructedWall',to:wall};
  // Only close an old gate after the new gates and the outer layer exist.
  for (const from of retire.rampart) {
    if (!at('rampart',from) || at('storage',from)) continue;
    if (!includes(target.constructedWall,from)) return {remove:'rampart',from};
    const [x,y]=from;
    const backup=x===5 ? [4,y] : [x,46];
    if (!at('constructedWall',backup) || !target.rampart.every(covered)) return {wait:'GATE_RESERVE',from};
    return {remove:'rampart',from,type:'constructedWall',to:from};
  }
  if (!target.constructedWall.every(p=>at('constructedWall',p))) return {wait:'PERIMETER_CONFLICT'};
  for (const remove of ['constructedWall','road','storage']) {
    const from=old(remove);
    if (from) return remove==='storage' ? {remove,from,type:'storage',to:target.storage[0]} : {remove,from};
  }
};

// One flood from a retained Spawn. Require ALL 49 surveyed exit tiles,
// both mining stations and access to every serviced asset, even after reset.
// Sentinel border permits diagonal traversal without per-tile allocations.
const stride=52, cell=(x,y)=>stride*(y+1)+x+1;
const offsets=[-53,-52,-51,-1,1,51,52,53];
const queue=new Uint16Array(2500), grid=new Uint8Array(stride*stride);
function accessible(x,y,r=1) {
  const center=cell(x,y);
  for (let j=-r;j<=r;j++) for (let i=-r;i<=r;i++)
    if (grid[center+j*stride+i]===2) return true;
  return false;
}
exports.safe = (data,type,to,old) => {
  const budget=data.budget;
  if (!budget()) return;
  const raw=data.terrain.getRawBuffer?.();
  grid.fill(0);
  for (let y=0;y<50;y++) {
    if (!(y%10) && !budget()) return;
    for (let x=0;x<50;x++) {
      if (!((raw ? raw[y*50+x] : data.terrain.get(x,y))&TERRAIN_MASK_WALL)) grid[cell(x,y)]=1;
    }
  }
  for (const o of data.natural) grid[cell(o.pos.x,o.pos.y)]=0;
  let spawn;
  for (const o of data.structures) {
    if (o===old) continue;
    const t=o.structureType;
    if (!spawn && t==='spawn' && o.my && (!o.isActive || o.isActive())) spawn=o;
    if (t!=='road' && t!=='container' && !(t==='rampart' && (o.my || o.isPublic))) grid[cell(o.pos.x,o.pos.y)]=0;
  }
  if (!spawn) return false;
  if (type && type!=='road' && type!=='rampart') grid[cell(...to)]=0;
  const center=cell(spawn.pos.x,spawn.pos.y);
  let end=0;
  for (const d of offsets) if (grid[center+d]) {
    grid[center+d]=2; queue[end++]=center+d; break;
  }
  let exits=0;
  for (let i=0;i<end;i++) {
    if (!(i%256) && !budget()) return;
    const k=queue[i];
    if (k<104 || k>=2600 || k%52===1 || k%52===50) exits++;
    for (let j=0;j<8;j++) {
      const q=k+offsets[j];
      if (grid[q]===1) { grid[q]=2; queue[end++]=q; }
    }
  }
  if (exits!==49 || grid[cell(11,30)]!==2 || grid[cell(12,30)]!==2 || !accessible(25,18,3)) return false;
  if (type && !accessible(...to,['road','constructedWall','rampart'].includes(type)?3:1)) return false;
  return data.structures.every(o=>o===old || !o.my || ['controller','rampart','road'].includes(o.structureType) ||
    accessible(o.pos.x,o.pos.y));
};
