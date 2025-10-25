
import './style.css'
import './ui.js'
import { Grid } from './grid.js'
import { Agents } from './agents.js'
import { Tasks } from './tasks.js'

/* ========= Core setup ========= */
const W=60,H=40,TILE=15;
const T={
  plain:'plain', road:'road', river:'river', canal:'canal', bridge:'bridge',
  field:'field', granary:'granary', mill:'mill', market:'market', wall:'wall',
  gate:'gate', wharf:'wharf',
  reedbed:'reedbed', woodlot:'woodlot', claypit:'claypit', bitumen_pit:'bitumen_pit',
  brickyard:'brickyard', kiln:'kiln',
  site_granary:'site_granary', site_mill:'site_mill'
};
const COLORS={
  [T.plain]:'#222', [T.road]:'#7d5a3b', [T.river]:'#3ba7f5', [T.canal]:'#4ec3ff',
  [T.bridge]:'#b3b3b3', [T.field]:'#84b74d', [T.granary]:'#c9a33c',
  [T.mill]:'#8f8fea', [T.market]:'#c07070', [T.wall]:'#555', [T.gate]:'#999',
  [T.wharf]:'#2fa08a', [T.reedbed]:'#268a4a', [T.woodlot]:'#4b7a3d',
  [T.claypit]:'#6b523a', [T.bitumen_pit]:'#5b4c3b', [T.brickyard]:'#a0663a', [T.kiln]:'#7a2f2f',
  [T.site_granary]:'#8e7f45', [T.site_mill]:'#7b7bb1'
};
const ROLE_COLORS={
  CanalBuilder:'#00ffff', Farmer:'#ffff00', Porter:'#ff8800', Miller:'#bb88ff',
  ClayDigger:'#b0b0b0', WaterCarrier:'#86c8ff', StrawCutter:'#ffe28a',
  Brickmaker:'#ffbe9f', KilnOperator:'#ff9a9a', Builder:'#b7ff7f',
  BitumenCollector:'#c2b3ff', FuelGatherer:'#ffd7a6'
};
/* Day & job unit config */
const DAY_TICKS=120;
const CANAL_DAYS_PER_TILE=10, CANAL_MAX_WORKERS=6;
const MAINT_DAYS_PER_10COND=1, CANAL_BASE_DEGRADE=0.6, CANAL_FIELD_ADJ_FACTOR=0.25, CANAL_RIVER_ADJ_FACTOR=0.35;
const CANAL_IRR_OK_THRESHOLD=55, CANAL_BLOCK_THRESHOLD=25;
const HARVEST_CHUNK_PER_UNIT=20, TRANSPORT_CHUNK_SILA=120;

/* Brick & resource config */
const BRICK_BATCH_SIZE=20;             // wet batch → dries to 20 mud bricks
const DRY_UNITS_PER_BATCH=3;
const FIRE_INPUT=20, FIRE_OUTPUT=18;   // kiln: 20 mud → 18 baked per unit
const FUEL_PER_FIRE=10;                // fuel units consumed per firing unit
const BUILD_CONSUME_PER_UNIT=20;       // bricks per BuildStructure day-unit
const BITUMEN_PER_BUILD_UNIT=4;        // bitumen mortar per BuildStructure day-unit (baked path)
const REQ_GRANARY = { mud:200, baked:160, bitumen:40, units:8 }; // baked path needs bitumen
const REQ_MILL    = { mud:220, baked:180, bitumen:50, units:10 };

const BY_CAP = {
  clay: 400, water: 600, straw: 400,
  mud: 600, baked: 500,
  bitumen: 500, fuel: 600
};
const BRICK_RECIPE = { clay:20, water:20, straw:10, batchSize:BRICK_BATCH_SIZE };

/* Roles accepted per job */
const ROLE_SUBS={
  Plant:['Farmer'], Tend:['Farmer'], Harvest:['Farmer'],
  DigCanal:['CanalBuilder'], MaintainCanal:['CanalBuilder'],
  GatherClay:['ClayDigger'], FetchWater:['WaterCarrier'], CutStraw:['StrawCutter'],
  MakeBricks:['Brickmaker'], DryBricks:['Brickmaker'],
  FireBricks:['KilnOperator'],
  CollectBitumen:['BitumenCollector'],
  GatherFuel:['FuelGatherer'],
  Transport:['Porter','Farmer','Brickmaker'],  // flexible
  BuildStructure:['Builder']
};

const PASSABLE=new Set(Object.values(T)); // everything except walls/river blocks
const WALK_BLOCK=new Set([T.river,T.wall]);
const DIG_BLOCK=new Set([T.plain,T.field]);

/* ========= State ========= */
const grid=new Grid(W,H,TILE,T.plain);

const buildings=[]; // {type,pos:{x,y},data:{}}
const agents= new Agents()    // {id,role,x,y,job:null,path:[],carrying:{type:null,qty:0},history:[]}
const jobs=[];      // day-unit jobs
let simTick=0, jobSeq=1, day=0, season='Autumn';

/* ========= Utils & A* ========= */

const pass=(x,y)=>!WALK_BLOCK.has(grid.getCell(x,y).t);
const costFn=(x,y)=>grid.getCell(x,y).t===T.road?0.7:grid.getCell(x,y).t===T.canal?1.2:grid.getCell(x,y).t===T.bridge?1.0:1.0;

const canDig = (x,y)=> DIG_BLOCK.has(grid.getCell(x,y).t);
const digCostFn=(x,y) => 0.5;

function findPath(sx,sy,tx,ty,typeAcceptable = canDig, cost = digCostFn){
  if(sx===tx&&sy===ty) return [];
  const K = (x,y) => `${x}|${y}`
  const fromK = K(sx,sy)
  const toK = K(tx,ty);
  const open = new Map();
  open.set(fromK,{x:sx,y:sy}); 
  const g = new Map([[fromK,0]]);
  const f = new Map([[fromK,grid.distance(sx,sy,tx,ty)]]);
  const parent = new Map();

  while (open.size) {
    let curK = null
    let cur = null
    let curF = Infinity;
    for (const [k,v] of open) {
      const fv = f.get(k) ?? Infinity;
      if (fv < curF) {
        curF = fv;
        cur = v;
        curK = k;
      }
    }

    if(curK === toK){
      const path = []; 
      let k = curK
      let guard = 0;
      while (k !== fromK && parent.has(k) && guard++ < W * H + 5) {
        const [cx, cy] = k.split('|').map(Number);
        path.push({ x: cx, y: cy });
        k = parent.get(k);
      }
      if (guard >= W * H + 5) return null;
      path.reverse();
      return path;
    }
    open.delete(curK);
    for (const n of grid.neighbors(cur.x, cur.y)) {
      if (!typeAcceptable(n.x, n.y)) continue;
      const nk = K(n.x, n.y);
      const tg = (g.get(curK) ?? Infinity) + cost(n.x, n.y);

      // console.log(`  considering neighbor @(${n.x},${n.y}) cost=${cost(n.x, n.y)} tg=${tg}`);

      if (tg < (g.get(nk) ?? Infinity)) {
        parent.set(nk, curK);
        g.set(nk, tg);
        f.set(nk, tg + grid.distance(n.x, n.y, tx, ty));
        if (!open.has(nk)) open.set(nk, { x: n.x, y: n.y });
      }
    }
  }
  return null;
}

/* ========= Map seeds ========= */
(function seed(){
  const mid=Math.floor(W/2);
  for(let y=0;y<H;y++){ grid.getCell(mid,y).t=T.river; if(y%6===0&&grid.inBounds(mid-1,y)) grid.getCell(mid-1,y).t=T.river; }
  const gx=Math.floor(W/2)-1; grid.getCell(gx,0).t=T.gate; grid.getCell(gx+1,0).t=T.gate;
  for(let y=1;y<Math.floor(H*0.6);y++){ grid.getCell(gx,y).t=T.road; grid.getCell(gx+1,y).t=T.road; }
})();

/* ========= Buildings & irrigation ========= */
function addBuilding(type,x,y){
  const b={type, pos:{x,y}, data:{}};
  buildings.push(b); grid.getCell(x,y).t=type;
  if(type===T.granary){ b.data.capacityGur=20; b.data.sila=0; }
  if(type===T.mill){ b.data.queue=[]; b.data.flour=0; }
  if(type===T.brickyard){
    b.data.clay=0; b.data.water=0; b.data.straw=0; b.data.wetBatches=[];
    b.data.mud=0; b.data.baked=0;
    b.data.bitumen=0; b.data.fuel=0;
    b.data.stats = { mudMade: 0, bakedFired: 0 };
  }
  if(type===T.kiln){ b.data.queue=[]; }
}
function irrigatesField(x,y){
  // console.log(`Checking irrigation for field at ${x},${y}`);
  return grid.neighbors(x,y).some(n=>{
    const t=grid.getCell(n.x,n.y).t;
    if(t===T.river) return true;
    if (t === T.canal) {
      const c = grid.getCell(n.x,n.y).data.condition || 0;
      return c >= CANAL_IRR_OK_THRESHOLD;
    }
    return false;
  });
}

/* ========= Job factory ========= */
function createJob(type,pos,requiredRole,inputs={},outputs={},units=1,maxWorkers=1,priority=5){
  const j={ id:jobSeq++, type, pos, requiredRole, inputs, outputs,
    unitsRemaining:units, unitsWorkedToday:0, workedByToday:new Set(),
    maxWorkers, assignees:new Set(), priority, createdAt:simTick, cooldownUntil:0 };
  jobs.push(j); dispatchJobs(2); return j;
}

/* ========= Agents ========= */


/* ========= Dispatcher ========= */
function dispatchJobs(maxAssign=16, maxCheck=8){
  const now=simTick;
  const idleBy=new Map();
  agents.each((a) => {
    const idle=!a.job && (!a.path||a.path.length===0);
    if(!idle) return;
    (idleBy.get(a.role)||idleBy.set(a.role,[]).get(a.role)).push(a);
  });
  const queue=jobs.filter(j=>j.unitsRemaining>0 && j.cooldownUntil<=now && j.assignees.size<j.maxWorkers)
                  .sort((a,b)=>(b.priority-a.priority)||(a.createdAt-b.createdAt));
  let assigned=0;
  for(const j of queue){
    const roles=ROLE_SUBS[j.type]||[j.requiredRole];
    let pool=[]; for(const r of roles){ const li=idleBy.get(r)||[]; pool=pool.concat(li); }
    if(!pool.length) continue;
    const cands=pool.map(a=>({a,d:grid.distance(a.x,a.y,j.pos.x,j.pos.y)})).sort((p,q)=>p.d-q.d).slice(0,maxCheck).map(p=>p.a);
    for(const a of cands){
      if(j.assignees.size>=j.maxWorkers) break;
      const path=findPath(a.x,a.y,j.pos.x,j.pos.y,pass,costFn);
      if(!path||path.length===0) continue;
      j.assignees.add(a.id); 
      a.job=j; 
      a.path=path;
      for(const r of roles){ const arr=idleBy.get(r); if(!arr) continue; const k=arr.indexOf(a); if(k>=0) arr.splice(k,1); }
      if(++assigned>=maxAssign) break;
    }
  }
}

/* ========= Farming loop ========= */
function planCanalToField(x,y){
  console.log(`Planning canal to field at ${x},${y}`);
  let best = null
  let bestD = Infinity;
  for (let yy = 0; yy < H; yy++) {
    for (let xx = 0; xx < W; xx++) {
      if (grid.getCell(xx, yy).t === T.river) {
        // console.log(`  considering river at ${xx},${yy}`);
        const d = grid.distance(xx, yy, x, y);
        if (d < bestD) {
          bestD = d;
          best = { x: xx, y: yy };
          // console.log(`  found better river at ${xx},${yy} with distance ${d}`);
        }
      }
    }
  }
  if (!best) return;
  // console.log(`  best river point at @(${best.x},${best.y}) -> @(${x},${y})`);
  const path = findPath(best.x, best.y, x, y, canDig, digCostFn);
  console.log(`  canal path:`, path);
  if (!path || path.length === 0) return;

  for (const p of path) {
    if (grid.getCell(p.x,p.y).t === T.plain) createJob('DigCanal',{x:p.x,y:p.y},'CanalBuilder',{}, {}, CANAL_DAYS_PER_TILE, CANAL_MAX_WORKERS, 8); 
  }
}
function createFieldPipeline(x, y) {
  // console.log(`Creating field pipeline at ${x},${y}`);
  const c = grid.getCell(x, y);
  c.data = c.data || {}; 
  c.data.storeSila = c.data.storeSila || 0;
  c.data.transportPending = false; 
  c.data.nextTendTick = simTick + 60;
  if (!irrigatesField(x, y)) {
    planCanalToField(x, y);
  }
  if (season === 'Autumn') createJob('Plant', { x, y }, 'Farmer', {}, {}, 1, 1, 6);
}
// function sowAllFieldsNow(){
//   for(let y=0;y<H;y++)for(let x=0;x<W;x++){ const c=grid.getCell(x,y);
//     if(c.t===T.field && (!c.data.stage||c.data.stage==='fallow')) createJob('Plant',{x,y},'Farmer',{}, {},1,1,7);
//   }
// }
function scheduleTending(){
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){ const c=grid.getCell(x,y);
    if(c.t===T.field && c.data.stage==='planted' && simTick>=(c.data.nextTendTick||0)){
      createJob('Tend',{x,y},'Farmer',{}, {},1,1,5); c.data.nextTendTick=simTick+90;
    }
  }
}
function watchFarmStorageTransport(){
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){ const c=grid.getCell(x,y);
    if(c.t!==T.field) continue; const store=c.data.storeSila||0; if(store>=TRANSPORT_CHUNK_SILA && !c.data.transportPending){
      let dest=null,best=Infinity; for(const b of buildings) if(b.type===T.granary||b.type===T.mill){ const d=grid.distance(x,y,b.pos.x,b.pos.y); if(d<best){best=d; dest=b;}}
      if(dest){ createJob('Transport',{x,y},'Porter',{source:'farm',srcX:x,srcY:y,amount:TRANSPORT_CHUNK_SILA,dest}, {},1,1,8); c.data.transportPending=true; }
    }
  }
}
function clearFarmPending(x,y){ const c=grid.getCell(x,y); if(c&&c.t===T.field) c.data.transportPending=false; }

/* ========= Bricks & resources scheduling ========= */
function nearestBuildingOf(type,x,y){
  let best=null,bestD=Infinity; for(const b of buildings) if(b.type===type){ const d=grid.distance(x,y,b.pos.x,b.pos.y); if(d<bestD){bestD=d; best=b;}} return best;
}
function scheduleBrickmaking(){
  for(const yard of buildings.filter(b=>b.type===T.brickyard)){
    const d=yard.data;

    // Inputs under caps
    if(d.clay < BY_CAP.clay - BRICK_RECIPE.clay){
      const pit=nearestBuildingOf(T.claypit,yard.pos.x,yard.pos.y);
      if(pit) createJob('GatherClay', pit.pos, 'ClayDigger', {yardId:yard.pos.x+'|'+yard.pos.y}, {},1,1,6);
    }
    if(d.water < BY_CAP.water - BRICK_RECIPE.water){
      createJob('FetchWater', yard.pos, 'WaterCarrier', {yardId:yard.pos.x+'|'+yard.pos.y}, {},1,1,6);
    }
    if(d.straw < BY_CAP.straw - BRICK_RECIPE.straw){
      const reed=nearestBuildingOf(T.reedbed,yard.pos.x,yard.pos.y);
      if(reed) createJob('CutStraw', reed.pos, 'StrawCutter', {yardId:yard.pos.x+'|'+yard.pos.y}, {},1,1,6);
    }

    // NEW: Bitumen collection (under cap)
    if(d.bitumen < BY_CAP.bitumen - 30){
      const bit=nearestBuildingOf(T.bitumen_pit,yard.pos.x,yard.pos.y);
      if(bit) createJob('CollectBitumen', bit.pos, 'BitumenCollector', {yardId:yard.pos.x+'|'+yard.pos.y}, {},1,1,6);
    }

    // NEW: Fuel collection (from reedbed or woodlot)
    if(d.fuel < BY_CAP.fuel - 40){
      const srcFuel = nearestBuildingOf(T.woodlot,yard.pos.x,yard.pos.y) || nearestBuildingOf(T.reedbed,yard.pos.x,yard.pos.y);
      if(srcFuel) createJob('GatherFuel', srcFuel.pos, 'FuelGatherer', {yardId:yard.pos.x+'|'+yard.pos.y}, {},1,1,6);
    }

    // Wet batch only if mud storage allows
    const willProduceMud = BRICK_RECIPE.batchSize;
    if (d.clay>=BRICK_RECIPE.clay && d.water>=BRICK_RECIPE.water && d.straw>=BRICK_RECIPE.straw
        && d.wetBatches.length<5 && (d.mud + willProduceMud) <= BY_CAP.mud) {
      createJob('MakeBricks', yard.pos, 'Brickmaker', {yardId:yard.pos.x+'|'+yard.pos.y}, {},1,1,7);
    }

    // Dry batches only if mud cap ok
    for(let i=0;i<d.wetBatches.length;i++){
      const batch=d.wetBatches[i];
      if(batch.units>0 && (d.mud + batch.size) <= BY_CAP.mud){
        createJob('DryBricks', yard.pos, 'Brickmaker', {yardId:yard.pos.x+'|'+yard.pos.y, batchIndex:i}, {},1,1,6);
      }
    }

    // Fire only if baked cap ok AND fuel available
    if(d.mud>=FIRE_INPUT && (d.baked + FIRE_OUTPUT) <= BY_CAP.baked && d.fuel >= FUEL_PER_FIRE){
      const kiln=nearestBuildingOf(T.kiln,yard.pos.x,yard.pos.y);
      if(kiln) createJob('FireBricks', kiln.pos, 'KilnOperator', {yardId:yard.pos.x+'|'+yard.pos.y,kiln:true}, {},1,1,5);
    }
  }
}

/* ========= Construction sites ========= */
function placeConstruction(type,x,y){
  const req = (type===T.site_granary)? {...REQ_GRANARY} : {...REQ_MILL};
  addBuilding(type,x,y);
  const site=buildings.find(b=>b.pos.x===x&&b.pos.y===y);
  site.data.require = { mud:req.mud, baked:req.baked, bitumen:req.bitumen, units:req.units };
  site.data.delivered = { mud:0, baked:0, bitumen:0 };
  site.data.pendingTransport=false;
}
function watcherConstruction(){
  for(const site of buildings.filter(b=>b.type===T.site_granary || b.type===T.site_mill)){
    const needMud = Math.max(0, site.data.require.mud - site.data.delivered.mud);
    const needBaked = Math.max(0, site.data.require.baked - site.data.delivered.baked);
    const needBitumen = Math.max(0, site.data.require.bitumen - site.data.delivered.bitumen);

    const yards = buildings.filter(b=>b.type===T.brickyard);
    if(!yards.length) continue;
    const nearestYard = yards.sort((a,b)=>grid.distance(site.pos.x,site.pos.y,a.pos.x,a.pos.y)-grid.distance(site.pos.x,site.pos.y,b.pos.x,b.pos.y))[0];
    const yd = nearestYard.data;

    // Transport bricks/bitumen in chunks; one pending flag prevents spam
    if(!site.data.pendingTransport){
      if(needBaked>0 && yd.baked>=120){
        createJob('Transport', nearestYard.pos, 'Porter',
          {source:'yard', yardX:nearestYard.pos.x, yardY:nearestYard.pos.y, mat:'baked', amount:120, destSite:{x:site.pos.x,y:site.pos.y}}, {},1,1,8);
        site.data.pendingTransport=true;
      } else if(needMud>0 && yd.mud>=120){
        createJob('Transport', nearestYard.pos, 'Porter',
          {source:'yard', yardX:nearestYard.pos.x, yardY:nearestYard.pos.y, mat:'mud', amount:120, destSite:{x:site.pos.x,y:site.pos.y}}, {},1,1,8);
        site.data.pendingTransport=true;
      } else if(needBitumen>0 && yd.bitumen>=120){
        createJob('Transport', nearestYard.pos, 'Porter',
          {source:'yard', yardX:nearestYard.pos.x, yardY:nearestYard.pos.y, mat:'bitumen', amount:120, destSite:{x:site.pos.x,y:site.pos.y}}, {},1,1,8);
        site.data.pendingTransport=true;
      }
    }

    // Build unit creation if any material present and units remaining
    if((site.data.delivered.mud + site.data.delivered.baked)>0 && site.data.require.units>0){
      const exists = jobs.some(j=>j.type==='BuildStructure' && j.pos.x===site.pos.x && j.pos.y===site.pos.y && j.unitsRemaining>0);
      if(!exists){ createJob('BuildStructure', site.pos, 'Builder', {site:true}, {}, 1, 3, 7); }
    }

    const mudOK  = site.data.require.mud>0 && site.data.delivered.mud  >= site.data.require.mud;
    const bakedOK= site.data.require.baked>0 && site.data.delivered.baked>= site.data.require.baked
                   && site.data.delivered.bitumen >= site.data.require.bitumen; // baked path needs bitumen
    if(site.data.require.units<=0 && (mudOK || bakedOK)){
      const finalType = (site.type===T.site_granary)? T.granary : T.mill;
      grid.getCell(site.pos.x,site.pos.y).t = finalType;
      site.type = finalType;
      if(finalType===T.granary){ site.data={capacityGur:20,sila:0}; }
      if(finalType===T.mill){ site.data={queue:[],flour:0}; }
    }
  }
}

/* ========= Movement & day work ========= */
function stepAgents(){
  agents.each((a) => {
    if(a.path && a.path.length){
      const next=a.path[0];
      if(a.x!==next.x||a.y!==next.y){ a.history.push({x:a.x,y:a.y}); if(a.history.length>16) a.history.shift(); }
      a.x=next.x; a.y=next.y; a.path.shift(); return;
    }
    if(a.job){
      const j=a.job, onTile=(a.x===j.pos.x&&a.y===j.pos.y);
      if(!onTile){
        const p=findPath(a.x,a.y,j.pos.x,j.pos.y,pass,costFn);
        if(p&&p.length){ a.path=p; return; }
        const adj=grid.neighbors(a.x,a.y).some(p=>p.x===j.pos.x&&p.y===j.pos.y&&pass(j.pos.x,j.pos.y));
        if(adj){ a.x=j.pos.x; a.y=j.pos.y; } else { j.assignees.delete(a.id); j.cooldownUntil=simTick+60; a.job=null; return; }
      }
      if(!j.workedByToday.has(a.id) && j.unitsRemaining>0){
        j.workedByToday.add(a.id); j.unitsWorkedToday++;
      }
      return;
    }
    const dirs=grid.neighbors(a.x,a.y).filter(p=>pass(p.x,p.y));
    if(dirs.length && Math.random()<0.1){ const pick=dirs[Math.floor(Math.random()*dirs.length)]; a.path=[pick]; }
  });
}

/* ========= End-of-day: apply units & job effects ========= */
function processDayUnits(){
  for(const j of jobs){
    if(j.unitsRemaining<=0){ j.assignees.clear(); j.workedByToday.clear(); continue; }
    if(j.unitsWorkedToday<=0){ j.workedByToday.clear(); continue; }
    const use=Math.min(j.unitsWorkedToday,j.unitsRemaining);
    j.unitsRemaining-=use;

    const x=j.pos.x,y=j.pos.y;
    if(j.unitsRemaining<=0){
      switch(j.type){
        case 'DigCanal': grid.getCell(x,y).t=T.canal; grid.getCell(x,y).data.condition=100; break;
        case 'MaintainCanal': grid.getCell(x,y).data.condition=100; break;

        case 'Plant': { const c=grid.getCell(x,y); c.data.stage='planted'; c.data.grow=0; c.data.nextTendTick=simTick+60; } break;
        case 'Tend': { const c=grid.getCell(x,y); const irrigAdj=grid.neighbors(x,y).filter(n=>[T.canal,T.river].includes(grid.getCell(n.x,n.y).t)).length; c.data.grow=(c.data.grow||0)+use*(2+irrigAdj); } break;
        case 'Harvest': {
          const c=grid.getCell(x,y);
          if(!j.outputs || j.outputs.totalYield==null){
            const irrigAdj=grid.neighbors(x,y).filter(n=>[T.canal,T.river].includes(grid.getCell(n.x,n.y).t)).length;
            const base=80, irrig=irrigAdj*40, grow=Math.floor((c.data.grow||0)*2);
            j.outputs={ totalYield: base+irrig+grow, remaining: base+irrig+grow };
            c.data.stage='fallow';
          }
          const added=Math.min(HARVEST_CHUNK_PER_UNIT*use, j.outputs.remaining);
          c.data.storeSila=(c.data.storeSila||0)+added; j.outputs.remaining-=added;
        } break;

        /* ---- Brick chain effects ---- */
        case 'GatherClay': {
          const [yx,yy]=j.inputs.yardId.split('|').map(Number);
          const yard=buildings.find(b=>b.type===T.brickyard&&b.pos.x===yx&&b.pos.y===yy);
          if(yard && (yard.data.clay + 20*use) <= BY_CAP.clay) yard.data.clay+=20*use;
        } break;
        case 'FetchWater': {
          const [yx,yy]=j.inputs.yardId.split('|').map(Number);
          const yard=buildings.find(b=>b.type===T.brickyard&&b.pos.x===yx&&b.pos.y===yy);
          if(yard && (yard.data.water + 40*use) <= BY_CAP.water) yard.data.water+=40*use;
        } break;
        case 'CutStraw': {
          const [yx,yy]=j.inputs.yardId.split('|').map(Number);
          const yard=buildings.find(b=>b.type===T.brickyard&&b.pos.x===yx&&b.pos.y===yy);
          if(yard && (yard.data.straw + 40*use) <= BY_CAP.straw) yard.data.straw+=40*use;
        } break;
        case 'CollectBitumen': {
          const [yx,yy]=j.inputs.yardId.split('|').map(Number);
          const yard=buildings.find(b=>b.type===T.brickyard&&b.pos.x===yx&&b.pos.y===yy);
          if(yard && (yard.data.bitumen + 30*use) <= BY_CAP.bitumen) yard.data.bitumen+=30*use;
        } break;
        case 'GatherFuel': {
          const [yx,yy]=j.inputs.yardId.split('|').map(Number);
          const yard=buildings.find(b=>b.type===T.brickyard&&b.pos.x===yx&&b.pos.y===yy);
          if(yard && (yard.data.fuel + 40*use) <= BY_CAP.fuel) yard.data.fuel+=40*use;
        } break;

        case 'MakeBricks': {
          const [yx,yy]=j.inputs.yardId.split('|').map(Number);
          const yard=buildings.find(b=>b.type===T.brickyard&&b.pos.x===yx&&b.pos.y===yy);
          if(yard && yard.data.clay>=BRICK_RECIPE.clay && yard.data.water>=BRICK_RECIPE.water && yard.data.straw>=BRICK_RECIPE.straw){
            if ((yard.data.mud + BRICK_RECIPE.batchSize) <= BY_CAP.mud){
              yard.data.clay-=BRICK_RECIPE.clay; yard.data.water-=BRICK_RECIPE.water; yard.data.straw-=BRICK_RECIPE.straw;
              yard.data.wetBatches.push({units:DRY_UNITS_PER_BATCH, size:BRICK_BATCH_SIZE});
            }
          }
        } break;
        case 'DryBricks': {
          const [yx,yy]=j.inputs.yardId.split('|').map(Number);
          const idxBatch=j.inputs.batchIndex;
          const yard=buildings.find(b=>b.type===T.brickyard&&b.pos.x===yx&&b.pos.y===yy);
          if(yard && yard.data.wetBatches[idxBatch]){
            const canAdd = (yard.data.mud + yard.data.wetBatches[idxBatch].size) <= BY_CAP.mud;
            if (canAdd) {
              yard.data.wetBatches[idxBatch].units-=use;
              if(yard.data.wetBatches[idxBatch].units<=0){
                const size=yard.data.wetBatches[idxBatch].size; yard.data.wetBatches.splice(idxBatch,1);
                yard.data.mud += size; yard.data.stats.mudMade += size;
              }
            }
          }
        } break;
        case 'FireBricks': {
          const [yx,yy]=j.inputs.yardId.split('|').map(Number);
          const yard=buildings.find(b=>b.type===T.brickyard&&b.pos.x===yx&&b.pos.y===yy);
          if(yard && yard.data.mud>=FIRE_INPUT && yard.data.fuel>=FUEL_PER_FIRE && (yard.data.baked + FIRE_OUTPUT) <= BY_CAP.baked){
            yard.data.mud-=FIRE_INPUT; yard.data.baked+=FIRE_OUTPUT; yard.data.fuel-=FUEL_PER_FIRE;
            yard.data.stats.bakedFired += FIRE_OUTPUT;
          }
        } break;

        case 'Transport': {
          const src=j.inputs;
          if(src.source==='farm'){ const c=grid.getCell(src.srcX,src.srcY); const take=Math.min(src.amount,c.data.storeSila||0);
            if(take>0){ c.data.storeSila-=take; const dest=src.dest; if(dest.type===T.granary) dest.data.sila=(dest.data.sila||0)+take; else if(dest.type===T.mill) dest.data.queue.push({sila:take}); }
            clearFarmPending(src.srcX,src.srcY);
          } else if(src.source==='yard'){
            const yard=buildings.find(b=>b.type===T.brickyard && b.pos.x===src.yardX && b.pos.y===src.yardY);
            const site=buildings.find(b=> (b.type===T.site_granary||b.type===T.site_mill) && b.pos.x===src.destSite.x && b.pos.y===src.destSite.y);
            if(yard && site){
              const mat=src.mat, take=Math.min(src.amount, yard.data[mat]||0);
              if(take>0){ yard.data[mat]-=take; site.data.delivered[mat]+=take; }
              site.data.pendingTransport=false;
            }
          }
        } break;

        case 'Grind': {
          const mill=buildings.find(b=>b.pos.x===x&&b.pos.y===y);
          if(mill && mill.type===T.mill){ const batch=mill.data.queue.shift(); if(batch) mill.data.flour=(mill.data.flour||0)+Math.floor(batch.sila*0.9); }
        } break;

        case 'BuildStructure': {
          const site=buildings.find(b=> (b.type===T.site_granary||b.type===T.site_mill) && b.pos.x===x&&b.pos.y===y);
          if(site){
            // Prefer baked path if bitumen is present & baked bricks exist; else mud path
            const bakedPathReady = site.data.require.baked>0 && site.data.delivered.baked>0 && site.data.delivered.bitumen>0;
            if(bakedPathReady){
              const bricks = Math.min(BUILD_CONSUME_PER_UNIT*use, site.data.delivered.baked);
              const mortar = Math.min(BITUMEN_PER_BUILD_UNIT*use, site.data.delivered.bitumen);
              // if mortar is insufficient, cap bricks proportionally
              const maxUnitsByBitumen = Math.floor(site.data.delivered.bitumen / BITUMEN_PER_BUILD_UNIT);
              const allowedUnits = Math.min(use, maxUnitsByBitumen);
              const bricksAllowed = BUILD_CONSUME_PER_UNIT * allowedUnits;
              const mortarAllowed = BITUMEN_PER_BUILD_UNIT * allowedUnits;
              site.data.delivered.baked -= Math.min(bricks, bricksAllowed);
              site.data.delivered.bitumen -= Math.min(mortar, mortarAllowed);
              site.data.require.units -= allowedUnits;
            } else {
              const bricks = Math.min(BUILD_CONSUME_PER_UNIT*use, site.data.delivered.mud);
              const allowedUnits = Math.min(use, Math.floor(site.data.delivered.mud/BUILD_CONSUME_PER_UNIT));
              site.data.delivered.mud -= Math.min(bricks, BUILD_CONSUME_PER_UNIT*allowedUnits);
              site.data.require.units -= allowedUnits;
            }
            if(site.data.require.units<0) site.data.require.units=0;
          }
        } break;
      }
      for(const aid of j.assignees){ const a=agents.find(x=>x.id===aid); if(a && a.job && a.job.id===j.id) a.job=null; }
      j.assignees.clear(); j.cooldownUntil=simTick+30;
    }
    j.unitsWorkedToday=0; j.workedByToday.clear();
  }
  for(let i=jobs.length-1;i>=0;i--) if(jobs[i].unitsRemaining<=0) jobs.splice(i,1);
}

/* ========= Canal degradation ========= */
function degradeCanalsAndScheduleMaintenance(){
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    const c=grid.getCell(x,y); if(c.t!==T.canal) continue;
    c.data.condition=(c.data.condition==null)?100:c.data.condition;
    const fAdj=grid.neighbors(x,y).filter(n=>grid.getCell(n.x,n.y).t===T.field).length;
    const rAdj=grid.neighbors(x,y).filter(n=>grid.getCell(n.x,n.y).t===T.river).length;
    const loss=CANAL_BASE_DEGRADE+fAdj*CANAL_FIELD_ADJ_FACTOR+rAdj*CANAL_RIVER_ADJ_FACTOR;
    c.data.condition=Math.max(0,c.data.condition-loss);
    if(c.data.condition<70 && !jobs.some(j=>j.type==='MaintainCanal'&&j.pos.x===x&&j.pos.y===y&&j.unitsRemaining>0)){
      const deficit=100-c.data.condition, units=Math.max(1, Math.ceil(deficit/10)*MAINT_DAYS_PER_10COND);
      createJob('MaintainCanal',{x,y},'CanalBuilder',{}, {}, units,2,8);
    }
  }
}

/* ========= Seasons ========= */
function stepSeason(){
  day++; if(day%30===0){ season=(season==='Autumn')?'Winter':(season==='Winter')?'Spring':(season==='Spring')?'Summer':'Autumn'; }
  if(season==='Autumn'){
    for(let y=0;y<H;y++)for(let x=0;x<W;x++){ const c=grid.getCell(x,y);
      if(c.t===T.field && (!c.data.stage||c.data.stage==='fallow')){
        if(!jobs.some(j=>j.type==='Plant'&&j.pos.x===x&&j.pos.y===y&&j.unitsRemaining>0)) createJob('Plant',{x,y},'Farmer',{}, {},1,1,6);
      }
    }
  }
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){ const c=grid.getCell(x,y);
    if(c.t===T.field && c.data.stage==='planted'){ const irrigAdj=grid.neighbors(x,y).filter(n=>[T.canal,T.river].includes(grid.getCell(n.x,n.y).t)).length; c.data.grow=(c.data.grow||0)+(irrigAdj?2:1); }
  }
  if(season==='Spring'){
    for(let y=0;y<H;y++)for(let x=0;x<W;x++){ const c=grid.getCell(x,y);
      if(c.t===T.field && c.data.stage==='planted' && (c.data.grow||0)>20){
        if(!jobs.some(j=>j.type==='Harvest'&&j.pos.x===x&&j.pos.y===y&&j.unitsRemaining>0)) createJob('Harvest',{x,y},'Farmer',{}, {},5,3,9);
      }
    }
  }
  scheduleBrickmaking();
  degradeCanalsAndScheduleMaintenance();
  processDayUnits();
  watcherConstruction();
}

/* ========= UI & rendering ========= */
const canvas=document.getElementById('map'); const ctx=canvas.getContext('2d');
let mode='paint', paintTile=T.road, showIrr=false, showJobsOverlay=false, showPathsAll=true, showTrails=true, showCanalHealth=false;
let selectedJobId=null, selectedAgentId=null, selectedCell=null;

document.getElementById('tileSelect').onchange=e=>paintTile=e.target.value;
document.getElementById('paintBtn').onclick=()=>mode='paint';
//document.getElementById('eraseBtn').onclick=()=>mode='erase';
document.getElementById('inspectBtn').onclick=()=>mode='inspect';
document.querySelectorAll('.addWorker').forEach(btn=>btn.onclick=()=>agents.add(btn.dataset.role,Math.floor(W/2)-1,1));
document.getElementById('overlayIrr').onclick=()=>showIrr=!showIrr;
document.getElementById('overlayJobs').onclick=()=>showJobsOverlay=!showJobsOverlay;
document.getElementById('overlayPathsAll').onclick=()=>showPathsAll=!showPathsAll;
document.getElementById('overlayTrails').onclick=()=>showTrails=!showTrails;
document.getElementById('overlayCanalHealth').onclick=()=>showCanalHealth=!showCanalHealth;
// document.getElementById('sowNowBtn').onclick=()=>sowAllFieldsNow();

canvas.addEventListener('mousedown',e=>{
  const r=canvas.getBoundingClientRect(), mx=Math.floor((e.clientX-r.left)/TILE), my=Math.floor((e.clientY-r.top)/TILE); if(!grid.inBounds(mx,my)) return;
  const cell=grid.getCell(mx,my);
  if(mode==='paint'){
    if(paintTile===T.field) { 
      cell.t = T.field; 
      cell.data = {
        stage: 'fallow',
        grow: 0,
        storeSila: 0,
        transportPending: false
      };
      // console.log(`Created field at (${mx},${my})`);
      createFieldPipeline(mx, my);
    } else if (paintTile === T.site_granary || paintTile === T.site_mill) {
      placeConstruction(paintTile, mx, my);
    } else {
      cell.t = paintTile;
      if ([T.granary, T.mill, T.market, T.wharf, T.brickyard, T.kiln].includes(paintTile)) {
        addBuilding(paintTile, mx, my);
      }
      if (paintTile === T.canal) {
        cell.data.condition = 100;
      }
    }
  // } else if (mode === 'erase') {
  //   cell.t = T.plain;
  //   cell.data = {};
  //   const i = buildings.findIndex(b => b.pos.x === mx && b.pos.y === my);
  //   if (i >= 0) buildings.splice(i, 1);
  // } else if (mode === 'inspect') {
  //   alert(JSON.stringify({tile:cell.t,data:cell.data},null,2));
  }
  renderCellInfoAt(mx,my); // always update panel
});

let uiTick=0, lastWorkersHTML='', lastJobsHTML='';
function renderWorkersPanel(force=false){
  if(!force && (++uiTick%10)!==0) return;
  const el=document.getElementById('workersPanel'); if(!el) return;
  let html; if(!agents.count()) html='<em>No workers yet</em>'; else {
    html=agents.map(a=>`<div class="listRow ${a.id===selectedAgentId?'selectedRow':''}" data-type="worker" data-id="${a.id}">
      <span class="badge role-${a.role}">${a.role}</span>
      <strong>#${a.id}</strong><span class="small">@(${a.x},${a.y})</span><span>${a.job?('→ '+a.job.type):'idle'}</span></div>`).join('');
  }
  if(html!==lastWorkersHTML){ el.innerHTML=html; lastWorkersHTML=html; }
}
function renderJobsPanel(force=false){
  if(!force && (uiTick%10)!==0) return;
  const el=document.getElementById('jobsPanel'); if(!el) return;
  let html; if(!jobs.length) html='<em>No jobs yet</em>'; else {
    const sorted=jobs.slice().sort((a,b)=>(b.priority-a.priority)||(a.createdAt-b.createdAt));
    html=sorted.map(j=>`<div class="listRow ${j.id===selectedJobId?'selectedRow':''}" data-type="job" data-id="${j.id}">
      <span class="badge jobBadge">${j.type}</span>
      <span>${j.requiredRole}</span>
      <span class="small">@(${j.pos.x},${j.pos.y})</span>
      <span>${j.assignees.size?`workers: ${j.assignees.size}/${j.maxWorkers}`:'unassigned'}</span>
      <span class="small">units left: ${j.unitsRemaining}</span></div>`).join('');
  }
  if(html!==lastJobsHTML){ el.innerHTML=html; lastJobsHTML=html; }
}
document.getElementById('sidebar').addEventListener('click',e=>{
  const row=e.target.closest('.listRow'); if(!row) return;
  const type=row.getAttribute('data-type'), id=parseInt(row.getAttribute('data-id'),10);
  if(type==='worker') selectedAgentId=(selectedAgentId===id?null:id);
  else if(type==='job') selectedJobId=(selectedJobId===id?null:id);
  renderWorkersPanel(true); renderJobsPanel(true);
});

/* Workers-at-tile count */


/* Lore blurbs (short) */
const LORE = {
  [T.brickyard]: {
    title:'Brick Yard',
    text:`Mud‑brick (clay + water + chopped straw) was the default construction material;
fired (baked) and glazed bricks were used for prestige/durable works, often with **bitumen mortar** for waterproofing.`
  },
  [T.kiln]: { title:'Kiln', text:`Kilns fired dried bricks to increase durability; monuments like the Ishtar Gate used molded, glazed fired bricks.` },
  [T.bitumen_pit]: { title:'Bitumen Pit', text:`Natural bitumen (asphalt) was collected and used as mortar/waterproofing in major structures.` },
  [T.reedbed]: { title:'Reed Bed', text:`Reeds/straw tempered mud‑brick and served as fuel or craft material.` },
  [T.woodlot]: { title:'Woodlot', text:`Fuel (wood) for kilns & hearths—scarcer than reeds on the alluvial plain, but vital for firing.` },
  [T.field]: { title:'Farm field', text:`Irrigated fields (often barley) required canals & seasonal labor—plant, tend, harvest, store.` },
  [T.canal]: { title:'Irrigation canal', text:`Distributed water across fields & city; silt required periodic dredging and upkeep.` },
  [T.granary]: { title:'Granary', text:`Central grain storage supporting seasonal cycles and distributions.` },
  [T.mill]: { title:'Mill', text:`Processed grain into flour; location near roads & storage eased logistics.` },
  [T.claypit]: { title:'Clay Pit', text:`Clay was dug from the floodplain as the principal ingredient in brickmaking.` },
  [T.site_granary]: { title:'Construction site (Granary)', text:`Requires bricks and builders; baked‑brick path needs bitumen mortar.` },
  [T.site_mill]: { title:'Construction site (Mill)', text:`Requires bricks and builders; baked‑brick path needs bitumen mortar.` }
};

function renderCellInfoAt(x,y){
  selectedCell = {x,y};
  const el = document.getElementById('cellInfo'); if(!el) return;
  const cell = grid.getCell(x,y), t=cell.t;
  const title = (LORE[t]?.title) || 'Tile';
  const lore  = (LORE[t]?.text)  || '';

  let body='';
  if (t === T.brickyard){
    const yard = buildings.find(b=>b.type===T.brickyard && b.pos.x===x && b.pos.y===y);
    if (yard){
      const d=yard.data;
      const workersHere = agents.countWorkersAt(x,y, ['Brickmaker','WaterCarrier','ClayDigger','StrawCutter','BitumenCollector','FuelGatherer']);
      body += `
        <strong>Recipe:</strong> clay ${BRICK_RECIPE.clay}, water ${BRICK_RECIPE.water}, straw ${BRICK_RECIPE.straw}
        → wet batch → dries to ${BRICK_RECIPE.batchSize} mud.<br/>
        <strong>Capacity:</strong>
          clay ${d.clay}/${BY_CAP.clay} · water ${d.water}/${BY_CAP.water} · straw ${d.straw}/${BY_CAP.straw}<br/>
          mud ${d.mud}/${BY_CAP.mud} · baked ${d.baked}/${BY_CAP.baked}<br/>
          bitumen ${d.bitumen}/${BY_CAP.bitumen} · fuel ${d.fuel}/${BY_CAP.fuel}<br/>
        <strong>Wet batches waiting:</strong> ${d.wetBatches.length}<br/>
        <strong>Workers here:</strong> ${workersHere}<br/>
        <strong>Production totals:</strong> mud ${d.stats.mudMade} · baked ${d.stats.bakedFired}
      `;
    } else body += `<em>No yard building record at this tile.</em>`;
  } else if (t === T.kiln){
    const k = buildings.find(b=>b.type===T.kiln && b.pos.x===x && b.pos.y===y);
    if (k){
      const workersHere = agents.countWorkersAt(x,y, ['KilnOperator']);
      const nearbyYard  = nearestBuildingOf(T.brickyard,x,y);
      body += `
        <strong>Consumes (per day‑unit):</strong> ${FIRE_INPUT} mud → ${FIRE_OUTPUT} baked, fuel ${FUEL_PER_FIRE}.<br/>
        <strong>Nearby yard:</strong> ${nearbyYard ? `(${nearbyYard.pos.x},${nearbyYard.pos.y})` : 'none'}<br/>
        <strong>Kiln operators here:</strong> ${workersHere}
      `;
    }
  } else if (t === T.field){
    const store = cell.data.storeSila || 0;
    body += `<strong>Stage:</strong> ${cell.data.stage || 'fallow'} · <strong>Grow:</strong> ${Math.floor(cell.data.grow || 0)} · <strong>Irrigated:</strong> ${irrigatesField(x,y)?'yes':'no'} · <strong>Farm storage:</strong> ${store} sìla`;
  } else if (t === T.canal){
    const cond = cell.data.condition ?? 0;
    body += `<strong>Condition:</strong> ${Math.round(cond)} · ${cond<CANAL_IRR_OK_THRESHOLD? '⚠ needs upkeep' : 'OK for irrigation'}`;
  } else if (t === T.granary){
    const g = buildings.find(b=>b.type===T.granary && b.pos.x===x && b.pos.y===y);
    if (g) body += `<strong>Stored grain:</strong> ${g.data.sila || 0} sìla · <strong>Capacity:</strong> ${g.data.capacityGur || 0} gur (display in sìla)`;
  } else if (t === T.mill){
    const m = buildings.find(b=>b.type===T.mill && b.pos.x===x && b.pos.y===y);
    if (m) body += `<strong>Queue:</strong> ${m.data.queue.length} batch(es) · <strong>Flour:</strong> ${m.data.flour || 0} sìla`;
  } else if (t === T.site_granary || t === T.site_mill){
    const site = buildings.find(b=>b.pos.x===x && b.pos.y===y);
    if (site){
      const r = site.data.require, d=site.data.delivered;
      body += `<strong>Delivered:</strong> mud ${d.mud}/${r.mud} · baked ${d.baked}/${r.baked} · bitumen ${d.bitumen}/${r.bitumen}<br/><strong>Build units remaining:</strong> ${r.units}`;
    }
  } else if (t === T.reedbed)  body += `<strong>Provides:</strong> straw; also usable as fuel.`;
  else if (t === T.woodlot)    body += `<strong>Provides:</strong> fuel (wood).`;
  else if (t === T.claypit)    body += `<strong>Provides:</strong> clay for bricks.`;
  else if (t === T.bitumen_pit)body += `<strong>Provides:</strong> bitumen (mortar/waterproofing).`;
  else                         body += `<em>No special data for this tile.</em>`;

  const loreHTML = lore ? `<div style="margin-top:6px; font-size:12px; color:#cfc;">
    <strong>Background:</strong> ${lore}
  </div>` : '';

  el.innerHTML = `
    <div style="padding:6px 8px; background:#1c1c1c; border:1px solid #333; border-radius:6px;">
      <div style="font-weight:600">${title}</div>
      <div class="small">@(${x},${y}) · type: ${t}</div>
      <div style="margin-top:4px;">${body}</div>
      ${loreHTML}
    </div>
  `;
}

/* Drawing helpers */
function drawArrow(ctx,ax,ay,bx,by,s=5){ const ang=Math.atan2(by-ay,bx-ax); ctx.beginPath(); ctx.moveTo(bx,by);
  ctx.lineTo(bx-s*Math.cos(ang-Math.PI/6),by-s*Math.sin(ang-Math.PI/6));
  ctx.moveTo(bx,by); ctx.lineTo(bx-s*Math.cos(ang+Math.PI/6),by-s*Math.sin(ang+Math.PI/6)); ctx.stroke(); }
function W2P(x,y){ return {px:x*TILE+TILE/2, py:y*TILE+TILE/2}; }
function drawPath(a,hl=false){ if(!a.path||!a.path.length) return; const col=ROLE_COLORS[a.role]||'#fff';
  ctx.save(); ctx.strokeStyle=col; ctx.globalAlpha=hl?0.95:0.6; ctx.lineWidth=hl?2.5:1.4; ctx.setLineDash([4,3]);
  ctx.beginPath(); let p=W2P(a.x,a.y); ctx.moveTo(p.px,p.py); for(const s of a.path){ const q=W2P(s.x,s.y); ctx.lineTo(q.px,q.py); p=q;} ctx.stroke();
  const last=a.path[a.path.length-1], prev=a.path[a.path.length-2]||{x:a.x,y:a.y}; const L=W2P(last.x,last.y), P=W2P(prev.x,prev.y); drawArrow(ctx,P.px,P.py,L.px,L.py,7);
  ctx.setLineDash([]); ctx.restore(); }
function drawTrail(a){ if(!a.history||a.history.length<2) return; const col=ROLE_COLORS[a.role]||'#fff'; ctx.save(); ctx.lineWidth=2;
  for(let i=1;i<a.history.length;i++){ const A=a.history[i-1], B=a.history[i]; const Ap=W2P(A.x,A.y), Bp=W2P(B.x,B.y); const t=i/a.history.length;
    ctx.strokeStyle=col; ctx.globalAlpha=0.1+0.35*t; ctx.beginPath(); ctx.moveTo(Ap.px,Ap.py); ctx.lineTo(Bp.px,Bp.py); ctx.stroke(); }
  ctx.restore(); }

function draw(){
  ctx.fillStyle='#1a1a1a'; ctx.fillRect(0,0,canvas.width,canvas.height);
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    const c=grid.getCell(x,y); ctx.fillStyle=COLORS[c.t]||'#000'; ctx.fillRect(x*TILE,y*TILE,TILE-1,TILE-1);
    if(c.t===T.field){ const store=c.data.storeSila||0; if(store>0){ const w=Math.min(TILE-2, Math.floor((store%300)/300*(TILE-2))); ctx.fillStyle='#c9a33c'; ctx.fillRect(x*TILE+1,y*TILE+1,w,3); } }
    if(c.t===T.brickyard){ const d=buildings.find(b=>b.type===T.brickyard&&b.pos.x===x&&b.pos.y===y).data;
      // mud/baked bars
      ctx.fillStyle='rgba(255,255,255,0.15)'; ctx.fillRect(x*TILE+1,y*TILE+TILE-6, Math.min(TILE-2, (d.mud%200)/200*(TILE-2)), 4);
      ctx.fillStyle='rgba(255,180,120,0.3)'; ctx.fillRect(x*TILE+1,y*TILE+TILE-11, Math.min(TILE-2, (d.baked%200)/200*(TILE-2)), 4);
      // bitumen/fuel bars (thin)
      ctx.fillStyle='rgba(180,160,255,0.35)'; ctx.fillRect(x*TILE+1,y*TILE+5, Math.min(TILE-2, (d.bitumen%300)/300*(TILE-2)), 3);
      ctx.fillStyle='rgba(255,210,150,0.35)'; ctx.fillRect(x*TILE+1,y*TILE+9, Math.min(TILE-2, (d.fuel%300)/300*(TILE-2)), 3);
    }
    if(showCanalHealth && c.t===T.canal){ const cond=c.data.condition||0; const r=Math.min(255,Math.floor((100-cond)*2.55)), g=Math.min(255,Math.floor(cond*2.55));
      ctx.fillStyle=`rgba(${r},${g},0,0.35)`; ctx.fillRect(x*TILE,y*TILE,TILE-1,TILE-1); }
    if(showIrr && c.t===T.field){ if(irrigatesField(x,y)){ ctx.fillStyle='rgba(80,170,255,0.3)'; ctx.fillRect(x*TILE,y*TILE,TILE-1,TILE-1); } }
  }
  if(showTrails) agents.each((a) => drawTrail(a));
  if(showPathsAll) agents.each((a) => drawPath(a, selectedAgentId && a.id===selectedAgentId));

  agents.each(a=>{
    ctx.fillStyle=ROLE_COLORS[a.role]||'#fff'; ctx.fillRect(a.x*TILE+3,a.y*TILE+3,TILE-6,TILE-6); 
  });

  if(showJobsOverlay) for(const j of jobs){ ctx.fillStyle='rgba(255,255,255,0.35)'; ctx.fillRect(j.pos.x*TILE+5,j.pos.y*TILE+5,TILE-10,TILE-10); }
  if(selectedJobId){ const j=jobs.find(x=>x.id===selectedJobId); if(j){ ctx.strokeStyle='#ffd24d'; ctx.lineWidth=2; ctx.strokeRect(j.pos.x*TILE+2,j.pos.y*TILE+2,TILE-4,TILE-4); } }
  if(selectedAgentId){ const a=agents.find(x=>x.id===selectedAgentId); if(a){ ctx.strokeStyle='#00ffff'; ctx.lineWidth=2; ctx.strokeRect(a.x*TILE+2,a.y*TILE+2,TILE-4,TILE-4); } }
  if (selectedCell){ ctx.strokeStyle = '#ffd24d'; ctx.lineWidth = 2; ctx.strokeRect(selectedCell.x*TILE+1, selectedCell.y*TILE+1, TILE-3, TILE-3); }

  const gran=buildings.filter(b=>b.type===T.granary).reduce((s,b)=>s+(b.data.sila||0),0);
  const flour=buildings.filter(b=>b.type===T.mill).reduce((s,b)=>s+(b.data.flour||0),0);
  const farmStore=(()=>{let t=0; for(let y=0;y<H;y++)for(let x=0;x<W;x++){ const c=grid.getCell(x,y); if(c.t===T.field) t+=(c.data.storeSila||0);} return t;})();
  const mud=sumYards('mud'), baked=sumYards('baked'), clay=sumYards('clay'), water=sumYards('water'), straw=sumYards('straw'), bitumen=sumYards('bitumen'), fuel=sumYards('fuel');
  document.getElementById('stats').innerHTML=
    `Day ${day} – Season: ${season}<br/>
     Workers: ${agents.count()} | Jobs: ${jobs.length}<br/>
     Farm store: ${farmStore} sìla | Granaries: ${gran} sìla | Flour: ${flour} sìla<br/>
     Brick Yards → clay:${clay} water:${water} straw:${straw} mud:${mud} baked:${baked} bitumen:${bitumen} fuel:${fuel}`;

  renderWorkersPanel(); renderJobsPanel();
}
function sumYards(prop){ return buildings.filter(b=>b.type===T.brickyard).reduce((s,b)=>s+(b.data[prop]||0),0); }

/* ========= Main loop ========= */
let dayTicker=0;
function tick(){
  simTick++;
  scheduleTending();
  watchFarmStorageTransport();
  scheduleBrickmaking();
  watcherConstruction();

  dispatchJobs();
  stepAgents();

  if(++dayTicker>=DAY_TICKS){ dayTicker=0; stepSeason(); }
  draw();
  requestAnimationFrame(tick);
}
tick();
