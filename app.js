import {createHomeUI} from './home.js';
import {analytics} from './analytics.js';
import {direction,collisionDistance,motionRoute,isLocked,blockers,activeColor,COLOR_ORDER,iceState,moveGroup,bombState,gateState,switchProtected,dependencies} from './engine.js';
import {newRun,getSafeArrow,move,undo,shouldNudge,rulesFor,progressOf,homeSnapshot,starGain,currentBombCountdown,firstUnclearedLevel} from './model.js';
import {readCampaigns,writeCampaign,MODE_SELECTION_KEY} from './modes.js';
import {todayKey,formatDailyDate,getDailyLevel,readDailyState,writeDailyState,getDisplayStreak,isCompletedToday,recordDailyCompletion} from './daily.js';
import {readAchievements,writeAchievements,hydrateAchievements,recordNoMistakeWin,recordComboValue,recordStreakValue,getBadgeSnapshot} from './achievements.js';
import {SKIN_DEFS,readWallet,writeWallet,awardLevelCoins,awardDailyCoins,buySkin,equipSkin} from './skins.js';
const $=id=>document.getElementById(id),NS='http://www.w3.org/2000/svg';
const BOMB_TUTORIAL_KEY='arrow-escape-bomb-tutorial-v1';
let campaigns,selectedMode='adventure',levels,profile,run,level,busy=false,token=0,scale=1,pan={x:0,y:0},lastFocus,saveAvailable=true,view='home',homeUI=null,enteringHomeGame=false,pendingHomeStars=0,transformRaf=0,gestureResetTimer=0,lastClockText='';
let modalType='',hinted=null,flashTimer,toastTimer,audioContext,pointStep=28,idleSeconds=0,introAnimations=[],lossRetryTimers=[];
let comboCount=0,lastEscapeAt=0,comboTimer=0,comboAnim=null,lastBombLoss=false;
let isDaily=false,dailyDate='',dailyState=null,dailyLevelCache=new Map();
let achievementsState=null,walletState=null,lastRemainingVal=null,lastWinMeta=null,lastTapPoint=null,recordedWinKey='';
const travelFrames=new Set(),travelResolvers=new Set();
const motion=matchMedia('(prefers-reduced-motion: reduce)'),elements=new Map();
const heart='<svg viewBox="0 0 24 24" class="heart" aria-hidden="true"><path d="M12 21s-9-5.6-9-12a5.1 5.1 0 0 1 9-3.4A5.1 5.1 0 0 1 21 9c0 6.4-9 12-9 12Z"/></svg>';
const fmt=s=>`${String(Math.floor(s/60)).padStart(2,'0')}:${String(Math.floor(s%60)).padStart(2,'0')}`;
const svgNode=(tag,attrs)=>{const n=document.createElementNS(NS,tag);for(const[k,v]of Object.entries(attrs))n.setAttribute(k,v);return n;};
const project=p=>[52+p[0]*pointStep,52+p[1]*pointStep];
const pathD=p=>p.map((v,i)=>`${i?'L':'M'}${v[0]},${v[1]}`).join(' ');
const timeLimit=()=>180+level.arrows.length*4;
function ensureDailyLevel(key=todayKey()){if(!dailyLevelCache.has(key))dailyLevelCache.set(key,getDailyLevel(key));return dailyLevelCache.get(key);}
function save(){
 if(!profile||!run)return;
 if(isDaily){if(!dailyState)return;dailyState.todayRun={date:dailyDate,run};if(!writeDailyState(localStorage,dailyState))saveAvailable=false;return;}
 profile.run=run;if(levels?.[run.level-1]?.uid){profile.uidMapVersion=1;profile.runUid=levels[run.level-1].uid;}try{writeCampaign(localStorage,selectedMode,profile);}catch{saveAvailable=false;}
}
function resetCombo(){clearTimeout(comboTimer);comboTimer=0;comboCount=0;lastEscapeAt=0;const el=$('comboPop');if(el){comboAnim?.cancel();comboAnim=null;el.classList.remove('is-active','tier-mid','tier-high');el.textContent='';el.setAttribute('aria-hidden','true');}}
function showCombo(count){
 const el=$('comboPop');if(!el||count<2)return;
 el.textContent=`x${count} COMBO`;
 el.classList.remove('tier-mid','tier-high','is-active');
 if(count>=5)el.classList.add('tier-high');else if(count>=3)el.classList.add('tier-mid');
 el.setAttribute('aria-hidden','false');
 comboAnim?.cancel();
 if(motion.matches){el.classList.add('is-active');comboTimer=setTimeout(()=>{el.classList.remove('is-active');comboCount=0;lastEscapeAt=0;},1100);return;}
 el.classList.add('is-active');
 comboAnim=el.animate([
  {opacity:0,transform:'translate(-50%, 10px) scale(0.72)'},
  {opacity:1,transform:'translate(-50%, -2px) scale(1.12)',offset:0.2},
  {opacity:1,transform:'translate(-50%, -4px) scale(1)',offset:0.55},
  {opacity:0,transform:'translate(-50%, -18px) scale(0.94)'}
 ],{duration:920,easing:'cubic-bezier(.22,.85,.32,1)',fill:'forwards'});
 comboAnim.finished.catch(()=>{}).finally(()=>{if(comboCount===count)el.classList.remove('is-active');});
}
function showToast(text,kind='info'){
 const stack=$('toastStack');if(!stack)return;
 const el=document.createElement('div');el.className=`app-toast toast-${kind}`;el.setAttribute('role','status');
 const icon=kind==='badge'?'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 4h8v5a4 4 0 0 1-8 0V4Z"/><path d="M8 6H5v2a3 3 0 0 0 3 3m8-5h3v2a3 3 0 0 1-3 3M12 13v4m-4 3h8"/></svg>':'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 5 5L20 7"/></svg>';
 el.innerHTML=`<span class="toast-ic">${icon}</span><span class="toast-text"></span>`;
 el.querySelector('.toast-text').textContent=text;
 stack.append(el);
 if(motion.matches){setTimeout(()=>el.remove(),2400);return;}
 const anim=el.animate([
  {opacity:0,transform:'translateY(-10px) scale(0.94)'},
  {opacity:1,transform:'translateY(0) scale(1)',offset:0.14},
  {opacity:1,transform:'translateY(0) scale(1)',offset:0.82},
  {opacity:0,transform:'translateY(-8px) scale(0.96)'}
 ],{duration:2600,easing:'cubic-bezier(.22,.85,.32,1)',fill:'forwards'});
 anim.finished.catch(()=>{}).finally(()=>el.remove());
}
function persistAchievements(newlyUnlocked=[]){
 if(!achievementsState)return;
 writeAchievements(localStorage,achievementsState);
 if(newlyUnlocked.length){
  newlyUnlocked.forEach((def,i)=>setTimeout(()=>showToast(`${def.title} unlocked`,'badge'),i*360));
  homeUI?.render(0);
 }
}
function say(text,error=false){clearTimeout(toastTimer);const el=$('message');if(!el)return;el.textContent=text;el.classList.toggle('error',error);if(error)toastTimer=setTimeout(()=>say('Look ahead of the arrowhead. Find a clear exit.'),3200);}
function vibrate(pattern){if(profile.settings.haptic&&navigator.vibrate)navigator.vibrate(pattern);}
function tone(kind,comboStep=1){
 if(!profile.settings.sound)return;
 try{audioContext??=new(window.AudioContext||window.webkitAudioContext)();if(audioContext.state==='suspended')audioContext.resume().catch(()=>{});const now=audioContext.currentTime;
 const pitchMult=kind==='escape'?Math.pow(2,Math.min(Math.max(0,comboStep-1),10)/12):1;
 const notes=kind==='boom'?[110,65]:kind==='defuse'?[660,880,1046]:kind==='gate'?[330,440,660]:kind==='win'?[523,659,784]:kind==='ice'?[720,1120,1480]:kind==='unlock'?[440,660,880]:kind==='blocked'?[155,130]:[420,560];
 notes.forEach((hz,i)=>{const o=audioContext.createOscillator(),g=audioContext.createGain();o.type='sine';o.frequency.value=hz*pitchMult;g.gain.setValueAtTime(0,now+i*.085);g.gain.linearRampToValueAtTime(.045,now+i*.085+.012);g.gain.exponentialRampToValueAtTime(.001,now+i*.085+.14);o.connect(g);g.connect(audioContext.destination);o.start(now+i*.085);o.stop(now+i*.085+.15);});}catch{}
}
function applySkin(){const app=$('app');if(app)app.dataset.skin=walletState?.equippedSkin||'classic';}
function applySettings(){document.body.classList.toggle('dark',profile.settings.dark);$('dotGrid').setAttribute('display',profile.settings.dots?'block':'none');if($('clock'))$('clock').hidden=profile.settings.showTimer===false;document.querySelector('meta[name="theme-color"]').content=profile.settings.dark?'#181629':'#FAF8F2';applySkin();homeUI?.syncSound();}
function drawHead(node,p,d){const [x,y]=p,[dx,dy]=d,px=-dy,py=dx;node.setAttribute('points',`${x+dx*3},${y+dy*3} ${x-dx*12+px*7},${y-dy*12+py*7} ${x-dx*12-px*7},${y-dy*12-py*7}`);}
function renderBoard(){
 $('paths').replaceChildren();$('boardDecor').replaceChildren();$('pairLinks').replaceChildren();elements.clear();pointStep=616/(level.size-1);document.querySelector('#dots').setAttribute('width',pointStep);document.querySelector('#dots').setAttribute('height',pointStep);document.querySelector('#dots').setAttribute('x',52);document.querySelector('#dots').setAttribute('y',52);
 for(const a of level.arrows){if(run.removed.includes(a.id))continue;const points=a.points.map(project),d=direction(a),g=svgNode('g',{'class':'arrow','data-arrow':a.id,'aria-label':`Arrow ${Number(a.id.slice(1))+1}, points ${d[0]===1?'right':d[0]===-1?'left':d[1]===1?'down':'up'}.`});
 const hit=svgNode('path',{'class':'hit',d:pathD(points)}),line=svgNode('path',{'class':'line',d:pathD(points)}),head=svgNode('polygon',{'class':'arrowhead'});drawHead(head,points.at(-1),d);g.append(hit,line,head);g.addEventListener('pointerenter',()=>previewPair(a.id));g.addEventListener('pointerleave',()=>previewPair(null));$('paths').append(g);elements.set(a.id,{g,line,head,points,baseLabel:g.getAttribute('aria-label'),marker:null});}
 syncMechanics();
}
function updateStatus(deferHearts=false){
 const count=level.arrows.length-run.removed.length,displayCount=level.mode==='mirror'?count/2:count;
 const remEl=$('remaining');
 if(remEl){
  remEl.textContent=displayCount;
  if(lastRemainingVal!==null&&displayCount<lastRemainingVal&&!motion.matches){
   remEl.animate([{transform:'scale(1.36) translateY(-2px)',color:'#D4A84F'},{transform:'scale(1) translateY(0)'}],{duration:300,easing:'cubic-bezier(.22,.85,.32,1)'});
   $('remainingPill')?.animate([{borderColor:'rgba(212,168,79,0.75)',boxShadow:'0 0 0 3px rgba(212,168,79,0.18)'},{borderColor:'',boxShadow:''}],{duration:420,easing:'ease-out'});
  }
  lastRemainingVal=displayCount;
 }
 if($('remainingUnit'))$('remainingUnit').textContent=level.mode==='mirror'?'pairs':'arrows';
 if(!deferHearts){$('hearts').innerHTML=heart.repeat(3);[...$('hearts').children].forEach((h,i)=>h.classList.toggle('lost',i>=run.lives));$('hearts').setAttribute('aria-label',`${run.lives} lives remaining`);}
 $('hintCount').textContent=run.hints;$('hint').disabled=run.hints===0||run.outcome!=='playing'||busy;if($('undo'))$('undo').disabled=run.history.length===0||run.outcome!=='playing'||busy;
 const progress=progressOf(level,run);if($('progress'))$('progress').style.width=`${progress}%`;document.querySelector('.progress-track')?.setAttribute('aria-valuenow',progress);updateClock();
}
function updateClock(){const c=$('clock');if(!c)return;c.hidden=profile.settings.showTimer===false;if(c.hidden)return;const remaining=run.timed?Math.max(0,timeLimit()-run.elapsed):run.elapsed,text=fmt(remaining);if(text!==lastClockText){c.textContent=text;lastClockText=text;}c.style.color=run.timed&&remaining<30?'var(--heart)':'';}
function loadDaily(restart=false,present=true){
 token++;cancelTravel();introAnimations.forEach(a=>a.cancel());introAnimations=[];busy=false;clearTimeout(flashTimer);hinted=null;lastRemainingVal=null;lastWinMeta=null;recordedWinKey='';lastClockText='';resetCombo();interaction();
 dailyDate=todayKey();dailyState=readDailyState(localStorage,dailyDate);level=ensureDailyLevel(dailyDate);
 const saved=dailyState.todayRun?.date===dailyDate?dailyState.todayRun.run:null;
 run=!restart&&saved&&Array.isArray(saved.removed)&&saved.outcome==='playing'?saved:newRun(1,profile.settings.challenge,'current');
 $('app').classList.remove('color-game','adventure-game','mirror-game','ice-game','bomb-game','gates-game','picture-level');
 $('app').classList.add('maze-game');
 if($('levelTitle'))$('levelTitle').textContent=formatDailyDate(dailyDate);
 document.title=`${formatDailyDate(dailyDate)} · Arrow Escape`;
 resetZoom();renderBoard();updateStatus();save();
 say(run.removed.length?'Welcome back to today\'s Daily Challenge.':'Same solvable maze for everyone today. Find your way out.');
 if(present){animateIntro();syncGuide();if(run.outcome==='won')showWin(false);else if(run.outcome==='lost')showLoss();}
}
function loadLevel(number,restart=false,present=true){
 if(isDaily){loadDaily(restart,present);return;}
 token++;cancelTravel();introAnimations.forEach(a=>a.cancel());introAnimations=[];busy=false;clearTimeout(flashTimer);hinted=null;lastBombLoss=false;lastRemainingVal=null;lastWinMeta=null;recordedWinKey='';lastClockText='';resetCombo();interaction();profile.current=number;level=levels[number-1];
 run=!restart&&profile.run?.level===number?profile.run:newRun(number,profile.settings.challenge);level=rulesFor(level,run);
 const plainMaze=selectedMode==='adventure'&&level.mode==='classic';
 $('app').classList.toggle('maze-game',plainMaze);
 if($('levelTitle'))$('levelTitle').textContent=`Level ${number}`;
 $('app').classList.toggle('color-game',selectedMode==='color');$('app').classList.toggle('adventure-game',selectedMode==='adventure');$('app').classList.toggle('mirror-game',level.mode==='mirror');$('app').classList.toggle('ice-game',level.mode==='ice');$('app').classList.toggle('bomb-game',level.mode==='bomb');$('app').classList.toggle('gates-game',level.mode==='gates');$('app').classList.toggle('picture-level',!!level.picture);document.title=`Level ${number} · Arrow Escape`;resetZoom();renderBoard();updateStatus();save();
 say(selectedMode==='adventure'?adventureInstruction():level.mode==='color'?colorInstruction():level.mode==='golden'?'Clear a path, then free the gold arrow. That is your goal.':level.mode==='keys'?'Find the key arrow. Release it to open the locked path.':run.rules==='classic'&&levels[number-1].mode?'Your saved attempt keeps its original rules. Restart to try the new challenge.':run.removed.length?'Welcome back. Your path is waiting.':level.shape?`A new ${level.shape} to untangle. One arrow at a time.`:'Tap a clear arrow. Let it find its way out.');
  if(present&&view==='game')analytics.levelStart({game_mode:selectedMode,level_number:number,level_name:level.name,puzzle_type:level.mode||'classic'});
  if(present){animateIntro();syncGuide();if(run.outcome==='won')showWin(false);else if(run.outcome==='lost')showLoss();else if(view==='game'&&selectedMode==='adventure'&&level.mode==='bomb'&&!modalType)maybeShowBombTutorial();}else if(run.outcome==='won')recordWin();
}
function clearHighlight(){clearTimeout(flashTimer);hinted=null;for(const{g}of elements.values())g.classList.remove('hinted','guided','blocked','obstacle','ice-trigger','pair-preview','gate-needed','switch-hint');$('guidance').replaceChildren();$('pairLinks').replaceChildren();if($('coach'))$('coach').hidden=true;}
async function attempt(id){
 if(view!=='game'||busy||modalType||run.outcome!=='playing')return;const a=level.arrows.find(a=>a.id===id);if(!a)return;
 const guided=level.tutorial&&profile.guideSteps<2;unlockAudio();interaction();introAnimations.forEach(animation=>animation.cancel());introAnimations=[];clearHighlight();
 const previousRemoved=[...run.removed],previousCountdown=level.mode==='bomb'?currentBombCountdown(level,run):null,previousColor=level.mode==='color'?activeColor(level,new Set(run.removed)):null,change=move(level,run,id);
 if(change.kind==='ignored')return;if(change.kind==='gate-order'){gateNotice(id,true);return;}if(change.kind==='locked'){lockedNotice(id);if(level.mode!=='ice')syncGuide();return;}
 run=change.run;busy=true;save();const group=moveGroup(level,id);if(level.mode==='mirror')previewPair(id);
 if(change.kind==='blocked'){
  resetCombo();
  (change.blockedIds||[id]).forEach(key=>elements.get(key)?.g.classList.add('blocked'));change.hits.forEach(key=>elements.get(key)?.g.classList.add('obstacle'));updateStatus(true);
  say(level.mode==='mirror'?'Both arrows need a clear exit. A blocked partner costs one heart.':'Another path is in the way. Follow the red arrow to find the obstruction.',true);
  const t=token;let impacted=false;const impact=()=>{if(impacted)return;impacted=true;updateStatus();heartPop(run.lives);tone('blocked');vibrate([25,35,25]);};
  await Promise.all((change.blockedIds||[id]).map(key=>animateBump(level.arrows.find(arrow=>arrow.id===key),impact)));
  if(t!==token)return;busy=false;updateStatus();if(run.outcome==='lost'){showLoss();return;}clearTimeout(flashTimer);flashTimer=setTimeout(()=>{clearHighlight();syncGuide();},800);return;
 }
 if(guided){profile.guideSteps=Math.min(2,profile.guideSteps+1);save();}
 if(change.bombTriggered){
  resetCombo();
  if(run.outcome==='lost')lastBombLoss=true;
  updateStatus();heartPop(run.lives);vibrate([45,25,65]);
  say(`Fuse reached 0! Lost 1 heart and countdown reset to ${level.bombMoves}.`,true);
  const t=token;await Promise.all([...group.map(key=>animateEscape(level.arrows.find(arrow=>arrow.id===key))),animateBombExplosion()]);if(t!==token)return;
  busy=false;updateStatus();syncMechanics(false,previousColor,previousRemoved,previousCountdown);syncGuide();
  if(run.outcome==='won')showWin(true);else if(run.outcome==='lost')showLoss();else save();
  return;
 }
 const now=performance.now();
 comboCount=lastEscapeAt&&now-lastEscapeAt<=3000?comboCount+1:1;
 lastEscapeAt=now;
 clearTimeout(comboTimer);comboTimer=setTimeout(()=>{comboCount=0;lastEscapeAt=0;},3100);
 if(achievementsState){const res=recordComboValue(achievementsState,comboCount);achievementsState=res.state;if(res.newlyUnlocked.length)persistAchievements(res.newlyUnlocked);}
 if(lastTapPoint)spawnTapRipple(lastTapPoint.x,lastTapPoint.y);
 updateStatus();tone('escape',comboCount);vibrate(9);group.forEach(key=>positivePulse(level.arrows.find(arrow=>arrow.id===key)));
 if(comboCount>=2)showCombo(comboCount);
 say(level.mode==='mirror'?'In sync. Two paths, one escape.':profile.guideSteps===2&&guided?'You have got it! Now find the other clear paths.':run.removed.length%5===0?`${run.removed.length} arrows set free. Keep the flow going.`:'Nice! One clear path opens another.');
 const t=token;await Promise.all(group.map(key=>animateEscape(level.arrows.find(arrow=>arrow.id===key))));if(t!==token)return;
 busy=false;updateStatus();syncMechanics(a.id===level.keyId&&level.mode==='keys',previousColor,previousRemoved,previousCountdown);syncGuide();
 if(run.outcome==='won')showWin(true);else if(run.outcome==='lost'){showLoss();}else save();
}
function spawnTapRipple(clientX,clientY){
 if(motion.matches)return;const stage=$('stage');if(!stage)return;
 const rect=stage.getBoundingClientRect();
 const ripple=document.createElement('i');ripple.className='escape-tap-ripple';
 ripple.style.left=`${clientX-rect.left}px`;ripple.style.top=`${clientY-rect.top}px`;
 stage.append(ripple);
 const anim=ripple.animate([
  {transform:'translate(-50%,-50%) scale(0.28)',opacity:0.65},
  {transform:'translate(-50%,-50%) scale(2.4)',opacity:0}
 ],{duration:440,easing:'cubic-bezier(.2,.75,.25,1)',fill:'forwards'});
 anim.finished.catch(()=>{}).finally(()=>ripple.remove());
}
function spawnGoldSparks(entry,d){
 if(motion.matches||!entry)return;
 const[x,y]=entry.points.at(-1),layer=$('paths');if(!layer)return;
 const colors=['#D4A84F','#F2D388','#FFF4D2'];
 const count=6;
 for(let i=0;i<count;i++){
  const spread=((i/(count-1))-0.5)*1.85;
  const baseAngle=Math.atan2(d[1],d[0])+spread+(Math.random()-0.5)*0.22;
  const dist=22+Math.random()*34;
  const size=2.4+Math.random()*2.6;
  const spark=svgNode('path',{d:`M0,${-size} L${size*0.42},${-size*0.42} L${size},0 L${size*0.42},${size*0.42} L0,${size} L${-size*0.42},${size*0.42} L${-size},0 L${-size*0.42},${-size*0.42} Z`,class:'gold-spark',fill:colors[i%colors.length],'pointer-events':'none'});
  layer.append(spark);
  const anim=spark.animate([
   {transform:`translate(${x}px,${y}px) scale(0.4) rotate(0deg)`,opacity:0.95},
   {transform:`translate(${x+Math.cos(baseAngle)*dist*0.6}px,${y+Math.sin(baseAngle)*dist*0.6}px) scale(1.1) rotate(40deg)`,opacity:0.85,offset:0.42},
   {transform:`translate(${x+Math.cos(baseAngle)*dist}px,${y+Math.sin(baseAngle)*dist}px) scale(0.15) rotate(85deg)`,opacity:0}
  ],{duration:420+Math.random()*160,easing:'cubic-bezier(.16,.84,.3,1)',fill:'forwards'});
  anim.finished.catch(()=>{}).finally(()=>spark.remove());
 }
}
function animateEscape(a){
 const entry=elements.get(a.id);if(!entry)return Promise.resolve();entry.g.classList.add('departing');entry.g.setAttribute('aria-hidden','true');entry.g.setAttribute('tabindex','-1');
 const d=direction(a),last=entry.points.at(-1),exit=d[0]===1?760-last[0]:d[0]===-1?last[0]+40:d[1]===1?760-last[1]:last[1]+40;
 if(!motion.matches){
  const glow=svgNode('path',{d:pathD(entry.points),class:'escape-trail-glow','pointer-events':'none'});
  const trail=svgNode('path',{d:pathD(entry.points),class:'escape-trail','pointer-events':'none'});
  const accent=level.mode==='golden'&&a.id===level.goalId?'var(--gold)':level.mode==='color'?`var(--color-${a.color})`:level.mode==='mirror'?'var(--mirror)':level.mode==='bomb'&&a.id===level.bombId?'var(--bomb)':'#D4A84F';
  glow.style.stroke=accent;trail.style.stroke=accent;
  $('paths').prepend(glow,trail);
  const gAnim=glow.animate([{opacity:0.32},{opacity:0}],{duration:540,easing:'ease-out',fill:'forwards'});
  const tAnim=trail.animate([{opacity:0.55},{opacity:0}],{duration:460,easing:'ease-out',fill:'forwards'});
  gAnim.finished.catch(()=>{}).finally(()=>glow.remove());
  tAnim.finished.catch(()=>{}).finally(()=>trail.remove());
  spawnGoldSparks(entry,d);
 }
 const route=motionRoute(entry.points,d);return animateTravel(a,route.length+exit,false);
}
function animateBump(a,impact){const distance=collisionDistance(a,level.arrows,new Set(run.removed))*pointStep;return animateTravel(a,Math.max(0,distance-13),true,impact);}
function cancelTravel(){for(const frame of travelFrames)cancelAnimationFrame(frame);travelFrames.clear();for(const resolve of [...travelResolvers])resolve();travelResolvers.clear();}
function scheduleTravel(callback){const frame=requestAnimationFrame(now=>{travelFrames.delete(frame);callback(now);});travelFrames.add(frame);}
function animateTravel(a,maxDistance,bounce=false,impact=()=>{}){
 const entry=elements.get(a.id);if(!entry){impact();return Promise.resolve();}const{g,line,head,points}=entry,d=direction(a),route=motionRoute(points,d);
 const finish=()=>{if(bounce){line.setAttribute('d',pathD(points));drawHead(head,points.at(-1),d);if(entry.marker)entry.marker.setAttribute('transform',`translate(${points[0]})`);}else{g.remove();elements.delete(a.id);}};
 if(motion.matches){if(bounce)impact();finish();return Promise.resolve();}
 return new Promise(resolve=>{const started=performance.now(),t=token,duration=bounce?Math.min(900,620+maxDistance*.3):Math.min(1050,470+route.length*.4);let impacted=false;
  const settle=()=>{travelResolvers.delete(settle);resolve();};travelResolvers.add(settle);
  function frame(now){if(t!==token){settle();return;}const f=Math.min(1,(now-started)/duration),distance=bounce?maxDistance*(f<.46?1-Math.pow(1-f/.46,3):1-Math.pow((f-.46)/.54,2)):maxDistance*f*f;
   if(bounce&&!impacted&&f>=.46){impacted=true;impact();}const part=route.slice(distance);line.setAttribute('d',pathD(part));drawHead(head,part.at(-1),d);if(entry.marker)entry.marker.setAttribute('transform',`translate(${part[0]})`);
   if(!bounce)g.style.opacity=f>.9?String((1-f)/.1):'1';if(f<1)scheduleTravel(frame);else{if(bounce&&!impacted)impact();finish();settle();}
  }scheduleTravel(frame);
 });
}
function useHint(){
 if(view!=='game'||busy||run.hints<=0||run.outcome!=='playing')return;interaction();
 if(level.tutorial&&profile.guideSteps<2){syncGuide();return;}
 clearHighlight();const a=getSafeArrow(level,run);if(!a){if(level.mode==='bomb')say('The bomb needs more moves than remain. Undo a recent move or restart. No hint spent.');return;}run.hints--;hinted=a.id;moveGroup(level,a.id).forEach(key=>elements.get(key)?.g.classList.add('hinted'));if(level.mode==='mirror')previewPair(a.id);resetZoom();say(level.mode==='bomb'&&!bombState(level,new Set(run.removed)).defused?(a.id===level.bombId?'The bomb arrow is ready. Release it to defuse the fuse.':'This path helps you reach the bomb in time.'):level.mode==='gates'?'This highlighted path helps clear the open gates or reach a switch.':level.mode==='mirror'?'Both highlighted arrows have clear exits. Tap either one.':level.mode==='color'?`The highlighted ${a.color} arrow has a clear exit. Tap it to escape.`:level.mode==='golden'?(a.id===level.goalId?'The gold arrow is ready. Tap it to escape.':'This path helps open the way to gold.'):level.mode==='keys'&&!run.removed.includes(level.keyId)?(a.id===level.keyId?'The key arrow is ready. Release it to open the lock.':'This path helps you reach the key arrow.'):'The highlighted arrow has a clear path. Tap to release it.');updateStatus();save();
}
function doUndo(){if(view!=='game'||busy||run.outcome!=='playing'||!run.history.length)return;interaction();clearHighlight();run=undo(run,level);renderBoard();updateStatus();syncGuide();save();say('One step back. A fresh perspective.');}
function recordWin(){
 const winKey=isDaily?`daily:${dailyDate}`:`${selectedMode}:${run.level}`;
 if(recordedWinKey===winKey&&lastWinMeta?.key===winKey)return;
 const stars=Math.max(1,3-run.mistakes);
 if(isDaily){
  const curDaily=dailyState||readDailyState(localStorage,dailyDate);
  const prevBest=curDaily.lastResult?.date===dailyDate&&Number.isFinite(curDaily.lastResult.elapsed)&&curDaily.lastResult.elapsed>0?curDaily.lastResult.elapsed:undefined;
  const isNewBest=prevBest===undefined||run.elapsed<prevBest-0.05;
  const bestElapsed=prevBest===undefined?run.elapsed:Math.min(prevBest,run.elapsed);
  dailyState=recordDailyCompletion(curDaily,dailyDate,{stars,elapsed:run.elapsed,mistakes:run.mistakes});
  dailyState.todayRun=null;
  if(!writeDailyState(localStorage,dailyState))saveAvailable=false;
  let coinsEarned=0;
  if(walletState){
   const cr=awardDailyCoins(walletState,dailyDate);
   walletState=cr.wallet;coinsEarned=cr.earned;
   if(coinsEarned>0&&!writeWallet(localStorage,walletState))saveAvailable=false;
  }
  recordedWinKey=winKey;
  lastWinMeta={key:winKey,elapsed:run.elapsed,bestElapsed,isNewBest,stars,mistakes:run.mistakes,lives:run.lives,coinsEarned};
  if(achievementsState){
   const unlocked=[];
   if(run.mistakes===0){const r1=recordNoMistakeWin(achievementsState);achievementsState=r1.state;unlocked.push(...r1.newlyUnlocked);}
   const r2=recordStreakValue(achievementsState,Math.max(dailyState.bestStreak||0,dailyState.streak||0));achievementsState=r2.state;unlocked.push(...r2.newlyUnlocked);
   persistAchievements(unlocked);
  }
  homeUI?.render(0);
  return;
 }
 const old=profile.results[run.level];
 const prevStars=old?.stars||0;
 const prevBest=old&&Number.isFinite(old.elapsed)&&old.elapsed>0?old.elapsed:undefined;
 const isNewBest=prevBest===undefined||run.elapsed<prevBest-0.05;
 const bestElapsed=prevBest===undefined?run.elapsed:Math.min(prevBest,run.elapsed);
 let coinsEarned=0;
 if(walletState){
  const cr=awardLevelCoins(walletState,prevStars,stars);
  walletState=cr.wallet;coinsEarned=cr.earned;
  if(coinsEarned>0&&!writeWallet(localStorage,walletState))saveAvailable=false;
 }
 pendingHomeStars+=starGain(old?.stars,stars);
 const nextEntry={stars:Math.max(old?.stars||0,stars),elapsed:old?Math.min(old.elapsed,run.elapsed):run.elapsed};
 profile.results[run.level]=nextEntry;
 if(levels?.[run.level-1]?.uid){profile.uidMapVersion=1;profile.resultUids=profile.resultUids||{};profile.resultUids[levels[run.level-1].uid]=nextEntry;}
 const nextOpen=firstUnclearedLevel(profile.results,levels.length);
 profile.unlocked=Math.max(profile.unlocked,nextOpen,Math.min(levels.length,run.level+1));
 profile.current=nextOpen;
 recordedWinKey=winKey;
 lastWinMeta={key:winKey,elapsed:run.elapsed,bestElapsed,isNewBest,stars,mistakes:run.mistakes,lives:run.lives,coinsEarned};
 save();
 if(achievementsState&&run.mistakes===0){
  const r=recordNoMistakeWin(achievementsState);achievementsState=r.state;persistAchievements(r.newlyUnlocked);
 }
 homeUI?.render(0);
}
function clearLossTimers(){lossRetryTimers.forEach(id=>clearTimeout(id));lossRetryTimers=[];}
function openModal(type,html,wide=false){clearLossTimers();interaction();lastFocus=document.activeElement;modalType=type;syncScreenInert();$('modalContent').innerHTML=html;$('modal').classList.toggle('is-settings-sheet',type==='settings');$('modal').classList.toggle('is-level-map',type==='levels');$('modal').classList.toggle('is-loss-dialog',type==='loss');$('modal').classList.toggle('is-win-dialog',type==='win');$('modal').hidden=false;document.querySelector('.modal-card').classList.toggle('wide',wide);$('closeModal').hidden=type==='win'||type==='loss';requestAnimationFrame(()=>{const target=type==='levels'?$('closeModal'):($('modalContent').querySelector('button,input')||document.querySelector('.modal-card'));target.focus({preventScroll:true});});}
function closeModal(){if(modalType==='win'||modalType==='loss')return;clearLossTimers();interaction();$('modal').hidden=true;$('modal').classList.remove('is-settings-sheet','is-level-map','is-loss-dialog','is-win-dialog');modalType='';syncScreenInert();lastFocus?.focus?.();}
function dismissResult(){clearLossTimers();modalType='';$('modal').hidden=true;$('modal').classList.remove('is-settings-sheet','is-level-map','is-loss-dialog','is-win-dialog');syncScreenInert();}
function confetti(){if(motion.matches)return;const colors=['#f2b93b','#7c60f4','#34b891','#f26689','#4ca4f4'];for(let i=0;i<30;i++){const n=document.createElement('i');n.className='confetti';n.style.left=`${12+Math.random()*76}%`;n.style.background=colors[i%colors.length];n.style.borderRadius=i%3===0?'50%':'2px';n.style.animationDelay=`${Math.random()*.42}s`;document.body.append(n);setTimeout(()=>n.remove(),2300);}}
const MECHANIC_PREVIEW_SVGS={
 bomb:'<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="14" r="6.5"/><path d="M15 9l2.4-2.4M18 3.5v1.8M20.5 6h-1.8M19.8 3.8l-1 1"/></svg>',
 mirror:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v16" stroke-dasharray="2.5 2.5"/><path d="M4.5 9.5L8 12l-3.5 2.5M19.5 9.5L16 12l3.5 2.5"/></svg>',
 ice:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9M9.5 5.2L12 7.5l2.5-2.3M9.5 18.8L12 16.5l2.5 2.3"/></svg>'
};
function nextMechanicPreview(final){
 if(isDaily||final)return null;
 const next=levels[run.level];
 if(!next||!['bomb','mirror','ice'].includes(next.mode))return null;
 const meta={
  bomb:{title:'Next: Bomb Arrow',desc:'Defuse the fuse before its counter hits 0.',icon:MECHANIC_PREVIEW_SVGS.bomb,kind:'bomb'},
  mirror:{title:'Next: Mirror Arrows',desc:'Two linked arrows. Both exits must be clear.',icon:MECHANIC_PREVIEW_SVGS.mirror,kind:'mirror'},
  ice:{title:'Next: Ice Break',desc:'Free marked paths to crack the ice shell.',icon:MECHANIC_PREVIEW_SVGS.ice,kind:'ice'}
 };
 return meta[next.mode];
}
function buildDailyShareText(meta){
 const dateLabel=formatDailyDate(dailyDate);
 const stars=meta?.stars??Math.max(1,3-run.mistakes);
 const lives=Math.max(0,Math.min(3,meta?.lives??run.lives));
 const elapsed=meta?.elapsed??run.elapsed;
 const starRow='⭐'.repeat(stars)+'☆'.repeat(Math.max(0,3-stars));
 const heartRow='❤️'.repeat(lives)+'🤍'.repeat(Math.max(0,3-lives));
 const url=window.location.origin+window.location.pathname;
 return `Arrow Escape · ${dateLabel}\n${starRow}\n${heartRow}  ⏱ ${fmt(elapsed)}\n${url}`;
}
async function shareDailyResult(meta,btn){
 const text=buildDailyShareText(meta);
 try{
  if(navigator.share){
   await navigator.share({title:'Arrow Escape · Daily Challenge',text});
   return;
  }
 }catch(err){
  if(err?.name==='AbortError')return;
 }
 let copied=false;
 try{
  if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(text);copied=true;}
 }catch{}
 if(!copied){
  try{
   const ta=document.createElement('textarea');ta.value=text;ta.setAttribute('readonly','');ta.style.position='fixed';ta.style.opacity='0';
   document.body.append(ta);ta.select();copied=document.execCommand('copy');ta.remove();
  }catch{}
 }
 if(copied){
  showToast('Result copied to clipboard','ok');
  if(btn){const label=btn.querySelector('span');if(label){const old=label.textContent;label.textContent='Copied';setTimeout(()=>{if(label.isConnected)label.textContent=old;},1600);}}
 }else{
  showToast('Could not share right now','info');
 }
}
function showWin(celebrate){
 if(celebrate&&!isDaily)analytics.levelEnd(true);
 recordWin();
 const meta=lastWinMeta||{elapsed:run.elapsed,bestElapsed:run.elapsed,isNewBest:false,stars:Math.max(1,3-run.mistakes),mistakes:run.mistakes,lives:run.lives};
 const stars=meta.stars;
 const final=!isDaily&&run.level===levels.length;
 const streak=isDaily?getDisplayStreak(dailyState,dailyDate):0;
 const headline=isDaily?'Daily puzzle cleared!':level.picture?`${level.picture}!`:final?'Every path, set free.':level.mode==='golden'?'A golden escape!':level.mode==='keys'?'Unlocked and untangled.':level.mode==='mirror'?'Perfectly in sync.':level.mode==='ice'?'The ice is broken.':level.mode==='bomb'?'Defused and untangled.':level.mode==='gates'?'A perfect switch.':run.mistakes?'A beautiful escape.':'Perfectly untangled.';
 const preview=nextMechanicPreview(final);
 const isPerfect=stars===3||final||isDaily||level.mode==='golden';
 const starSvg=i=>`<svg viewBox="0 0 24 24" aria-hidden="true"><defs><linearGradient id="winStarGrad${i}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#f2d68a"/><stop offset="55%" stop-color="#d4a84f"/><stop offset="100%" stop-color="#a87c2a"/></linearGradient></defs><path class="win-star-path" fill="url(#winStarGrad${i})" d="M12 2.4l2.92 5.92 6.53.95-4.73 4.6 1.12 6.5L12 17.3l-5.84 3.07 1.12-6.5-4.73-4.6 6.53-.95L12 2.4Z"/></svg>`;
 const topLabel=isDaily?`DAILY · ${formatDailyDate(dailyDate).toUpperCase()}`:final?'ALL LEVELS COMPLETE':`LEVEL ${run.level} COMPLETE`;
 const previewHtml=preview?`<div class="win-next-card win-mechanic-card"><span class="win-next-icon kind-${preview.kind}" aria-hidden="true">${preview.icon}</span><div class="win-next-copy"><strong>${preview.title}</strong><span>${preview.desc}</span></div></div>`:'';
 const dailyStreakHtml=isDaily?`<p class="win-daily-streak">${streak} day streak · Best ${dailyState?.bestStreak||streak}</p>`:'';
 const newBestHtml=meta.isNewBest?'<span class="new-best-badge">New Best!</span>':'';
 const shareBtnHtml=isDaily?`<button class="primary win-share-btn" id="shareDaily" type="button"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7M16 6l-4-4-4 4M12 2v13"/></svg><span>Share</span></button>`:'';
 const coinIconSvg='<svg class="coin-ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5.6"/><path d="M12 9v6M10.2 10.6h2.6a1.1 1.1 0 0 1 0 2.2h-2a1.1 1.1 0 0 0 0 2.2h2.8"/></svg>';
 const coinsEarned=meta.coinsEarned||0;
 const coinBalance=walletState?.coins||0;
 const coinsRowHtml=`<div class="win-coins-row${coinsEarned>0?' has-earned':''}">
  <span class="win-coin-earned">${coinIconSvg}<strong>${coinsEarned>0?`+${coinsEarned}`:'+0'}</strong><small>${coinsEarned>0?'coins earned':isDaily?'daily claimed':'no new stars'}</small></span>
  <span class="win-coin-balance">${coinIconSvg}<b>${coinBalance}</b></span>
 </div>`;
 openModal('win',`<div class="result win-dialog win-premium${isPerfect?' is-perfect':''}${final?' is-final':''}">
  <div class="win-top-tag"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg><span>${topLabel}</span></div>
  <h2 id="modalTitle" class="win-title">${headline}</h2>
  <div class="stars win-stars" aria-label="${stars} of 3 stars">${[0,1,2].map(i=>`<span class="result-star win-star ${i===1?'is-center ':''}${i>=stars?'empty':'lit'}" style="--star:${i}">${starSvg(i)}</span>`).join('')}</div>
  ${dailyStreakHtml}
  <div class="win-time-card">
   <div class="win-time-col"><span class="win-time-label">TIME</span><strong>${fmt(meta.elapsed)}</strong></div>
   <div class="win-time-divider" aria-hidden="true"></div>
   <div class="win-time-col"><span class="win-time-label">BEST ${newBestHtml}</span><strong>${fmt(meta.bestElapsed)}</strong></div>
  </div>
  ${coinsRowHtml}
  ${previewHtml}
  ${shareBtnHtml}
  <button class="${isDaily?'secondary win-after-share':'primary'} win-next-btn" id="nextLevel"><span class="win-btn-text">${isDaily?'Back to Home':final?'Explore your levels':'Next level'}</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14m-6-6 6 6-6 6"/></svg></button>
  <div class="win-secondary-row">
   <button class="secondary win-mini-btn" id="replay"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10a8 8 0 1 1 1 7M4 4v6h6"/></svg><span>Play again</span></button>
   <button class="secondary win-mini-btn result-home" id="winHome"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 10.5 9-7.5 9 7.5M5.5 9.5V20h5v-5.5h3V20h5V9.5"/></svg><span>Home</span></button>
  </div>
 </div>`);
 if(isDaily&&$('shareDaily'))$('shareDaily').onclick=()=>shareDailyResult(meta,$('shareDaily'));
 $('nextLevel').onclick=()=>{if(isDaily){showHome();return;}dismissResult();if(final)showLevels();else loadLevel(run.level+1,true);};
 $('replay').onclick=()=>{dismissResult();loadLevel(run.level,true);};
 $('winHome').onclick=()=>showHome();
 if(celebrate){tone('win');confetti();}
}
function lossRemainingInfo(){
 const removed=new Set(run.removed);
 if(level.mode==='golden'){
  const req=dependencies(level,level.goalId);req.add(level.goalId);
  const left=[...req].filter(id=>!removed.has(id)).length;
  return {left,unit:left===1?'arrow':'arrows',suffix:' to gold'};
 }
 const rawLeft=Math.max(0,level.arrows.length-run.removed.length);
 if(level.mode==='mirror'){
  const left=Math.max(0,Math.ceil(rawLeft/2));
  return {left,unit:left===1?'pair':'pairs',suffix:''};
 }
 return {left:rawLeft,unit:rawLeft===1?'arrow':'arrows',suffix:''};
}
function showLoss(){
 resetCombo();
 if(!isDaily)analytics.levelEnd(false);
 const exploded=lastBombLoss;
 const timedOut=!exploded&&run.timed&&run.elapsed>=timeLimit();
 const pct=Math.max(0,Math.min(100,progressOf(level,run)));
 const {left,unit,suffix}=lossRemainingInfo();
 const circ=263.89;
 const title=timedOut?"Time's up!":'So close!';
 const subtitle=timedOut
  ?(left>0?`Just ${left} ${unit} left${suffix} when the clock ran out.`:'The clock ran out right at the finish!')
  :exploded
   ?(left>0?`The fuse ran out with ${left} ${unit} left.`:'The fuse ran out right before the exit.')
   :(left>0?`Only ${left} ${unit} left${suffix}`:'Just one step away!');
 const ringGradId=timedOut?'lossRingAmber':exploded?'lossRingBomb':'lossRingMain';
 const mascotHtml=`<div class="loss-mascot-wrap" aria-hidden="true">
  <svg class="loss-mascot" viewBox="0 0 220 156">
   <defs>
    <linearGradient id="lossMascotBody" x1="0" y1="0" x2="1" y2="1">
     <stop offset="0%" stop-color="#44627c"/><stop offset="100%" stop-color="#1e314b"/>
    </linearGradient>
    <filter id="lossMascotShadow" x="-25%" y="-25%" width="150%" height="160%">
     <feDropShadow dx="0" dy="6" stdDeviation="4" flood-color="#253657" flood-opacity=".18"/>
    </filter>
   </defs>
   <ellipse class="loss-mascot-ground" cx="112" cy="138" rx="48" ry="6.5"/>
   <g class="loss-dizzy-orbit">
    <ellipse class="orbit-ring" cx="122" cy="24" rx="28" ry="8"/>
    <path class="orbit-star orbit-star-a" d="M95 22l2.5 5 5.5.8-4 3.8 1 5.4-5-2.7-5 2.7 1-5.4-4-3.8 5.5-.8Z"/>
    <path class="orbit-star orbit-star-b" d="M149 18l2 4 4.4.6-3.2 3.1.8 4.4-4-2.2-4 2.2.8-4.4-3.2-3.1 4.4-.6Z"/>
   </g>
   <g class="loss-mascot-actor">
    <path class="loss-mascot-shape" d="M48 112V60a14 14 0 0 1 14-14h62V26l56 44-56 44V91H86v21a10 10 0 0 1-10 10H58a10 10 0 0 1-10-10Z" fill="url(#lossMascotBody)" stroke="#fffdf9" stroke-width="5.5" stroke-linejoin="round" filter="url(#lossMascotShadow)"/>
    <path d="M60 102V62a5 5 0 0 1 5-5h61" fill="none" stroke="#8aa8be" stroke-width="2.4" stroke-linecap="round" opacity=".4"/>
    <ellipse cx="131" cy="76" rx="4.6" ry="2.8" fill="#f3a6b0" opacity=".7"/>
    <ellipse cx="163" cy="76" rx="3.4" ry="2.2" fill="#f3a6b0" opacity=".55"/>
    <g class="loss-eyes-dizzy">
     <circle cx="139" cy="64" r="8" fill="#fff"/>
     <circle cx="157" cy="64" r="8" fill="#fff"/>
     <g class="swirl-pupil swirl-l"><path d="M139 64c0-1.6 1.5-2.6 2.8-1.9 1.6.9 1.6 3.5-.1 4.4-2.2 1.1-4.8-.5-4.7-3.1" fill="none" stroke="#24344d" stroke-width="1.6" stroke-linecap="round"/></g>
     <g class="swirl-pupil swirl-r"><path d="M157 64c0-1.6 1.5-2.6 2.8-1.9 1.6.9 1.6 3.5-.1 4.4-2.2 1.1-4.8-.5-4.7-3.1" fill="none" stroke="#24344d" stroke-width="1.6" stroke-linecap="round"/></g>
    </g>
    <path class="loss-mouth-dizzy" d="M141 79q3.5-3.2 7 0t7 0" fill="none" stroke="#fffdf9" stroke-width="2.4" stroke-linecap="round"/>
    <g class="loss-eyes-ready">
     <ellipse cx="139" cy="64" rx="7" ry="8.5" fill="#fff"/>
     <ellipse cx="157" cy="64" rx="7" ry="8.5" fill="#fff"/>
     <circle cx="141" cy="65" r="3.2" fill="#1e2d44"/>
     <circle cx="159" cy="65" r="3.2" fill="#1e2d44"/>
     <circle cx="142.2" cy="63.3" r="1.2" fill="#fff"/>
     <circle cx="160.2" cy="63.3" r="1.2" fill="#fff"/>
    </g>
    <path class="loss-mouth-ready" d="M141.5 78q6.5 6.8 13-0.4" fill="none" stroke="#fffdf9" stroke-width="2.5" stroke-linecap="round"/>
   </g>
  </svg>
 </div>`;
 const heartSvg=`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.6s-8.4-5.2-8.4-11.2a4.8 4.8 0 0 1 8.4-3.2A4.8 4.8 0 0 1 20.4 9.4c0 6-8.4 11.2-8.4 11.2Z"/></svg>`;
 const heartsHtml=`<div class="loss-hearts" id="lossHearts" role="img" aria-label="0 of 3 hearts">${[0,1,2].map(i=>`<span class="loss-heart is-empty" data-heart="${i}">${heartSvg}</span>`).join('')}</div>`;
 const ringHtml=`<div class="loss-ring-wrap" role="progressbar" aria-label="Level cleared" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}">
  <svg class="loss-ring-svg" viewBox="0 0 100 100" aria-hidden="true">
   <defs>
    <linearGradient id="lossRingMain" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#7c56e8"/><stop offset="100%" stop-color="#f26689"/></linearGradient>
    <linearGradient id="lossRingAmber" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#f4a63a"/><stop offset="100%" stop-color="#ec5b70"/></linearGradient>
    <linearGradient id="lossRingBomb" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#e87952"/><stop offset="100%" stop-color="#d9425a"/></linearGradient>
   </defs>
   <circle class="loss-ring-track" cx="50" cy="50" r="42"/>
   <circle class="loss-ring-arc" id="lossRingArc" cx="50" cy="50" r="42" stroke="url(#${ringGradId})" stroke-dasharray="${circ}" stroke-dashoffset="${circ}"/>
  </svg>
  <div class="loss-ring-label"><strong>${pct}%</strong><span>CLEARED</span></div>
 </div>`;
 const badgeIcon=timedOut
  ?'<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 1.8M9 2h6"/></svg>'
  :exploded
   ?'<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="14" r="6.5"/><path d="M16 9l2.5-2.5M19 4v1.5M21 6.5h-1.5"/></svg>'
   :'';
 openModal('loss',`<div class="result loss-dialog${timedOut?' is-timeout':exploded?' is-bomb':''}">
  <div class="loss-top-tag">${badgeIcon}<span>${isDaily?`DAILY · ${formatDailyDate(dailyDate).toUpperCase()}`:`LEVEL ${run.level}`}</span></div>
  ${mascotHtml}
  <h2 id="modalTitle" class="loss-title">${title}</h2>
  <p class="loss-sub">${subtitle}</p>
  <div class="loss-progress-band">
   ${ringHtml}
  </div>
  ${heartsHtml}
  <button class="primary loss-retry-btn" id="retry"><span class="loss-btn-text">Try again</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10a8 8 0 1 1 1 7M4 4v6h6"/></svg></button>
  <div class="loss-secondary-row">
   ${isDaily?'':`<button class="secondary loss-mini-btn" id="lossLevels"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="6" height="6" rx="1.6"/><rect x="14" y="4" width="6" height="6" rx="1.6"/><rect x="4" y="14" width="6" height="6" rx="1.6"/><rect x="14" y="14" width="6" height="6" rx="1.6"/></svg><span>Levels</span></button>`}
   <button class="secondary loss-mini-btn" id="lossHome"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 10.5 9-7.5 9 7.5M5.5 9.5V20h5v-5.5h3V20h5V9.5"/></svg><span>Home</span></button>
  </div>
 </div>`);
 const arc=$('lossRingArc');
 if(arc){
  const targetOffset=circ*(1-pct/100);
  if(motion.matches)arc.style.strokeDashoffset=String(targetOffset);
  else requestAnimationFrame(()=>requestAnimationFrame(()=>{if(arc.isConnected)arc.style.strokeDashoffset=String(targetOffset);}));
 }
 let retrying=false;
 $('retry').onclick=()=>{
  if(retrying)return;
  retrying=true;
  clearLossTimers();
  const retryBtn=$('retry'),levelsBtn=$('lossLevels'),homeBtn=$('lossHome');
  retryBtn.disabled=true;retryBtn.classList.add('is-refilling');
  if(levelsBtn)levelsBtn.disabled=true;
  if(homeBtn)homeBtn.disabled=true;
  const heartNodes=[...document.querySelectorAll('#lossHearts .loss-heart')];
  if(motion.matches||!heartNodes.length){dismissResult();loadLevel(run.level,true);return;}
  const heartsBox=$('lossHearts');
  heartNodes.forEach((h,i)=>{
   lossRetryTimers.push(setTimeout(()=>{
    h.classList.remove('is-empty');
    h.classList.add('is-filled');
    heartsBox?.setAttribute('aria-label',`${i+1} of 3 hearts`);
    vibrate(8);
   },i*190));
  });
  lossRetryTimers.push(setTimeout(()=>{
   dismissResult();
   loadLevel(run.level,true);
  },740));
 };
 if($('lossLevels'))$('lossLevels').onclick=()=>{if(retrying)return;dismissResult();showLevels();};
 $('lossHome').onclick=()=>{if(retrying)return;showHome();};
}
const WORLD_THEMES=[
 ['#4b8fe8','#6e56cf','#eef3ff','#2f58a8'],
 ['#7c56d9','#b16ae8','#f3edff','#5934ad'],
 ['#2ea7b8','#58c7a4','#eaf9f7','#1e6f7b'],
 ['#5c68d8','#7e57c2','#eff0ff','#3e479c'],
 ['#3c96cc','#62b9e6','#ebf6fc','#256991'],
 ['#9a56b8','#d16ba5','#f8eef8','#70358b'],
 ['#4b7a99','#6ea8bf','#edf4f7','#2f556e'],
 ['#684fc7','#9d63df','#f1edff','#4832a0'],
 ['#2fa388','#5dc9a2','#eaf9f4','#1e705c'],
 ['#cf8b2c','#e6b24c','#fff6e6','#8c5a12']
];
const ORIGINAL_WORLD_NAMES=['First Steps','Golden Paths','Keymaster Hall','Quiet Courtyard','Turning Tide','High Ridge','Grand Crossing','Final Horizon'];
const COLOR_WORLD_NAMES=['Prism Start','Chromatic Flow'];
const MAP_SPECIAL_ICONS={mirror:'⇄',ice:'❄',bomb:'◉',gates:'⇆',golden:'★',keys:'⚿'};
const MAP_LOCK_SVG='<svg class="map-lock-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="3"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
function mapGroups(){
 const groups=[];
 if(selectedMode==='adventure'){
  for(const l of levels){
   const num=l.level||levels.indexOf(l)+1;
   let g=groups.find(x=>x.id===l.world);
   if(!g){g={id:l.world,name:l.worldName||`World ${l.world}`,items:[]};groups.push(g);}
   g.items.push({l,num});
  }
  return groups;
 }
 const size=selectedMode==='color'?10:11;
 const names=selectedMode==='color'?COLOR_WORLD_NAMES:ORIGINAL_WORLD_NAMES;
 for(let i=0;i<levels.length;i+=size){
  const idx=Math.floor(i/size);
  groups.push({id:idx+1,name:names[idx]||`World ${idx+1}`,items:levels.slice(i,i+size).map((l,j)=>({l,num:i+j+1}))});
 }
 return groups;
}
function mapCurveD(pts){
 if(pts.length<2)return '';
 let d=`M${pts[0][0]},${pts[0][1]}`;
 for(let i=1;i<pts.length;i++){
  const [x0,y0]=pts[i-1],[x1,y1]=pts[i],ym=(y0+y1)/2;
  d+=` C${x0},${ym} ${x1},${ym} ${x1},${y1}`;
 }
 return d;
}
function showLevels(){
 if(isDaily){
  const streak=getDisplayStreak(dailyState,dailyDate),best=dailyState?.bestStreak||streak,done=isCompletedToday(dailyState,dailyDate);
  openModal('daily-info',`<div class="feature-dialog"><span class="eyebrow">DAILY CHALLENGE · ${formatDailyDate(dailyDate).toUpperCase()}</span><h2 id="modalTitle">${done?'Cleared for today!':'Today\'s puzzle'}</h2><div class="feature-dialog-art gold" aria-hidden="true">🔥</div><p>Current streak: <strong>${streak} day${streak===1?'':'s'}</strong> · Best: <strong>${best}</strong><br><br>Every player gets the exact same solvable maze each day (UTC). Come back tomorrow to keep your streak going.</p><button class="primary" id="dailyResume">Keep playing</button><button class="secondary" id="dailyBackHome">Back to Home</button></div>`);
  $('dailyResume').onclick=closeModal;$('dailyBackHome').onclick=()=>showHome();
  return;
 }
 const completed=Object.keys(profile.results).length;
 const stars=Object.values(profile.results).reduce((n,r)=>n+r.stars,0);
 const pct=Math.round((completed/Math.max(1,levels.length))*100);
 const title=selectedMode==='adventure'?'Adventure Map':selectedMode==='color'?'Color Order Map':'Original Map';
 const legend=selectedMode==='adventure'
  ?'<span><i>⇄</i> Mirror</span><span><i>❄</i> Ice</span><span><i>◉</i> Bomb</span><span><i>⇆</i> Gates</span>'
  :selectedMode==='color'
   ?'<span><i class="dot-b">●</i> Blue</span><span><i class="dot-y">●</i> Yellow</span><span><i class="dot-r">●</i> Red</span>'
   :'<span><i class="dot-gold">★</i> Golden</span><span><i>⚿</i> Key &amp; Lock</span>';
 const groups=mapGroups();
 const stepY=88,padTop=54,padBottom=54;
 const worldHtml=groups.map((g,gi)=>{
  const [cA,cB,cSoft,cInk]=WORLD_THEMES[gi%WORLD_THEMES.length];
  const worldStars=g.items.reduce((s,item)=>s+(profile.results[item.num]?.stars||0),0);
  const worldMaxStars=g.items.length*3;
  const worldDone=g.items.filter(item=>profile.results[item.num]).length;
  const totalH=padTop+(g.items.length-1)*stepY+padBottom;
  const pts=g.items.map((_,i)=>[+(50+26*Math.sin(i*1.12)).toFixed(2),padTop+i*stepY]);
  const fullPath=mapCurveD(pts);
  let lastUnlockedIdx=0;
  g.items.forEach((item,i)=>{if(item.num<=profile.unlocked)lastUnlockedIdx=i;});
  const donePath=mapCurveD(pts.slice(0,lastUnlockedIdx+1));
  const nodesHtml=g.items.map((item,i)=>{
   const {l,num}=item;
   const locked=num>profile.unlocked;
   const current=num===run.level;
   const res=profile.results[num];
   const spec=MAP_SPECIAL_ICONS[l.mode];
   const stateCls=current?'is-current':res?'is-done':locked?'is-locked':'is-open';
   const label=`Level ${num}${locked?', locked':res?`, ${res.stars} of 3 stars`:current?', current level':''}`;
   const starsHtml=res?`<span class="map-node-stars" aria-hidden="true">${[0,1,2].map(si=>`<b class="${si<res.stars?'lit':''}">★</b>`).join('')}</span>`:'';
   const badgeHtml=spec?`<span class="map-node-badge badge-${l.mode}" aria-hidden="true">${spec}</span>`:'';
   return `<div class="map-node-slot" style="left:${pts[i][0]}%;top:${pts[i][1]}px"><button class="level-tile map-node-btn ${current?'active ':''}${stateCls}" data-level="${num}" ${locked?'disabled':''} aria-label="${label}">${current?'<span class="map-current-halo" aria-hidden="true"></span>':''}<span class="map-node-face">${locked?MAP_LOCK_SVG:`<strong>${num}</strong>`}</span>${badgeHtml}${starsHtml}</button></div>`;
  }).join('');
  return `<section class="map-world" style="--world-a:${cA};--world-b:${cB};--world-soft:${cSoft};--world-ink:${cInk}"><header class="map-world-banner"><span class="map-world-num">WORLD ${g.id}</span><strong>${g.name}</strong><span class="map-world-stat">${worldDone}/${g.items.length} · ★ ${worldStars}/${worldMaxStars}</span></header><div class="map-world-track" style="height:${totalH}px"><svg class="map-world-svg" viewBox="0 0 100 ${totalH}" preserveAspectRatio="none" aria-hidden="true"><path class="map-path-base" d="${fullPath}" vector-effect="non-scaling-stroke"/><path class="map-path-done" d="${donePath}" vector-effect="non-scaling-stroke"/></svg>${nodesHtml}</div></section>`;
 }).join('');
 openModal('levels',`<div class="map-sheet-head"><div class="map-head-top"><span class="eyebrow">${selectedMode==='adventure'?'WORLD JOURNEY':selectedMode==='color'?'COLOR JOURNEY':'CLASSIC JOURNEY'}</span><h2 id="modalTitle">${title}</h2></div><div class="map-progress-row"><span>${completed} / ${levels.length} cleared</span><span class="map-stars-total">★ ${stars}</span></div><div class="map-progress-track" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><i style="width:${pct}%"></i></div><div class="map-legend" aria-label="Special level icons">${legend}</div></div><div class="map-scroll" id="mapScroll">${worldHtml}<p class="map-footer-note">Progress is saved on this device.</p></div>`,true);
 document.querySelectorAll('[data-level]:not(:disabled)').forEach(n=>n.onclick=()=>{const number=Number(n.dataset.level);closeModal();if(view==='home'){startFromHome(number);return;}if(number!==run.level)loadLevel(number,true);else if(run.outcome==='won')showWin(false);else if(run.outcome==='lost')showLoss();});
 requestAnimationFrame(()=>{
  const scroller=$('mapScroll'),active=scroller?.querySelector('.map-node-btn.active');
  if(scroller&&active){
   const sr=scroller.getBoundingClientRect(),ar=active.getBoundingClientRect();
   scroller.scrollTop=Math.max(0,scroller.scrollTop+(ar.top+ar.height/2)-(sr.top+sr.height/2));
  }
 });
}
function showHow(){if(selectedMode==='adventure'){showAdventureHow();return;}if(selectedMode==='color'){showColorHow();return;}openModal('how',`<span class="eyebrow">SIMPLE RULES. CLEVER PATHS.</span><h2 id="modalTitle">Find the way out.</h2><svg class="mini-demo" viewBox="0 0 310 80" aria-hidden="true"><path d="M22 60V20h60v40h82m-9-8 9 8-9 8"/><path class="green" d="M196 61V22h85m-9-8 9 8-9 8"/></svg><div class="rules"><div class="rule"><span class="rule-number">1</span><div><strong>Follow the arrowhead.</strong><p>Tap anywhere on a path. It leaves in the direction its arrowhead points.</p></div></div><div class="rule"><span class="rule-number">2</span><div><strong>Make sure the way is clear.</strong><p>Look straight ahead of the head. Another arrow in that line will block it and cost one heart.</p></div></div><div class="rule"><span class="rule-number">3</span><div><strong>${level.mode==='golden'?'Free the golden arrow.':level.mode==='keys'?'Find the key. Open the lock.':'Set every arrow free.'}</strong><p>${level.mode==='golden'?'Only the gold arrow has to escape. Other arrows can stay on the board.':level.mode==='keys'?'Release the arrow with the key symbol to unlock the padlock arrow. Then clear the whole board. Tapping the closed lock does not cost a heart.':'Clear the whole board to unlock the next puzzle.'} You have three hearts and three hints per attempt.</p></div></div></div><p style="font-size:11px">Pinch or use + / − to zoom, then drag to explore. With a keyboard, Tab to an arrow and press Enter. H: hint · U: undo · R: restart.</p><button class="primary" id="gotIt">${view==='home'?'Back to Home':'Back to the puzzle →'}</button><button class="secondary" id="guidedPractice">Start guided Level 1</button>`);$('gotIt').onclick=closeModal;$('guidedPractice').onclick=()=>{closeModal();profile.guideSteps=0;if(view==='home')startFromHome(1,true);else loadLevel(1,true);};}
const SETTING_ICONS={
 sound:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4V5"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.8 5.8a9 9 0 0 1 0 12.4"/></svg>',
 haptic:'<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="4" width="10" height="16" rx="2.5"/><path d="M3.5 9v6M20.5 9v6M11 17h2"/></svg>',
 dark:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z"/></svg>',
 dots:'<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="7" cy="7" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="7" r="1.6" fill="currentColor" stroke="none"/><circle cx="17" cy="7" r="1.6" fill="currentColor" stroke="none"/><circle cx="7" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="17" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="7" cy="17" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="17" r="1.6" fill="currentColor" stroke="none"/><circle cx="17" cy="17" r="1.6" fill="currentColor" stroke="none"/></svg>',
 challenge:'<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.8 1.8M9 2h6M12 2v3"/></svg>',
 showTimer:'<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>'
};
function isInstalledApp(){return['standalone','fullscreen','minimal-ui'].some(mode=>window.matchMedia(`(display-mode: ${mode})`).matches)||navigator.standalone===true||document.referrer.startsWith('android-app://');}
const COIN_SVG='<svg class="coin-ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5.6"/><path d="M12 9v6M10.2 10.6h2.6a1.1 1.1 0 0 1 0 2.2h-2a1.1 1.1 0 0 0 0 2.2h2.8"/></svg>';
function skinPreviewSvg(id){
 return `<svg class="skin-preview-svg preview-${id}" viewBox="0 0 120 66" aria-hidden="true">
  <path class="sp-line" d="M16 48V24h42v20h40"/>
  <polygon class="sp-head" points="104,44 92,35 92,53"/>
 </svg>`;
}
function showSkins(){
 const w=walletState||{coins:0,ownedSkins:['classic'],equippedSkin:'classic'};
 openModal('skins',`<div class="skins-sheet">
  <div class="skins-head">
   <div><span class="eyebrow">ARROW COLLECTION</span><h2 id="modalTitle">Skins</h2></div>
   <span class="skins-balance-pill" aria-label="${w.coins} coins">${COIN_SVG}<strong>${w.coins}</strong></span>
  </div>
  <div class="skins-grid">
   ${SKIN_DEFS.map(s=>{
    const owned=w.ownedSkins.includes(s.id);
    const equipped=w.equippedSkin===s.id;
    const canAfford=w.coins>=s.price;
    const btnLabel=equipped?'Equipped':owned?'Equip':`Buy · ${s.price}`;
    return `<div class="skin-card skin-${s.id}${equipped?' is-equipped':''}${owned?' is-owned':''}">
     <div class="skin-preview-box">${skinPreviewSvg(s.id)}</div>
     <div class="skin-meta"><strong>${s.name}</strong><small>${s.price===0?'Free':owned?'Owned':`${s.price} coins`}</small></div>
     <button type="button" class="skin-action-btn${equipped?' is-equipped':owned?' is-equip':canAfford?' is-buy':' is-locked'}" data-skin-action="${s.id}" ${equipped?'disabled':''}>${btnLabel}</button>
    </div>`;
   }).join('')}
  </div>
  <p class="skins-note">Changes arrow appearance only. Color Order keeps its rule colors.</p>
  <button class="primary settings-done-btn" id="skinsDone">Back to Home</button>
 </div>`);
 $('skinsDone').onclick=closeModal;
 document.querySelectorAll('[data-skin-action]').forEach(btn=>{
  btn.onclick=()=>{
   const id=btn.dataset.skinAction;
   if(walletState.ownedSkins.includes(id)){
    const res=equipSkin(walletState,id);
    if(res.ok){walletState=res.wallet;writeWallet(localStorage,walletState);applySkin();tone('escape');showToast(`${SKIN_DEFS.find(x=>x.id===id)?.name||'Skin'} equipped`,'ok');showSkins();}
    return;
   }
   const res=buySkin(walletState,id);
   if(!res.ok){
    showToast(`Need ${res.needed} more coins`,'info');
    return;
   }
   walletState=res.wallet;writeWallet(localStorage,walletState);applySkin();homeUI?.render(0);tone('win');
   showToast(`${SKIN_DEFS.find(x=>x.id===id)?.name||'Skin'} unlocked & equipped`,'badge');
   showSkins();
  };
 });
}
function showAchievements(){
 const badges=getBadgeSnapshot(achievementsState||{});
 const earned=badges.filter(b=>b.isUnlocked).length;
 openModal('achievements',`<div class="achievements-sheet">
  <div class="settings-sheet-head"><span class="eyebrow">GOLD BADGES · ${earned} / ${badges.length}</span><h2 id="modalTitle">Achievements</h2></div>
  <div class="badge-list">
   ${badges.map(b=>`<div class="badge-card ${b.isUnlocked?'is-unlocked':'is-locked'}">
    <span class="badge-medal" aria-hidden="true">${b.icon}</span>
    <div class="badge-copy">
     <div class="badge-title-row"><strong>${b.title}</strong><span class="badge-state">${b.isUnlocked?'Earned':'Locked'}</span></div>
     <p>${b.desc}</p>
     <div class="badge-progress-wrap">
      <div class="badge-progress-track" role="progressbar" aria-valuenow="${b.pct}" aria-valuemin="0" aria-valuemax="100"><i style="width:${b.pct}%"></i></div>
      <span class="badge-progress-label">${b.label}</span>
     </div>
    </div>
   </div>`).join('')}
  </div>
  <button class="primary settings-done-btn" id="badgesDone">${view==='home'?'Back to Home':'Done'}</button>
 </div>`);
 $('badgesDone').onclick=closeModal;
}
function showSettings(){const showInstall=!isInstalledApp();openModal('settings',`<div class="settings-sheet-head"><h2 id="modalTitle">Settings</h2></div><div class="settings-scroll"><div class="settings-list">${[['sound','Gentle sounds','A little note for each escape.'],['haptic','Vibration','A soft tap on supported devices.'],['dark','Dark mode','For your evening puzzles.'],['dots','Guide dots','A subtle grid to help trace each path.'],['showTimer','Show timer','Display the quiet clock under the title.'],['challenge','Timer challenge','A countdown, starting on your next attempt.']].map(([id,label,sub])=>`<div class="setting-row setting-card"><span class="setting-icon icon-${id}" aria-hidden="true">${SETTING_ICONS[id]}</span><label for="set-${id}">${label}<small>${sub}</small></label><input id="set-${id}" class="switch" type="checkbox" ${profile.settings[id]!==false&&id==='showTimer'||profile.settings[id]?'checked':''} data-setting="${id}"></div>`).join('')}</div><div class="settings-meta"><p>${levels.length} puzzles · No ads · No account needed<br>Progress is saved on this device. Clearing browser data removes it.${saveAvailable?'':'<br><span class="save-warning">Saving is unavailable in this browser session.</span>'}</p>${showInstall?'<button type="button" class="text-link install-settings-link" id="settingsInstallLink">Install Android app</button>':''}</div></div><div class="settings-sheet-foot"><button class="primary settings-done-btn" id="settingsDone">${view==='home'?'Back to Home':'Back to the puzzle'}</button></div>`);document.querySelectorAll('[data-setting]').forEach(n=>n.onchange=()=>{for(const[mode,campaign]of Object.entries(campaigns)){campaign.profile.settings[n.dataset.setting]=n.checked;try{writeCampaign(localStorage,mode,campaign.profile);}catch{saveAvailable=false;}}applySettings();save();if(n.dataset.setting==='sound')tone('escape');});if(showInstall&&$('settingsInstallLink'))$('settingsInstallLink').onclick=()=>$('installGameLink')?.click();$('settingsDone').onclick=closeModal;}
function showRestart(){if(view!=='game'||busy)return;if(!run.removed.length&&!run.mistakes){loadLevel(run.level,true);return;}openModal('restart',`<span class="eyebrow">A NEW PERSPECTIVE</span><h2 id="modalTitle">Start this puzzle over?</h2><p>Your arrows, hearts and hints will reset. ${isDaily?'Your streak stays saved.':'Completed levels and stars stay saved.'}</p><button class="primary" id="confirmRestart">${isDaily?`Restart ${formatDailyDate(dailyDate)}`:`Restart level ${run.level}`}</button><button class="secondary" id="cancelRestart">Keep going</button>`);$('confirmRestart').onclick=()=>{closeModal();loadLevel(run.level,true);};$('cancelRestart').onclick=closeModal;}
function beginBoardGesture(){clearTimeout(gestureResetTimer);$('boardWrapper').classList.add('is-transforming');}
function endBoardGesture(delay=0){clearTimeout(gestureResetTimer);const done=()=>{gestureResetTimer=0;$('boardWrapper').classList.remove('is-transforming');transformBoard(true);};if(delay>0)gestureResetTimer=setTimeout(done,delay);else done();}
function applyBoardTransform(){transformRaf=0;$('boardWrapper').style.transform=`translate3d(${pan.x}px,${pan.y}px,0) scale(${scale})`;if($('zoomReset'))$('zoomReset').textContent=`${Math.round(scale*100)}%`;if($('zoomOut'))$('zoomOut').disabled=scale<=1;if($('zoomIn'))$('zoomIn').disabled=scale>=2.5;}
function transformBoard(immediate=false){if(immediate){if(transformRaf){cancelAnimationFrame(transformRaf);transformRaf=0;}applyBoardTransform();return;}if(!transformRaf)transformRaf=requestAnimationFrame(applyBoardTransform);}
function resetZoom(){scale=1;pan={x:0,y:0};endBoardGesture(0);}
function zoom(delta){interaction();beginBoardGesture();scale=Math.min(2.5,Math.max(1,Math.round((scale+delta)*100)/100));if(scale===1)pan={x:0,y:0};clampPan();transformBoard();endBoardGesture(180);}
function clampPan(){const limit=$('boardWrapper').offsetWidth*(scale-1)/2;pan.x=Math.min(limit,Math.max(-limit,pan.x));pan.y=Math.min(limit,Math.max(-limit,pan.y));}
function nearestArrow(event){
 const matrix=$('board').getScreenCTM();if(!matrix)return null;const point=$('board').createSVGPoint();point.x=event.clientX;point.y=event.clientY;const p=point.matrixTransform(matrix.inverse());let best=null,distance=16/Math.max(.1,Math.hypot(matrix.a,matrix.b));
 for(const[id,entry]of elements){if(entry.g.classList.contains('departing'))continue;for(let i=1;i<entry.points.length;i++){const a=entry.points[i-1],b=entry.points[i],dx=b[0]-a[0],dy=b[1]-a[1],t=Math.max(0,Math.min(1,((p.x-a[0])*dx+(p.y-a[1])*dy)/(dx*dx+dy*dy))),d=Math.hypot(p.x-a[0]-dx*t,p.y-a[1]-dy*t);if(d<distance){distance=d;best=id;}}}return best;
}
function setupPointers(){const pointers=new Map();let gesture=null,lastEmptyTap={time:0,x:0,y:0};const stage=$('stage'); stage.addEventListener('pointerdown',e=>{if(e.button!==0)return;lastTapPoint={x:e.clientX,y:e.clientY};interaction();stage.setPointerCapture(e.pointerId);pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});if(pointers.size===1)gesture={start:{x:e.clientX,y:e.clientY},pan:{...pan},arrow:(isDaily||selectedMode==='adventure')?nearestArrow(e):e.target.closest('[data-arrow]')?.dataset.arrow,moved:false,pinched:false};else if(pointers.size===2){const a=[...pointers.values()];lastEmptyTap={time:0,x:0,y:0};beginBoardGesture();gesture={...gesture,distance:Math.hypot(a[0].x-a[1].x,a[0].y-a[1].y),scale,pinched:true,moved:true};}});
 stage.addEventListener('pointermove',e=>{if(!pointers.has(e.pointerId)||!gesture)return;pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});if(pointers.size===2){const a=[...pointers.values()],dist=Math.hypot(a[0].x-a[1].x,a[0].y-a[1].y);scale=Math.min(2.5,Math.max(1,gesture.scale*dist/Math.max(gesture.distance,1)));clampPan();transformBoard();}else if(!gesture.pinched){const dx=e.clientX-gesture.start.x,dy=e.clientY-gesture.start.y;if(Math.hypot(dx,dy)>7)gesture.moved=true;if(gesture.moved&&scale>1){beginBoardGesture();pan={x:gesture.pan.x+dx,y:gesture.pan.y+dy};clampPan();transformBoard();}}});
 stage.addEventListener('pointerup',e=>{if(!pointers.has(e.pointerId))return;pointers.delete(e.pointerId);if(!pointers.size){const wasTransform=gesture&&(gesture.pinched||(gesture.moved&&scale>1));if(gesture&&!gesture.moved&&!gesture.pinched){if(gesture.arrow){lastEmptyTap={time:0,x:0,y:0};attempt(gesture.arrow);}else{const now=performance.now();if(now-lastEmptyTap.time<320&&Math.hypot(e.clientX-lastEmptyTap.x,e.clientY-lastEmptyTap.y)<36){resetZoom();lastEmptyTap={time:0,x:0,y:0};}else lastEmptyTap={time:now,x:e.clientX,y:e.clientY};}}if(wasTransform)endBoardGesture(0);gesture=null;}});const cancel=e=>{pointers.delete(e.pointerId);if(gesture)gesture.moved=true;if(!pointers.size){endBoardGesture(0);gesture=null;}};stage.addEventListener('pointercancel',cancel);stage.addEventListener('lostpointercapture',cancel);stage.addEventListener('wheel',e=>{e.preventDefault();zoom(e.deltaY<0?.12:-.12);},{passive:false});
}
function mechanicMarker(kind,point){
 const g=svgNode('g',{class:`mechanic-marker ${kind}`,'aria-hidden':'true','pointer-events':'none',transform:`translate(${point})`}),inner=svgNode('g',{class:'marker-content'});
 inner.append(svgNode('circle',{r:13,class:'marker-disc'}));
 if(kind==='gold')inner.append(svgNode('path',{d:'M0-8 2.3-2.7 8-2.5 3.6 1.4 4.8 7.5 0 4.2-4.8 7.5-3.6 1.4-8-2.5-2.3-2.7Z',class:'marker-star'}));
 if(kind==='key'){inner.append(svgNode('circle',{cx:-3,cy:-3,r:3.5,class:'marker-line'}));inner.append(svgNode('path',{d:'m0 0 7 7m-3-3 3-3m-1 5 2-2',class:'marker-line'}));}
 if(kind==='lock'||kind==='open'){inner.append(svgNode('rect',{x:-5.5,y:-1,width:11,height:9,rx:2,class:'marker-line'}));inner.append(svgNode('path',{d:kind==='open'?'M-3.5-1v-4a3.5 3.5 0 0 1 7 0':'M-3.5-1v-4a3.5 3.5 0 0 1 7 0v4',class:'marker-line'}));}
 g.append(inner);return g;
}
function syncMechanics(celebrateUnlock=false,previousColor=null,previousRemoved=null){
 $('objective')?.classList.remove('adventure-objective');
 if(isDaily){if($('objective'))$('objective').hidden=true;if($('remainingLabel'))$('remainingLabel').textContent='REMAINING';return;}
 if(selectedMode==='adventure'){syncAdventureMechanics(previousRemoved);return;}
 if(level.mode==='color'){syncColorMechanics(previousColor);return;}
 const removed=new Set(run.removed),keys=level.mode==='keys',unlocked=keys&&removed.has(level.keyId);
 for(const[id,e]of elements){const gold=level.mode==='golden'&&id===level.goalId,key=keys&&id===level.keyId,lock=keys&&id===level.lockId,closed=isLocked(level,id,removed);
  e.g.classList.toggle('is-golden',gold);e.g.classList.toggle('has-key',key);e.g.classList.toggle('is-locked',closed);e.g.classList.toggle('is-unlocked',lock&&unlocked);e.g.setAttribute('aria-disabled',String(closed));
  e.g.setAttribute('aria-label',e.baseLabel+(gold?' Golden objective.':key?' Carries the key.':closed?' Locked. Release the key arrow first.':lock?' Unlocked path.':''));
  e.marker?.remove();e.marker=null;const kind=gold?'gold':key?'key':lock?(unlocked?'open':'lock'):null;if(kind){e.marker=mechanicMarker(kind,e.points[0]);e.g.append(e.marker);if(lock&&unlocked&&celebrateUnlock)e.marker.classList.add('unlock-pop');}
 }
 updateObjective();
 if(celebrateUnlock){tone('unlock');vibrate([12,25,18]);const lock=level.arrows.find(a=>a.id===level.lockId);say(lock&&!blockers(lock,level.arrows,removed).length?'The lock is open! Its arrow is ready to escape.':'The lock is open! Now clear the remaining paths.');}
}
function updateObjective(){
 const obj=$('objective');if(!obj)return;
 obj.classList.remove('color-objective');
 const gold=level.mode==='golden',keys=level.mode==='keys';obj.hidden=!gold&&!keys;if($('remainingLabel'))$('remainingLabel').textContent=gold?'ON THE BOARD':'REMAINING';if(!gold&&!keys)return;
 const unlocked=keys&&run.removed.includes(level.keyId),lockGone=keys&&run.removed.includes(level.lockId);obj.classList.toggle('gold-objective',gold);const signature=`${level.uid}:${level.mode}:${run.outcome}:${unlocked}:${lockGone}`;if(obj.dataset.state===signature)return;obj.dataset.state=signature;
 obj.innerHTML=gold?`<span class="objective-symbol" aria-hidden="true">★</span><div><strong>${run.outcome==='won'?'Golden arrow escaped':'Free the golden arrow'}</strong><p>Open its path, then tap gold. Other arrows may stay.</p></div><span class="objective-tag">${level.mechanicIntro?'NEW GOAL':'GOLDEN'}</span>`:`<span class="objective-symbol" aria-hidden="true">${unlocked?'✓':'⚿'}</span><div><strong>${lockGone?'Now clear the board':unlocked?'Key found · lock open':'Find the key · open the lock'}</strong><p>${unlocked?'The padlock arrow is unlocked. Clear every arrow to win.':'Release the key arrow first. Then clear the whole board.'}</p></div><span class="objective-tag">${lockGone?'3 / 3':unlocked?'2 / 3':'1 / 3'}</span>`;
}
function lockedNotice(id){
 if(level.mode==='gates'){gateNotice(id);return;}
 if(level.mode==='ice'){iceNotice(id);return;}
 if(level.mode==='color'){say(`First clear all ${activeColor(level,new Set(run.removed))} arrows. No heart lost.`);const entry=elements.get(id);if(entry&&!motion.matches)entry.g.animate([{opacity:1},{opacity:.25},{opacity:1}],{duration:330});vibrate(9);return;}
 say('This arrow needs its key first. Look for the key symbol. No heart lost.');const e=elements.get(id);if(e?.marker&&!motion.matches)e.marker.querySelector('.marker-content').animate([{transform:'rotate(-12deg)'},{transform:'rotate(12deg)'},{transform:'rotate(-8deg)'},{transform:'rotate(0)'}],{duration:360});vibrate(9);
}

function unlockAudio(){if(!profile.settings.sound)return;try{audioContext??=new(window.AudioContext||window.webkitAudioContext)();if(audioContext.state==='suspended')audioContext.resume().catch(()=>{});}catch{}}
function interaction(){idleSeconds=0;$('hint').classList.remove('nudge');}
function animateIntro(){
 if(motion.matches||run.outcome!=='playing')return;let i=0;
 for(const{line,head}of elements.values()){const length=line.getTotalLength(),delay=Math.min(i++*26,450);introAnimations.push(line.animate([{strokeDasharray:`${length}`,strokeDashoffset:length},{strokeDasharray:`${length}`,strokeDashoffset:0}],{duration:480,delay,easing:'ease-out',fill:'backwards'}));introAnimations.push(head.animate([{opacity:0},{opacity:1}],{duration:200,delay:delay+330,fill:'backwards'}));}
}
function syncGuide(){
 $('guidance').replaceChildren();for(const{g}of elements.values())g.classList.remove('guided');const coach=$('coach');if(coach)coach.hidden=true;
 if(run.outcome!=='playing')return;
 if(!level.tutorial||profile.guideSteps>=2){if(level.shape&&coach){coach.hidden=false;coach.textContent=`${shapeSymbol(level.shape)} ${level.shape[0].toUpperCase()+level.shape.slice(1)} formation`;}return;}
 const a=getSafeArrow(level,run),entry=a&&elements.get(a.id);if(!entry)return;entry.g.classList.add('guided');const[x,y]=entry.points.at(-1);
 const ring=svgNode('circle',{cx:x,cy:y,r:24,class:'guide-ring'}),halo=svgNode('circle',{cx:x,cy:y,r:24,class:'guide-halo'});
 const cursor=svgNode('g',{transform:`translate(${x+8},${y+12})`,class:'guide-cursor'});cursor.append(svgNode('path',{d:'M8 34V8a5 5 0 0 1 10 0v15-6a4 4 0 0 1 8 0v7-4a4 4 0 0 1 8 0v7-3a4 4 0 0 1 8 0v15c0 10-6 16-15 16h-3c-6 0-9-3-12-8L1 34a4 4 0 0 1 6-5l6 6',class:'guide-hand'}));$('guidance').append(halo,ring,cursor);
 if(coach){coach.hidden=false;coach.textContent=`First steps · ${profile.guideSteps+1} / 2`;}say(profile.guideSteps===0?'Tap the glowing arrow. Its way out is clear.':'One more! Tap this clear arrow, then try on your own.');
}
function shapeSymbol(shape){return({heart:'♡',star:'☆',fish:'◁',tree:'♧'})[shape]||'';}
function positivePulse(a){if(motion.matches)return;const entry=elements.get(a.id);if(!entry)return;const[x,y]=entry.points.at(-1),n=svgNode('circle',{cx:x,cy:y,r:17,class:'positive-pulse',transform:`translate(${x} ${y})`});n.setAttribute('cx','0');n.setAttribute('cy','0');n.style.transformBox='fill-box';n.style.transformOrigin='center';if(level.mode==='color')n.style.stroke=`var(--color-${a.color})`;$('paths').prepend(n);const anim=n.animate([{opacity:.5,transform:`translate(${x}px,${y}px) scale(.75)`},{opacity:0,transform:`translate(${x}px,${y}px) scale(2.1)`}],{duration:430,easing:'ease-out',fill:'forwards'});anim.finished.catch(()=>{}).finally(()=>n.remove());}
function heartPop(index){
 if(motion.matches)return;const el=$('hearts').children[index];if(!el)return;el.animate([{fill:'var(--heart)',transform:'scale(1.25)'},{fill:'var(--heart)',transform:'scale(.2)',opacity:0},{fill:'var(--line)',transform:'scale(.88)',opacity:1}],{duration:480,easing:'ease-out'});
 const r=el.getBoundingClientRect();for(let i=0;i<8;i++){const n=document.createElement('i'),angle=i*Math.PI/4;n.className='heart-spark';n.style.left=`${r.left+r.width/2}px`;n.style.top=`${r.top+r.height/2}px`;document.body.append(n);n.animate([{transform:'translate(0,0) scale(1)',opacity:1},{transform:`translate(${Math.cos(angle)*25}px,${Math.sin(angle)*25}px) scale(.1)`,opacity:0}],{duration:520,fill:'forwards',easing:'ease-out'});setTimeout(()=>n.remove(),600);}
}

function syncScreenInert(){
 $('app').inert=view!=='game'||!!modalType;$('homeScreen').inert=view!=='home'||!!modalType||enteringHomeGame;
  if(view!=='game'||modalType)analytics.flushPlayTime();
}
function toggleSound(){const enabled=!profile.settings.sound;for(const[mode,campaign]of Object.entries(campaigns)){campaign.profile.settings.sound=enabled;try{writeCampaign(localStorage,mode,campaign.profile);}catch{saveAvailable=false;}}applySettings();save();tone('escape');}
function showHome(focus=true){
 if(!profile||!run)return;token++;cancelTravel();introAnimations.forEach(a=>a.cancel());introAnimations=[];busy=false;clearHighlight();resetCombo();
 if(run.outcome==='won')recordWin();save();
 if(isDaily){isDaily=false;({levels,profile}=campaigns[selectedMode]);}
 const nextOpen=firstUnclearedLevel(profile.results,levels.length);
 profile.unlocked=Math.max(profile.unlocked,nextOpen);
 if(!profile.run||profile.run.outcome!=='playing'||profile.results[profile.run.level]){profile.current=nextOpen;}
 level=levels[Math.min(levels.length,Math.max(1,profile.current))-1];
 run=profile.run?.level===profile.current?profile.run:newRun(profile.current,profile.settings.challenge);
 dailyDate=todayKey();dailyState=readDailyState(localStorage,dailyDate);
 dismissResult();view='home';$('app').hidden=true;$('homeScreen').hidden=false;syncScreenInert();document.title='Arrow Escape · A little focus. A clear way out.';
 const gained=pendingHomeStars;pendingHomeStars=0;homeUI?.render(gained);if(focus)$('homeStart').focus();
}
async function startDailyFromHome(){
 if(view!=='home'||enteringHomeGame||!profile)return;
 enteringHomeGame=true;syncScreenInert();unlockAudio();tone('escape');
 try{await homeUI.launch();}finally{
  enteringHomeGame=false;isDaily=true;view='game';$('homeScreen').hidden=true;$('app').hidden=false;syncScreenInert();
  dailyDate=todayKey();dailyState=readDailyState(localStorage,dailyDate);
  const doneToday=isCompletedToday(dailyState,dailyDate);
  loadDaily(doneToday,true);
 }
}
async function startFromHome(number=null,forceRestart=false){
 if(view!=='home'||enteringHomeGame||!profile)return;
 isDaily=false;
 const target=number??homeSnapshot(profile,levels.length).resumeLevel;
 profile.unlocked=Math.max(profile.unlocked,firstUnclearedLevel(profile.results,levels.length));
 if(!Number.isInteger(target)||target<1||target>profile.unlocked)return;
 enteringHomeGame=true;syncScreenInert();unlockAudio();tone('escape');
 try{await homeUI.launch();}finally{
  enteringHomeGame=false;view='game';$('homeScreen').hidden=true;$('app').hidden=false;syncScreenInert();
   analytics.gameStart(selectedMode);
   const restart=forceRestart||profile.run?.level!==target||profile.run?.outcome!=='playing';loadLevel(target,restart);
 }
}
function showFeature(kind){
 const gold=kind==='golden',target=gold?3:6,unlocked=profile.unlocked>=target,freshRules=run.level===target&&run.rules==='classic';
 openModal('feature',`<div class="feature-dialog"><span class="eyebrow">${unlocked?'READY TO EXPLORE':`DISCOVER AT LEVEL ${target}`}</span><h2 id="modalTitle">${gold?'A golden little goal.':'One key. A new way out.'}</h2><div class="feature-dialog-art ${gold?'gold':''}" aria-hidden="true">${gold?'★':'⚿'}</div><p>${gold?'Find the arrow marked with a gold star. Clear its path, then set it free. Only the golden arrow needs to escape.':'Find the arrow carrying a key. Release it to open the padlock arrow, then clear the board. A closed-lock tap will never cost a heart.'}${unlocked&&freshRules?'<br><br>This starts a fresh attempt with the new rules. Your earned stars stay saved.':''}</p><button class="primary" id="featurePlay">${unlocked?`Play Level ${target}`:'Keep exploring'} →</button><button class="secondary" id="featureBack">Back to Home</button></div>`);
 $('featurePlay').onclick=()=>{closeModal();startFromHome(unlocked?target:null,unlocked&&freshRules);};$('featureBack').onclick=closeModal;
}



const ADVENTURE_ICONS={classic:'↗',mirror:'⇄',ice:'❄',bomb:'◉',gates:'⇆'};
function adventureInstruction(){if(run.rules==='classic'&&['bomb','gates'].includes(levels[run.level-1].mode))return 'Your saved Grand Maze rules are preserved. Restart to try the new challenge.';if(level.mode==='bomb')return bombState(level,new Set(run.removed),currentBombCountdown(level,run)).defused?'Bomb defused. Now clear the rest of the maze.':`Each freed arrow lowers the fuse by 1. At 0, you lose 1 heart and it resets to ${level.bombMoves}.`;if(level.mode==='gates')return 'Release an S-marked switch to swap A/B gates. Clear open gates before the last switch.';return level.mode==='mirror'?'Tap either numbered arrow. Both partners must have a clear exit.':level.mode==='ice'?'Tap an ice shell to reveal its marked paths. Free them to crack the ice.':'';}
function maybeShowBombTutorial(){
 try{if(localStorage.getItem(BOMB_TUTORIAL_KEY)==='1')return;}catch{return;}
 showBombTutorial();
}
function showBombTutorial(){
 openModal('bomb-tutorial',`<div class="bomb-tut-sheet">
  <span class="eyebrow">NEW MECHANIC · ADVENTURE</span>
  <h2 id="modalTitle">Meet the Bomb Arrow</h2>
  <div class="bomb-tut-diagram" aria-hidden="true">
   <svg viewBox="0 0 300 96">
    <path d="M22 66H76V30h58" fill="none" stroke="#cb634b" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>
    <polygon points="142,30 129,21 129,39" fill="#cb634b"/>
    <circle cx="28" cy="66" r="15" fill="#343342" stroke="#ffe3c1" stroke-width="2"/>
    <path d="M33 52q2-9 9-6" fill="none" stroke="#cb634b" stroke-width="2" stroke-linecap="round"/>
    <text x="28" y="70.5" text-anchor="middle" font-size="12" font-weight="800" fill="#fff5df">3</text>
    <path d="M162 48h26m-7-7 7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" opacity=".5"/>
    <g transform="translate(206 18)">
     <rect x="0" y="0" width="76" height="60" rx="14" fill="var(--soft)" stroke="var(--line)"/>
     <text x="38" y="25" text-anchor="middle" font-size="14" font-weight="800" fill="#cb634b">2 → 1 → 0</text>
     <text x="38" y="45" text-anchor="middle" font-size="10.5" font-weight="600" fill="#d94e62">−1 ♥ &amp; Reset</text>
    </g>
   </svg>
  </div>
  <div class="rules bomb-tut-rules">
   <div class="rule"><span class="rule-number">1</span><div><strong>Watch the countdown</strong><p>The bomb arrow carries a number showing how many moves are left on its fuse.</p></div></div>
   <div class="rule"><span class="rule-number">2</span><div><strong>Every other arrow ticks −1</strong><p>Each time you free another arrow, the countdown drops by 1.</p></div></div>
   <div class="rule"><span class="rule-number">3</span><div><strong>Beat zero — or lose 1 heart</strong><p>Free the bomb arrow to defuse it. If it hits 0 first, you lose 1 heart and the fuse resets.</p></div></div>
  </div>
  <button class="primary" id="bombTutDone">Got it — let's play!</button>
 </div>`);
 const finish=()=>{try{localStorage.setItem(BOMB_TUTORIAL_KEY,'1');}catch{}closeModal();};
 $('bombTutDone').onclick=finish;
}
function pairBadge(point,label,kind='pair-badge'){
 const badge=svgNode('g',{class:kind,transform:`translate(${point})`,'pointer-events':'none','aria-hidden':'true'});badge.append(svgNode('circle',{r:10}));const text=svgNode('text',{x:0,y:3.3,'text-anchor':'middle'});text.textContent=label;badge.append(text);return badge;
}
function previewPair(id){
 if(level?.mode!=='mirror')return;for(const{g}of elements.values())g.classList.remove('pair-preview');$('pairLinks').replaceChildren();if(!id)return;
 const pair=moveGroup(level,id),entries=pair.map(key=>elements.get(key));if(entries.some(entry=>!entry))return;entries.forEach(entry=>entry.g.classList.add('pair-preview'));
 const a=entries[0].points[0],b=entries[1].points[0],link=svgNode('path',{d:`M${a} C360,${a[1]} 360,${b[1]} ${b}`,class:'mirror-link'});$('pairLinks').append(link);
 if(!motion.matches)link.animate([{opacity:0},{opacity:.65}],{duration:220,fill:'forwards'});
}
function syncAdventureMechanics(previousRemoved=null,previousCountdown=null){
 if(['bomb','gates'].includes(level.mode)){syncHazards(previousRemoved,previousCountdown);return;}
 const removed=new Set(run.removed),previous=previousRemoved&&new Set(previousRemoved);$('boardDecor').replaceChildren();$('pairLinks').replaceChildren();
 if(level.mode==='classic'){
  const objective=$('objective');
  if(objective){
   const showTip=run.level===1&&!profile.results[1]&&!removed.size&&run.outcome==='playing';
   objective.className='objective-panel';
   delete objective.dataset.state;
   objective.hidden=!showTip;
   objective.textContent=showTip?'Tap an arrow with a clear path.':'';
  }
  if($('gameFootnote'))$('gameFootnote').textContent='';
  return;
 }
 if(level.mode==='mirror'){
  $('boardDecor').append(svgNode('line',{x1:360,y1:38,x2:360,y2:682,class:'mirror-axis'}));
  for(const[x,label]of [[206,'TAP EITHER SIDE'],[514,'CHECK ITS PARTNER']]){const text=svgNode('text',{x,y:26,'text-anchor':'middle',class:'mirror-side-label'});text.textContent=label;$('boardDecor').append(text);}
 }
 for(const[id,entry]of elements){
  const a=level.arrows.find(arrow=>arrow.id===id);entry.marker?.remove();entry.marker=null;entry.frost?.remove();entry.frost=null;
  if(level.mode==='mirror'){
   const pairIndex=level.pairs.findIndex(pair=>pair.includes(id)),partner=moveGroup(level,id).find(key=>key!==id);entry.g.classList.add('mirror-arrow');entry.g.style.setProperty('--pair-hue',[259,185,320,30,220][pairIndex%5]);entry.marker=pairBadge(entry.points[0],pairIndex+1);entry.g.append(entry.marker);
   entry.g.setAttribute('aria-label',`${entry.baseLabel} Mirror pair ${pairIndex+1}, linked to Arrow ${Number(partner.slice(1))+1}. Both escape together; both exits must be clear.`);entry.g.setAttribute('aria-disabled','false');
  }
  if(level.mode==='ice'){
   const status=iceState(level,id,removed),frozen=status.remaining>0,key=level.arrows.some(other=>!removed.has(other.id)&&iceState(level,other.id,removed).remaining>0&&other.iceKeys?.includes(id));
   entry.g.classList.toggle('is-frozen',frozen);entry.g.classList.toggle('is-ice-key',key);entry.g.setAttribute('aria-disabled',String(frozen));
   entry.g.setAttribute('aria-label',`${entry.baseLabel}${frozen?` Frozen: ${status.remaining} marked path${status.remaining===1?'':'s'} still needed. Tap to reveal them; no heart lost.`:status.total?' Ice broken. Check the exit before release.':key?' Marked path: releasing this helps crack an ice shell.':''}`);
   if(frozen){
    const frost=svgNode('g',{class:'frost-layer','pointer-events':'none','aria-hidden':'true'});frost.append(svgNode('path',{d:pathD(entry.points),class:'frost-shell'}));frost.append(svgNode('path',{d:pathD(entry.points),class:'frost-shine'}));
    const point=entry.points[Math.floor(entry.points.length/2)];for(let i=0;i<status.cracks;i++)frost.append(svgNode('path',{d:`M${point[0]-8+i*8},${point[1]-10}l7 7-5 6 8 8m-8-8-6 2`,class:'frost-crack'}));
    entry.g.insertBefore(frost,entry.line);entry.frost=frost;entry.marker=pairBadge(entry.points[0],status.remaining,'ice-badge');entry.g.append(entry.marker);
   }else if(status.total||key){entry.marker=pairBadge(entry.points[0],status.total?'✓':'❄','ice-badge ice-key-badge');entry.g.append(entry.marker);}
   if(previous&&status.total){const old=iceState(level,id,previous);if(old.remaining>status.remaining){if(status.remaining===0){iceBurst(entry);tone('ice');say('Ice shattered! The arrow is free to move once its exit is clear.');}else{tone('ice');if(!motion.matches)entry.g.animate([{opacity:.5},{opacity:1}],{duration:380});say(`A new crack! ${status.remaining} marked path${status.remaining===1?'':'s'} left for this ice shell.`);}}}
  }
 }
 const obj=$('objective');
 if(obj){
  obj.hidden=false;obj.className='objective-panel adventure-objective';obj.dataset.state='adventure';
  const frozen=level.mode==='ice'?level.arrows.filter(a=>!removed.has(a.id)&&iceState(level,a.id,removed).remaining>0).length:0;
  obj.innerHTML=`<div class="adventure-objective-top"><span class="adventure-emblem ${level.mode}">${ADVENTURE_ICONS[level.mode]}</span><div><strong>${level.name}</strong><small>WORLD ${level.world} · ${level.worldName}</small></div><span class="adventure-difficulty">${level.mode==='ice'?`${frozen} frozen`:level.difficulty}</span></div><p id="adventureNote">${adventureInstruction()}</p><div class="adventure-sequence" aria-label="Repeating level order">${[['classic','Grand Maze'],['mirror','Mirror'],['ice','Ice Break']].map(([mode,label])=>`<span class="${mode===level.mode||(mode==='classic'&&['bomb','gates'].includes(level.mode))?'current':''}">${ADVENTURE_ICONS[mode]} ${label}</span>`).join('<i aria-hidden="true">→</i>')}</div>`;
 }
 if($('gameFootnote'))$('gameFootnote').textContent=`${level.difficulty} · ${levels.length} Adventure levels`;
}
function iceNotice(id){
 const status=iceState(level,id,new Set(run.removed));status.missing.forEach(key=>elements.get(key)?.g.classList.add('ice-trigger'));const entry=elements.get(id);if(entry&&!motion.matches)entry.g.animate([{transform:'translateX(-2px)'},{transform:'translateX(2px)'},{transform:'translateX(0)'}],{duration:260});
 const message=`Release the ${status.remaining} glowing marked path${status.remaining===1?'':'s'} to break this ice. No heart lost.`;say(message);if($('adventureNote'))$('adventureNote').textContent=message;vibrate(9);
}
function iceBurst(entry){
 if(motion.matches)return;const[x,y]=entry.points[Math.floor(entry.points.length/2)];
 for(let i=0;i<14;i++){const angle=i*Math.PI*2/14,shard=svgNode('path',{d:'M-4-5 5-2 2 6-5 2Z',class:'ice-shard',transform:`translate(${x},${y})`});$('paths').append(shard);
 const animation=shard.animate([{translate:'0px 0px',rotate:'0deg',opacity:1},{translate:`${Math.cos(angle)*48}px ${Math.sin(angle)*48+12}px`,rotate:`${i*37}deg`,opacity:0}],{duration:620,fill:'forwards',easing:'ease-out'});animation.finished.catch(()=>{}).finally(()=>shard.remove());}
}
function showAdventureHow(){
 openModal('adventure-how',`<span class="eyebrow">120 CHALLENGES. FIVE WAYS TO THINK.</span><h2 id="modalTitle">Your next escape.</h2><div class="adventure-help"><div><b>↗</b><strong>Grand Maze</strong><p>Long winding arrows from Level 1. Trace the head's straight exit. A blocked tap costs one heart.</p></div><div><b>⇄</b><strong>Mirror Arrows</strong><p>Match the numbered pair. Tap either arrow and both move in opposite directions. Both exits must be clear. One blocked pair costs one heart.</p></div><div><b>❄</b><strong>Ice Break</strong><p>Tap an ice shell to highlight its marked paths. Release two or three of them to crack the shell. Frozen taps do not cost hearts.</p></div><div><b>◉</b><strong>Bomb Arrow · from Level 13</strong><p>Each other arrow freed lowers the countdown by 1. Release the bomb before 0 — if it hits 0, you lose 1 heart and the countdown resets.</p></div><div><b>⇆</b><strong>Switch Gates · from Level 10</strong><p>S-marked arrows swap the open A/B gates. Closed-gate taps are harmless. Clear every open gate before releasing the last switch.</p></div></div><p>Levels repeat Maze challenge → Mirror → Ice, with Switch Gates from Level 10 and Bomb Arrow from Level 13. Undo restores a whole mirror pair or rebuilds the ice. Your other games keep separate progress.</p><p class="adventure-help-controls">Pinch or use + / − to inspect a crowded board. Three hints per attempt show a legal move. H: hint · U: undo · R: restart.</p><button class="primary" id="adventureGotIt">${view==='home'?'Back to Home':'Back to the puzzle'}</button>`);$('adventureGotIt').onclick=closeModal;
}


function bombMarker(point,count){
 const marker=svgNode('g',{class:'bomb-marker',transform:`translate(${point})`,'aria-hidden':'true','pointer-events':'none'});
 marker.append(svgNode('circle',{r:15,class:'bomb-disc'}));marker.append(svgNode('path',{d:'M5-14q2-12 11-8m-1-5 1-5m4 10 5-1m-6-2 4-4',class:'bomb-fuse'}));const text=svgNode('text',{x:0,y:4,'text-anchor':'middle'});text.textContent=count;marker.append(text);return marker;
}
function gateMarker(point,group,open,previousOpen=null){
 const marker=svgNode('g',{class:`gate-marker ${open?'open':'closed'}`,transform:`translate(${point})`,'aria-hidden':'true','pointer-events':'none'});
 marker.append(svgNode('rect',{x:-16,y:-13,width:32,height:27,rx:6,class:'gate-frame'}));
 const left=svgNode('rect',{x:-10,y:-8,width:10,height:17,rx:1,class:'gate-door door-left'}),right=svgNode('rect',{x:0,y:-8,width:10,height:17,rx:1,class:'gate-door door-right'});marker.append(left,right);
 const text=svgNode('text',{x:0,y:4,'text-anchor':'middle'});text.textContent=group;marker.append(text);
 if(previousOpen!==null&&previousOpen!==open&&!motion.matches){for(const[door,sign]of [[left,-1],[right,1]])door.animate([{transform:`translateX(${previousOpen?sign*9:0}px)`},{transform:`translateX(${open?sign*9:0}px)`}],{duration:480,easing:'cubic-bezier(.2,.8,.2,1)'});}
 return marker;
}
function syncHazards(previousRemoved=null,previousCountdown=null){
 const removed=new Set(run.removed),previous=previousRemoved&&new Set(previousRemoved),bomb=bombState(level,removed,currentBombCountdown(level,run)),gate=gateState(level,removed),oldGate=previous&&gateState(level,previous),swapped=level.mode==='gates'&&oldGate&&oldGate.phase!==gate.phase;
 $('boardDecor').replaceChildren();$('pairLinks').replaceChildren();
 for(const[id,entry]of elements){
  entry.marker?.remove();entry.marker=null;const isBomb=level.mode==='bomb'&&id===level.bombId,gateData=level.mode==='gates'?level.gates.find(g=>g.id===id):null,isSwitch=level.mode==='gates'&&level.switchIds.includes(id),closed=!!gateData&&gateData.group!==gate.phase;
  entry.g.classList.toggle('is-bomb',isBomb);entry.g.classList.toggle('bomb-critical',isBomb&&bomb.remaining<=2&&!bomb.defused);entry.g.classList.toggle('is-switch',isSwitch);entry.g.classList.toggle('gate-path',!!gateData);entry.g.classList.toggle('gate-closed',closed);entry.g.classList.toggle('gate-open',!!gateData&&!closed);entry.g.classList.toggle('last-switch',isSwitch&&gate.switchesLeft===1);entry.g.setAttribute('aria-disabled',String(closed));
  entry.g.setAttribute('aria-label',entry.baseLabel+(isBomb?` Bomb arrow. ${bomb.remaining} successful move${bomb.remaining===1?'':'s'} left to defuse.`:gateData?` Gate ${gateData.group}, ${closed?'closed. Release a switch to swap the gates. Closed taps cost no heart.':'open.'}`:isSwitch?` Switch S${level.switchIds.indexOf(id)+1}. Swaps A and B. ${gate.switchesLeft===1?'Last switch: clear every open gate first.':''}`:''));
  if(isBomb)entry.marker=bombMarker(entry.points[0],bomb.remaining);
  if(gateData)entry.marker=gateMarker(entry.points[0],gateData.group,!closed,oldGate?oldGate.phase===gateData.group:null);
  if(isSwitch)entry.marker=pairBadge(entry.points[0],`S${level.switchIds.indexOf(id)+1}`,'switch-badge');
  if(entry.marker)entry.g.append(entry.marker);
 }
 const obj=$('objective');
 if(obj){
  obj.hidden=false;obj.className=`objective-panel adventure-objective hazard-objective ${level.mode}-objective`;
  const sequence=[['classic',level.mode==='bomb'?'Bomb':'Gates'],['mirror','Mirror'],['ice','Ice Break']].map(([mode,label],i)=>`<span class="${i===0?'current':''}">${i===0?ADVENTURE_ICONS[level.mode]:ADVENTURE_ICONS[mode]} ${label}</span>`).join('<i aria-hidden="true">→</i>');
  const header=`<div class="adventure-objective-top"><span class="adventure-emblem ${level.mode}">${ADVENTURE_ICONS[level.mode]}</span><div><strong>${level.name}</strong><small>WORLD ${level.world} · ${level.worldName}</small></div><span class="adventure-difficulty">${level.mechanicIntro?'NEW CHALLENGE':level.difficulty}</span></div>`;
  if(level.mode==='bomb'){
   obj.innerHTML=header+`<div class="bomb-status ${bomb.defused?'defused':bomb.remaining<=2?'urgent':''}"><div><strong>${bomb.defused?'A CLEAR WAY FORWARD':'DEFUSE THE MARKED ARROW'}</strong><p id="adventureNote">${adventureInstruction()}</p></div><div id="bombCounter" class="bomb-counter" role="status" aria-label="${bomb.defused?'Bomb defused':`${bomb.remaining} successful move${bomb.remaining===1?'':'s'} left`}"><b>${bomb.defused?'✓':bomb.remaining}</b><span>${bomb.defused?'DEFUSED':'MOVES LEFT'}</span></div></div><div class="adventure-sequence">${sequence}</div>`;
  }else{
   obj.innerHTML=header+`<div class="gate-status" aria-label="Gate states">${['A','B'].map(group=>{const left=level.gates.filter(g=>g.group===group&&!removed.has(g.id)).length,open=group===gate.phase;return `<div class="gate-card ${open?'open':'closed'}" aria-label="Gate ${group}, ${open?'open':'closed'}, ${left} paths remaining"><b>${group}</b><span><strong>${left===0?'CLEARED':open?'OPEN':'CLOSED'}</strong><small>${left} path${left===1?'':'s'} left</small></span><i aria-hidden="true">${open?'↗':'⌑'}</i></div>`;}).join('<span class="gate-swap-symbol" aria-hidden="true">⇄</span>')}</div><div class="switch-count"><span>${gate.switchesLeft} switch${gate.switchesLeft===1?'':'es'} left</span><span>${gate.switchesLeft===1?'Clear open gates before the last switch.':'S-marked arrows swap A and B.'}</span></div><p id="adventureNote" class="gate-note">Closed-gate taps cost no heart. Check each arrow\'s exit too.</p><div class="adventure-sequence">${sequence}</div>`;
  }
 }
 if(level.mode==='bomb'&&previous){
  const old=bombState(level,previous,previousCountdown);
  if(!old.defused&&bomb.defused){tone('defuse');hazardBurst(project(level.arrows.find(a=>a.id===level.bombId).points[0]),'var(--defuse)');say('Bomb defused! Now clear the rest of the maze at your own pace.');}
  else if(old.remaining!==bomb.remaining&&!motion.matches){$('bombCounter')?.animate([{transform:'scale(1.2)'},{transform:'scale(1)'}],{duration:300});}
 }else if(swapped){
  tone('gate');vibrate([10,25,10]);say(`Gate ${gate.phase} is open. ${gate.switchesLeft===1?'Clear the open gates before your last switch.':'Both gate groups have swapped.'}`);
  if(!motion.matches){$('stage').classList.remove('gates-swapped');void $('stage').offsetWidth;$('stage').classList.add('gates-swapped');document.querySelectorAll('.gate-card').forEach(card=>card.animate([{opacity:.5,transform:'translateY(4px)'},{opacity:1,transform:'translateY(0)'}],{duration:400}));}
 }
 if($('gameFootnote'))$('gameFootnote').textContent=`${level.difficulty} · ${levels.length} Adventure levels`;
}
function gateNotice(id,last=false){
 const removed=new Set(run.removed),state=gateState(level,removed),ids=last?state.open:level.switchIds.filter(key=>!removed.has(key));ids.forEach(key=>elements.get(key)?.g.classList.add(last?'gate-needed':'switch-hint'));
 const message=last?'Clear the glowing open gates before your last switch. No heart lost.':`Gate ${level.gates.find(g=>g.id===id)?.group||''} is closed. Release an S-marked switch to swap A/B. No heart lost.`;say(message);if($('adventureNote'))$('adventureNote').textContent=message;vibrate(9);
}
function hazardBurst(point,color){
 if(motion.matches)return;const[x,y]=point,ring=svgNode('circle',{cx:0,cy:0,r:14,class:'hazard-ring',stroke:color});ring.style.transformOrigin='center';ring.style.transformBox='fill-box';$('paths').append(ring);const pulse=ring.animate([{transform:`translate(${x}px,${y}px) scale(1)`,opacity:.75},{transform:`translate(${x}px,${y}px) scale(6.8)`,opacity:0}],{duration:650,easing:'ease-out',fill:'forwards'});pulse.finished.catch(()=>{}).finally(()=>ring.remove());
 for(let i=0;i<16;i++){const angle=i*Math.PI/8,particle=svgNode('circle',{cx:x,cy:y,r:2.5,fill:color,class:'hazard-particle'});$('paths').append(particle);const a=particle.animate([{translate:'0 0',opacity:1},{translate:`${Math.cos(angle)*75}px ${Math.sin(angle)*75}px`,opacity:0}],{duration:600,fill:'forwards',easing:'ease-out'});a.finished.catch(()=>{}).finally(()=>particle.remove());}
}
async function animateBombExplosion(){
 tone('boom');vibrate([45,25,65]);hazardBurst(project(level.arrows.find(a=>a.id===level.bombId).points[0]),'var(--bomb)');if(motion.matches)return;
 const animation=$('stage').animate([{transform:'translateX(0)',backgroundColor:'#ed765522'},{transform:'translateX(-5px)',offset:.2},{transform:'translateX(5px)',offset:.35},{transform:'translateX(-3px)',offset:.55},{transform:'translateX(0)',backgroundColor:'transparent'}],{duration:620});try{await animation.finished;}catch{}
}

const COLOR_LABELS={blue:'BLUE',yellow:'YELLOW',red:'RED'};
function colorInstruction(){const color=activeColor(level,new Set(run.removed));return color?`Clear all ${color} arrows first.`:'All three colors, set free!';}
function syncColorMechanics(previousColor=null){
 const removed=new Set(run.removed),current=activeColor(level,removed),phaseChanged=!!previousColor&&current&&current!==previousColor;
 $('app').style.setProperty('--active-color',`var(--color-${current||'blue'})`);
 for(const[id,entry]of elements){
  const arrow=level.arrows.find(a=>a.id===id),locked=isLocked(level,id,removed);entry.g.classList.add('color-arrow',`color-${arrow.color}`);entry.g.classList.toggle('phase-locked',locked);entry.g.classList.toggle('phase-active',!locked);entry.g.setAttribute('aria-disabled',String(locked));
  entry.g.setAttribute('aria-label',`${entry.baseLabel} ${COLOR_LABELS[arrow.color]} phase. ${locked?`Locked. Finish earlier color phases first; ${current} is current. No heart lost on a locked tap.`:'Current color. Check the exit before releasing.'}`);
  entry.marker?.remove();const badge=svgNode('g',{class:'color-letter',transform:`translate(${entry.points[0]})`,'aria-hidden':'true','pointer-events':'none'});badge.append(svgNode('circle',{r:10}));const letter=svgNode('text',{x:0,y:3.2,'text-anchor':'middle'});letter.textContent=arrow.color[0].toUpperCase();badge.append(letter);entry.marker=badge;entry.g.append(badge);
 }
 updateColorObjective();
 if(phaseChanged){say(`${COLOR_LABELS[previousColor]} complete · ${COLOR_LABELS[current]} unlocked! ${colorInstruction()}`);tone('unlock');vibrate([12,25,18]);const chip=$('objective')?.querySelector('.color-phase.current');if(chip&&!motion.matches){chip.animate([{transform:'scale(.85)',filter:'brightness(1.4)'},{transform:'scale(1.1)'},{transform:'scale(1)'}],{duration:620});const pop=document.createElement('span');pop.className='phase-unlock-icon';pop.setAttribute('aria-hidden','true');pop.innerHTML=lockSVG().replace('M6 9V6a4 4 0 0 1 8 0v3','M6 9V6a4 4 0 0 1 8 0');chip.append(pop);const animation=pop.animate([{opacity:0,transform:'translateY(6px) scale(.5)'},{opacity:1,transform:'translateY(-15px) scale(1.5)',offset:.4},{opacity:0,transform:'translateY(-35px) scale(1)'}],{duration:1000,fill:'forwards'});animation.finished.catch(()=>{}).finally(()=>pop.remove());}if(!motion.matches){$('stage').classList.remove('color-unlock-flash');void $('stage').offsetWidth;$('stage').classList.add('color-unlock-flash');}}
}
function updateColorObjective(){
 const obj=$('objective');if(!obj)return;
 const removed=new Set(run.removed),current=activeColor(level,removed);obj.hidden=false;obj.classList.remove('gold-objective');obj.classList.add('color-objective');obj.dataset.state='color';if($('remainingLabel'))$('remainingLabel').textContent='REMAINING';
 obj.innerHTML=`<div class="color-order-heading"><strong>COLOR ORDER</strong><span>BLUE → YELLOW → RED</span></div><div class="color-phase-row">${COLOR_ORDER.map((color,i)=>{const left=level.arrows.filter(a=>a.color===color&&!removed.has(a.id)).length,done=left===0,active=color===current;return `<div class="color-phase ${color} ${done?'done':active?'current':'locked'}" aria-label="${COLOR_LABELS[color]}, ${done?'complete':active?'current color':'locked'}, ${left} arrows remaining"><b>${done?'✓':i+1}</b><strong>${COLOR_LABELS[color]}</strong><span>${done?'✓':active?left:lockSVG()}</span></div>`;}).join('<i aria-hidden="true">›</i>')}</div><p>${current?`Clear all ${current} arrows first.`:'All three colors complete!'}<small>${current?(current==='red'?'Clear every red arrow to finish this puzzle.':`Clear every ${current} arrow to open the next color.`):'Every color is free.'}</small></p>`;
}
function lockSVG(){return '<svg viewBox="0 0 20 22" aria-hidden="true"><rect x="4" y="9" width="12" height="11" rx="2"/><path d="M6 9V6a4 4 0 0 1 8 0v3"/></svg>';}
function showColorHow(){
 openModal('color-how',`<span class="eyebrow">A DIFFERENT WAY TO ESCAPE</span><h2 id="modalTitle">One color at a time.</h2><div class="color-help-order"><span>1 BLUE</span> → <span>2 YELLOW</span> → <span>3 RED</span></div><div class="rules"><div class="rule"><span class="rule-number">1</span><div><strong>Start with blue.</strong><p>Only the current color can leave. Clear every blue arrow to unlock yellow, then clear yellow to unlock red.</p></div></div><div class="rule"><span class="rule-number">2</span><div><strong>Check the whole exit.</strong><p>Every arrow on the board can block an exit, including locked colors. A blocked current-color tap costs a heart. Tapping a future color is harmless.</p></div></div><div class="rule"><span class="rule-number">3</span><div><strong>Look for the letter.</strong><p>B, Y and R labels and numbered phases identify each color. Undo across a color boundary correctly locks the later phase again.</p></div></div></div><p>Your Original Game has its own levels, stars and saved attempt.</p><button class="primary" id="colorGotIt">${view==='home'?'Back to Home':'Back to the puzzle'}</button><button class="secondary" id="colorPractice">Practice Color Level 1</button>`);
 $('colorGotIt').onclick=closeModal;$('colorPractice').onclick=()=>{closeModal();profile.guideSteps=0;if(view==='home')startFromHome(1,true);else loadLevel(1,true);};
}
function selectMode(mode){
 if(view!=='home'||modalType||enteringHomeGame||!campaigns[mode]||mode===selectedMode)return;
 if(!isDaily)save();pendingHomeStars=0;homeUI.clearEffects();selectedMode=mode;({levels,profile}=campaigns[mode]);try{localStorage.setItem(MODE_SELECTION_KEY,mode);}catch{saveAvailable=false;}
 const nextOpen=firstUnclearedLevel(profile.results,levels.length);
 profile.unlocked=Math.max(profile.unlocked,nextOpen);
 if(!profile.run||profile.run.outcome!=='playing'||profile.results[profile.run.level])profile.current=nextOpen;
 applySettings();
 level=levels[Math.min(levels.length,Math.max(1,profile.current))-1];
 run=profile.run?.level===profile.current?profile.run:newRun(profile.current,profile.settings.challenge);
 homeUI.render();document.title='Arrow Escape · Choose your game';tone('escape');
}

function setupEvents(){
 $('hint').onclick=useHint;$('restart').onclick=showRestart;$('homeButton').onclick=()=>showHome();$('closeModal').onclick=closeModal;$('modal').addEventListener('click',e=>{if(e.target===$('modal'))closeModal();});if($('undo'))$('undo').onclick=doUndo;if($('levelsButton'))$('levelsButton').onclick=showLevels;if($('how'))$('how').onclick=showHow;if($('brand'))$('brand').onclick=()=>showHome();if($('settings'))$('settings').onclick=showSettings;if($('sound'))$('sound').onclick=toggleSound;if($('zoomIn'))$('zoomIn').onclick=()=>zoom(.25);if($('zoomOut'))$('zoomOut').onclick=()=>zoom(-.25);if($('zoomReset'))$('zoomReset').onclick=resetZoom;
 document.addEventListener('keydown',e=>{
  if(modalType){if(e.key==='Escape'){closeModal();return;}if(e.key==='Tab'){const list=[...document.querySelector('.modal-card').querySelectorAll('button:not([hidden]):not(:disabled), input')];const first=list[0],last=list.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}}return;}
  if(e.ctrlKey||e.metaKey||e.altKey)return;if(view==='home'){if(e.key.toLowerCase()==='h')showHow();return;}if(e.key==='Escape'){showHome();return;}
  const arrow=e.target.closest?.('[data-arrow]');if(arrow&&(e.key==='Enter'||e.key===' ')){e.preventDefault();attempt(arrow.dataset.arrow);return;}
  if(arrow&&['ArrowRight','ArrowDown','ArrowLeft','ArrowUp'].includes(e.key)){e.preventDefault();const list=[...elements.values()].filter(n=>!n.g.classList.contains('departing'));const i=list.findIndex(n=>n.g===arrow),step=['ArrowRight','ArrowDown'].includes(e.key)?1:-1;list[(i+step+list.length)%list.length]?.g.focus();return;}
  if(e.key.toLowerCase()==='h')useHint();else if(e.key.toLowerCase()==='u')doUndo();else if(e.key.toLowerCase()==='r')showRestart();else if(e.key==='+'||e.key==='=')zoom(.25);else if(e.key==='-')zoom(-.25);else if(e.key==='0')resetZoom();
 });
 setupPointers();addEventListener('resize',()=>{clampPan();transformBoard();});document.addEventListener('visibilitychange',()=>{if(document.hidden)save();});addEventListener('pagehide',save);
 let last=performance.now(),lastSave=0;function tick(now){const delta=Math.min(Math.max(0,(now-last)/1000),1.1);last=now;if(view==='game'&&!document.hidden&&!modalType&&run.outcome==='playing'){run.elapsed+=delta;analytics.addPlayTime(delta);if(!busy)idleSeconds+=delta;const nudge=!busy&&shouldNudge(run,idleSeconds,!!level.tutorial&&profile.guideSteps<2);$('hint').classList.toggle('nudge',nudge);updateClock();if(run.timed&&run.elapsed>=timeLimit()){run.outcome='lost';save();updateStatus();showLoss();}if(now-lastSave>5000){save();lastSave=now;}}requestAnimationFrame(tick);}document.addEventListener('visibilitychange',()=>{last=performance.now();});requestAnimationFrame(tick);
}
async function boot(){
 try{const {originalLevels,colorLevels,adventureLevels}=await import('./levels-data.js');levels=originalLevels;
  let storage;try{storage=localStorage;}catch{saveAvailable=false;storage={getItem:()=>null};}campaigns=readCampaigns(storage,{original:levels,color:colorLevels,adventure:adventureLevels});try{const savedMode=storage.getItem(MODE_SELECTION_KEY);if(campaigns[savedMode])selectedMode=savedMode;}catch{}
  for(const campaign of Object.values(campaigns))campaign.profile.settings={...campaigns.original.profile.settings};
  ({levels,profile}=campaigns[selectedMode]);
  const nextOpen=firstUnclearedLevel(profile.results,levels.length);
  profile.unlocked=Math.max(profile.unlocked,nextOpen);
  if(!profile.run||profile.run.outcome!=='playing'||profile.results[profile.run.level])profile.current=nextOpen;
  dailyDate=todayKey();dailyState=readDailyState(storage,dailyDate);
  walletState=readWallet(storage);
  achievementsState=hydrateAchievements(readAchievements(storage),campaigns,dailyState);
  writeAchievements(storage,achievementsState);
  applySettings();
  level=levels[Math.min(levels.length,Math.max(1,profile.current))-1];
  run=profile.run?.level===profile.current?profile.run:newRun(profile.current,profile.settings.challenge);
  setupEvents();
  homeUI=createHomeUI({getState:()=>({profile,levels,run,selectedMode,campaigns}),getDaily:()=>{const key=todayKey();dailyDate=key;dailyState=readDailyState(storage,key);return{dateKey:key,dateLabel:formatDailyDate(key),streak:getDisplayStreak(dailyState,key),bestStreak:dailyState.bestStreak||0,completedToday:isCompletedToday(dailyState,key)};},getWallet:()=>walletState,getBadgeCount:()=>getBadgeSnapshot(achievementsState).filter(b=>b.isUnlocked).length,isVisible:()=>view==='home'&&!modalType&&!enteringHomeGame,onStart:startFromHome,onDaily:startDailyFromHome,onHelp:showHow,onLevels:showLevels,onSettings:showSettings,onBadges:showAchievements,onSkins:showSkins,onSound:toggleSound,onFeature:showFeature,onMode:selectMode,onNote:()=>tone('escape')});
  showHome(false);if(!saveAvailable)$('homeResumeCaption').textContent='Browser saving is unavailable. You can still play.';
  if('serviceWorker'in navigator)navigator.serviceWorker.register('./sw.js').catch(()=>{});
 }catch(error){console.error('Failed to load puzzles:',error);$('homeStart').disabled=false;$('homeStartText').textContent='RETRY';$('homeStart').onclick=()=>location.reload();$('homeError').hidden=false;$('homeError').textContent='The puzzles could not load. Check your connection and tap Retry.';$('homeScreen').setAttribute('aria-busy','false');}
}
boot();
