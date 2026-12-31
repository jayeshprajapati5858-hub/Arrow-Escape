import {isLocked,isVictory,chooseExit,dependencies,moveGroup,groupBlockers,bombState,switchProtected} from './engine.js';
export const DEFAULT_SETTINGS={sound:true,haptic:true,dark:false,dots:false,challenge:false,showTimer:true};
export function newRun(level,timed=false,rules='current'){return {level,rules,rulesRevision:2,removed:[],history:[],lives:3,hints:3,mistakes:0,elapsed:0,timed,outcome:'playing'};}
export function rulesFor(level,run){return run.rules==='classic'?{...level,mode:'classic',...(['bomb','gates'].includes(level.mode)?{name:'Grand Maze'}:{})}:level;}
export function getSafeArrow(level,run){return chooseExit(rulesFor(level,run),new Set(run.removed));}
export function currentBombCountdown(level,run){
 if(level.mode!=='bomb'||run.removed.includes(level.bombId))return 0;
 return Number.isInteger(run.bombCountdown)?Math.max(1,Math.min(level.bombMoves,run.bombCountdown)):Math.max(1,level.bombMoves-run.removed.length);
}
export function progressOf(level,run){
 const active=rulesFor(level,run),removed=new Set(run.removed);
 if(active.mode==='golden'){const required=dependencies(active,active.goalId);required.add(active.goalId);return Math.round([...required].filter(id=>removed.has(id)).length/required.size*100);}
 return Math.round(removed.size/active.arrows.length*100);
}
export function move(level,run,id){
 if(run.outcome!=='playing'||run.removed.includes(id))return {kind:'ignored',run};
 level=rulesFor(level,run);if(switchProtected(level,id,new Set(run.removed)))return {kind:'gate-order',run};if(isLocked(level,id,new Set(run.removed)))return {kind:'locked',run};
 const a=level.arrows.find(a=>a.id===id);if(!a)return {kind:'ignored',run};
 const impacts=groupBlockers(level,id,new Set(run.removed)),hits=[...new Set(impacts.flatMap(entry=>entry.hits))];
 if(hits.length){const lives=run.lives-1;return {kind:'blocked',hits,blockedIds:impacts.map(entry=>entry.id),run:{...run,lives,mistakes:run.mistakes+1,outcome:lives===0?'lost':'playing'}};}
 const ids=moveGroup(level,id),removed=[...run.removed,...ids];
 let lives=run.lives,mistakes=run.mistakes,bombCountdown=run.bombCountdown,bombTriggered=false;
 if(level.mode==='bomb'){
  const wasDefused=run.removed.includes(level.bombId),releasedBomb=ids.includes(level.bombId);
  if(releasedBomb){bombCountdown=null;}
  else if(!wasDefused){
   const prev=currentBombCountdown(level,run);
   const next=prev-ids.length;
   if(next<=0){
    bombTriggered=true;
    lives=Math.max(0,lives-1);
    mistakes=mistakes+1;
    bombCountdown=level.bombMoves;
   }else{
    bombCountdown=next;
   }
  }
 }
 const outcome=lives===0?'lost':isVictory(level,new Set(removed))?'won':'playing';
 return {kind:'escaped',ids,bombTriggered,run:{...run,removed,lives,mistakes,bombCountdown,history:[...run.history,ids.length>1?[...ids]:id],outcome}};
}
export function undo(run,level=null){
 if(run.outcome!=='playing'||!run.history.length)return run;
 const last=run.history.at(-1),ids=Array.isArray(last)?last:[last];
 const nextRemoved=run.removed.filter(x=>!ids.includes(x));
 let bombCountdown=run.bombCountdown;
 if(level?.mode==='bomb'&&!nextRemoved.includes(level.bombId)){
  if(ids.includes(level.bombId))bombCountdown=1;
  else{
   const cur=Number.isInteger(run.bombCountdown)?run.bombCountdown:Math.max(1,level.bombMoves-run.removed.length);
   bombCountdown=Math.min(level.bombMoves,cur+ids.length);
  }
 }
 return {...run,removed:nextRemoved,bombCountdown,history:run.history.slice(0,-1)};
}
export function shouldNudge(run,idleSeconds,guided=false){return run.outcome==='playing'&&run.hints>0&&!guided&&idleSeconds>=12;}
const int=(value,min,max,fallback)=>Number.isInteger(value)&&value>=min&&value<=max?value:fallback;
export function firstUnclearedLevel(results,total){
 for(let i=1;i<=total;i++)if(!results?.[i])return i;
 return total;
}
export function restoreProfile(raw,levels){
 const result={version:3,unlocked:1,current:1,guideSteps:0,results:{},settings:{...DEFAULT_SETTINGS},run:null};
 const hasUids=Array.isArray(levels)&&levels.some(l=>typeof l?.uid==='string'&&l.uid.length>0);
 const uidToIndex=new Map();
 if(hasUids)levels.forEach((l,i)=>{if(l?.uid)uidToIndex.set(l.uid,i+1);});
 const hasPictureLevels=hasUids&&levels.some(l=>typeof l?.uid==='string'&&l.uid.startsWith('adventure-pic-'));
 if(hasUids){result.uidMapVersion=1;result.resultUids={};result.runUid=null;}
 if(!raw||typeof raw!=='object'||![1,2,3].includes(raw.version))return result;
 const legacy=raw.version===1;
 const legacyUidMigration=!legacy&&!raw.uidMapVersion&&!raw.resultUids&&hasPictureLevels;
 const mapLevel=n=>{
  if(legacy)return Math.max(1,levels.findIndex(l=>l.legacyIndex===n)+1);
  if(legacyUidMigration)return uidToIndex.get(`adventure-${n}`)||n;
  return n;
 };
 for(const key of Object.keys(DEFAULT_SETTINGS))if(typeof raw.settings?.[key]==='boolean')result.settings[key]=raw.settings[key];
 const oldMax=legacy?60:levels.length;
 const normalizeResult=value=>({stars:int(value.stars,1,3,1),elapsed:Number.isFinite(value.elapsed)&&value.elapsed>=0?value.elapsed:0});
 if(hasUids&&raw.resultUids&&typeof raw.resultUids==='object'){
  for(const[uid,value]of Object.entries(raw.resultUids)){
   const idx=uidToIndex.get(uid);
   if(idx&&value&&typeof value==='object'){
    const entry=normalizeResult(value);
    result.results[idx]=entry;
    result.resultUids[uid]=entry;
   }
  }
  for(const[key,value]of Object.entries(raw.results||{})){
   const n=int(Number(key),1,levels.length,0);
   if(!n||!value||typeof value!=='object'||result.results[n])continue;
   const uid=levels[n-1]?.uid;
   if(uid&&raw.resultUids[uid])continue;
   if(uid&&Object.prototype.hasOwnProperty.call(raw.resultUids,uid))continue;
   if(!raw.uidMapVersion){
    const entry=normalizeResult(value);
    result.results[n]=entry;
    if(uid)result.resultUids[uid]=entry;
   }
  }
 }else{
  for(const[key,value]of Object.entries(raw.results||{})){
   if(int(Number(key),1,oldMax,0)&&value&&typeof value==='object'){
    const mapped=mapLevel(Number(key));
    if(mapped>=1&&mapped<=levels.length){
     const entry=normalizeResult(value);
     result.results[mapped]=entry;
     if(hasUids&&levels[mapped-1]?.uid)result.resultUids[levels[mapped-1].uid]=entry;
    }
   }
  }
 }
 const nextUncleared=firstUnclearedLevel(result.results,levels.length);
 const maxResultNext=Object.keys(result.results).reduce((m,k)=>Math.max(m,Math.min(levels.length,Number(k)+1)),1);
 const oldUnlocked=int(raw.unlocked,1,oldMax,1);
 result.unlocked=Math.min(levels.length,Math.max(Math.min(levels.length,mapLevel(oldUnlocked)),maxResultNext,nextUncleared));
 const rawCurrent=int(raw.current,1,oldMax,0);
 const mappedCurrent=rawCurrent?mapLevel(rawCurrent):nextUncleared;
 result.current=Math.min(result.unlocked,Math.max(1,mappedCurrent));
 result.guideSteps=legacy?2:int(raw.guideSteps,0,2,0);
 const r=raw.run;
 let runTarget=0;
 if(r&&Array.isArray(r.removed)){
  if(hasUids&&typeof r.runUid==='string'&&uidToIndex.has(r.runUid))runTarget=uidToIndex.get(r.runUid);
  else if(hasUids&&typeof raw.runUid==='string'&&uidToIndex.has(raw.runUid))runTarget=uidToIndex.get(raw.runUid);
  else if(r.level===rawCurrent&&rawCurrent)runTarget=mapLevel(rawCurrent);
 }
 if(runTarget>=1&&runTarget<=levels.length&&runTarget>result.unlocked)result.unlocked=runTarget;
 if(runTarget>=1&&runTarget<=levels.length)result.current=runTarget;
 const level=levels[result.current-1];
 if(r&&runTarget===result.current&&Array.isArray(r.removed)&&level){
  const rules=raw.version<3||r.rules==='classic'||(['bomb','gates'].includes(level.mode)&&r.rulesRevision!==2)?'classic':'current';
  const valid=new Set(level.arrows.map(a=>a.id));let removed=[...new Set(r.removed.filter(x=>valid.has(x)))];
  if(level.mode==='mirror'&&rules!=='classic')removed=removed.filter(id=>moveGroup(level,id).every(key=>removed.includes(key)));
  const lives=int(r.lives,0,3,3),seen=new Set(),history=[];
  for(const entry of Array.isArray(r.history)?r.history:removed){const group=Array.isArray(entry)?entry:[entry];if(group.some(id=>!removed.includes(id)||seen.has(id)))continue;if(level.mode==='mirror'&&rules!=='classic'){const pair=moveGroup(level,group[0]);if(pair.length!==2||!pair.every(id=>removed.includes(id)))continue;history.push([...pair]);pair.forEach(id=>seen.add(id));}else{history.push(group[0]);seen.add(group[0]);}}
  const active=rulesFor(level,{rules});
  const bombCountdown=active.mode==='bomb'&&!removed.includes(active.bombId)?(Number.isInteger(r.bombCountdown)&&r.bombCountdown>=1&&r.bombCountdown<=active.bombMoves?r.bombCountdown:Math.max(1,active.bombMoves-removed.length)):null;
  const outcome=lives===0?'lost':isVictory(active,new Set(removed))?'won':'playing';
  result.run={...newRun(result.current,!!r.timed,rules),removed,history,lives,bombCountdown,hints:int(r.hints,0,3,3),mistakes:int(r.mistakes,0,10000,3-lives),elapsed:Number.isFinite(r.elapsed)&&r.elapsed>=0?Math.min(r.elapsed,864000):0,outcome};
  if(hasUids&&level.uid)result.runUid=level.uid;
  if(outcome==='won'&&result.results[result.current])result.current=nextUncleared;
 }else if(result.results[result.current]){
  result.current=nextUncleared;
 }
 // A never-started old profile can experience the new gentle introduction immediately.
 if(legacy&&oldUnlocked===1&&!Object.keys(result.results).length&&!result.run?.removed.length&&!result.run?.mistakes){result.current=1;result.run=null;result.guideSteps=0;}
 return result;
}
/** Derive the home screen from earned results and the current saved attempt. */
export function homeSnapshot(profile,total){
 const results=profile.results||{};
 const completed=Object.keys(results).filter(k=>{const n=Number(k);return Number.isInteger(n)&&n>=1&&n<=total;}).length;
 const stars=Object.values(results).reduce((n,r)=>n+(r?.stars||0),0);
 const resumeLevel=firstUnclearedLevel(results,total);
 const saved=profile.run;
 const resume=saved?.level===resumeLevel&&saved.outcome==='playing';
 return {completed,stars,resumeLevel,restart:!resume,inProgress:!!resume&&(saved.removed.length>0||saved.mistakes>0||saved.elapsed>1),progress:Math.round(completed/total*100),allComplete:completed>=total};
}
export function starGain(previous,current){return Math.max(0,Math.min(3,Math.max(0,current))-Math.min(3,Math.max(0,previous||0)));}
