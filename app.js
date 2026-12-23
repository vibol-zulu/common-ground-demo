import {atlas} from './map.js?v=28eecb43abf9cf261c890033f1fc72317fe3541c';
import {sceneSound} from './sound.js?v=28eecb43abf9cf261c890033f1fc72317fe3541c';
const $=id=>document.getElementById(id);
const sound=sceneSound($('sceneSound'),$('soundNotice'),$('quickSound'),$('sceneVolume'),$('volumeValue'));
let active=null,map,countPending=false;
const checkTime=new Intl.DateTimeFormat('en-GB',{dateStyle:'medium',timeStyle:'short',timeZone:'UTC'});
async function api(url){
 const r=await fetch(url,{cache:'no-store'});
 if(!r.ok)throw Error('Could not load the petition.');
 return r.json();
}
function expandCard(expanded){
 $('petitionToggle').setAttribute('aria-expanded',String(expanded));
 $('details').hidden=!expanded;
 if(!expanded)$('petitionFacts').open=false;
}
$('petitionToggle').onclick=()=>expandCard($('details').hidden);
$('assemblyButton').onclick=()=>$('assemblyDialog').showModal();
// Use the public preview even when the visitor is on localhost.
const shareUrl=document.querySelector('meta[property="og:url"]').content;
const shareDialog=$('shareDialog'),draftPost=$('shareText'),shareStatus=$('shareStatus');
const draftTitle=$('shareTitle');
const marchCaption=[
 'Each signature adds a virtual marcher.',
 'Replay the timeline to see the crowd grow',
 'day by day across Westminster Bridge.',
 'Already signed? Claim your marcher.'
];
const postBody=()=>[draftTitle.value.trim(),draftPost.value.trim()].filter(Boolean).join('\n\n');
function resizeDraft(){
 for(const field of [draftTitle,draftPost]){
   field.style.height='0px';
   field.style.height=field.scrollHeight+'px';
 }
}
new ResizeObserver(resizeDraft).observe($('postPanel').querySelector('.share-preview'));
let shareCount,imageFile,imageUrl,imageRequest=0;
function clearImage(){
 imageRequest++;
 if(imageUrl)URL.revokeObjectURL(imageUrl);
 imageFile=imageUrl=null;
 $('storyPreview').removeAttribute('src');
 $('downloadStory').removeAttribute('href');
 $('storyPreview').hidden=$('downloadStory').hidden=$('sendStory').hidden=true;
}
function setFormat(mode){
 clearImage();
 shareStatus.textContent='';
 for(const id of ['postMode','imageMode','storyMode']){
   $(id).setAttribute('aria-pressed',String(id===mode));
 }
 const text=mode==='postMode';
 $('postPanel').hidden=!text;
 $('storyPanel').hidden=text;
 shareDialog.scrollTop=0;
 if(text)resizeDraft();
 else renderCard(mode==='storyMode');
}
for(const id of ['postMode','imageMode','storyMode'])$(id).onclick=()=>setFormat(id);
$('storyLink').onclick=()=>copyShare(shareUrl,'Link copied.');
$('sendStory').onclick=async()=>{
 try{await navigator.share({files:[imageFile]})}
 catch(error){if(error.name!=='AbortError')shareStatus.textContent='Save the image and share it from your photos.'}
};
// Public petition data only. Keep Story text clear of the app controls at both ends.
async function renderCard(story){
 const request=imageRequest,preview=$('storyPreview'),download=$('downloadStory');
 const filename=story?'westminster-story.png':'westminster-post.png';
 preview.classList.toggle('feed',!story);
 download.textContent=story?'Save Story':'Save post';
 $('imageHint').textContent=story?'9:16 · Add the march link with a link sticker in Instagram Stories.':'4:5 · Add the march link to your caption.';
 shareStatus.textContent='Preparing image…';
 try{
   const people=document.querySelector('.petition-brand img'),scene=$('shareImage');
   await Promise.all([people.decode(),scene.decode(),document.fonts.load('500 28px "IBM Plex Mono"'),
     ...[600,900].map(weight=>document.fonts.load(weight+' 96px Mulish'))]);
   if(request!==imageRequest)return;
   const canvas=document.createElement('canvas');
   canvas.width=1080;canvas.height=story?1920:1350;
   const c=canvas.getContext('2d'),ink='#1e1b17',muted='#706b62';
   const pink=getComputedStyle(document.documentElement).getPropertyValue('--pink-deep').trim();
   c.fillStyle='#f7f3ef';c.fillRect(0,0,canvas.width,canvas.height);
   const margin=64,width=canvas.width-2*margin;
   function lines(rows,y,size,weight,spacing,leading,colour=ink){
     c.font=weight+' '+size+'px Mulish, sans-serif';
     c.letterSpacing=spacing+'px';
     const widest=Math.max(...rows.map(row=>c.measureText(row).width));
     if(widest>width)c.font=weight+' '+Math.floor(size*width/widest)+'px Mulish, sans-serif';
     c.fillStyle=colour;
     rows.forEach((row,i)=>c.fillText(row,margin,y+i*leading));
   }
   // Keep the type and artwork at the same scale in both formats.
   // Reserve space above and below the Story for Instagram's controls.
   const offset=story?210:0,peopleWidth=730;
   c.translate(0,offset);
   function mono(text,y){
     c.font='500 28px "IBM Plex Mono", monospace';
     c.letterSpacing='0px';
     c.fillStyle=muted;
     c.fillText(text,margin,y);
   }
   mono('state.com',68);
   c.drawImage(people,margin,130,peopleWidth,peopleWidth*people.naturalHeight/people.naturalWidth);
   lines(shareCount?['What do '+shareCount,'signatures look like?']:['What does a petition','look like in motion?'],398,102,900,-4,104);
   lines(['Watch the petition for a subscription-only','BBC come to life on Westminster Bridge.','Each signature adds a virtual marcher.'],600,46,600,-.7,58);
   lines([marchCaption[3]],814,55,600,-.83,0,pink);

   // Use the full scene in Stories and a panoramic crop in the feed.
   const mapTop=867,mapHeight=story?width*scene.naturalHeight/scene.naturalWidth:393;
   const scale=Math.max(width/scene.naturalWidth,mapHeight/scene.naturalHeight);
   const sw=width/scale,sh=mapHeight/scale;
   c.drawImage(scene,(scene.naturalWidth-sw)/2,(scene.naturalHeight-sh)/2,sw,sh,margin,mapTop,width,mapHeight);
   mono('© OpenStreetMap contributors',mapTop+mapHeight+44);
   const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
   if(request!==imageRequest)return;
   if(!blob)throw Error('Image export failed');
   imageUrl=URL.createObjectURL(blob);
   preview.alt=(story?'Story':'Post')+' showing '+(shareCount?shareCount+' signatures for ':'')+active.title;
   preview.src=download.href=imageUrl;
   download.download=filename;
   preview.hidden=download.hidden=false;
   shareStatus.textContent='';
   imageFile=new File([blob],filename,{type:blob.type});
   $('sendStory').hidden=!(navigator.share&&navigator.canShare?.({files:[imageFile]}));
 }catch{
   if(request===imageRequest)shareStatus.textContent='Couldn’t prepare the image. Select the format to retry.';
 }
}
function postText(){
 return [postBody(),shareUrl].filter(Boolean).join('\n\n');
}
$('shareButton').onclick=()=>{
 shareCount=Number.isInteger(active.signatures)?active.signatures.toLocaleString('en-GB'):null;
 const count=shareCount?shareCount+' signatures. ':'';
 draftTitle.value='“'+active.title+'”';
 draftPost.value=count+marchCaption.slice(0,3).join(' ')+'\n\n'+marchCaption[3];
 $('shareImage').src='./westminster-march.jpg';
 $('shareHost').textContent=new URL(shareUrl).host;
 $('nativeShare').hidden=typeof navigator.share!=='function';
 shareStatus.textContent='';
 shareDialog.showModal();
 setFormat('postMode');
 draftPost.parentElement.scrollTop=0;
};
$('closeShare').onclick=()=>shareDialog.close();
shareDialog.onclose=()=>{clearImage();draftTitle.value=draftPost.value=''};
draftTitle.oninput=draftPost.oninput=()=>{resizeDraft();shareStatus.textContent=''};
async function copyShare(text,message){
 try{
   await navigator.clipboard.writeText(text);
   shareStatus.textContent=message;
 }catch{
   const field=document.createElement('textarea');
   field.readOnly=true;field.value=text;field.setAttribute('aria-label','Select and copy');
   shareStatus.replaceChildren('Select and copy below.',field);
   field.focus();field.select();
 }
}
$('copyPost').onclick=()=>copyShare(postText(),'Post and link copied.');
$('copyLink').onclick=()=>copyShare(shareUrl,'Link copied.');
$('nativeShare').onclick=async()=>{
 shareStatus.textContent='';
 try{await navigator.share({text:postBody(),url:shareUrl})}
 catch(error){
   if(error.name!=='AbortError')shareStatus.textContent='Sharing unavailable. Use Copy post instead.';
 }
};
function openComposer(url){
 window.open(url+encodeURIComponent(postText()),'_blank','noopener,noreferrer');
}
$('shareX').onclick=()=>openComposer('https://twitter.com/intent/tweet?text=');
$('shareWhatsApp').onclick=()=>openComposer('https://wa.me/?text=');
const factDate=new Intl.DateTimeFormat('en-GB',{dateStyle:'medium',timeZone:'Europe/London'});
function showFacts(facts){
 const date=value=>value&&Number.isFinite(Date.parse(value))?factDate.format(new Date(value)):'';
 const opened=date(facts?.opened),closing=date(facts?.closing);
 $('signingPeriod').textContent=opened&&closing?opened+' – '+closing:'';
 $('petitionReach').textContent=facts?.countries&&facts.constituencies
   ?facts.countries+' countries · '+facts.constituencies+' UK constituencies':'';
 const scheduled=date(facts?.scheduled);
 $('debateStatus').textContent=facts?.outcome?'Debate held':scheduled?scheduled:
   facts?.threshold?'Threshold reached · No date announced':'';
 $('petitionFacts').hidden=!facts||!!historicPoint;
}
function summary(){
 sound.setCount(historicPoint?.[1]??active.signatures);
 const a=active;$('title').textContent=a.title;
 const official=Number.isInteger(a.signatures);
 $('historyButton').hidden=$('historyLauncher').hidden=!a.source;
 $('number').textContent=historicPoint?historicPoint[1].toLocaleString('en-GB'):official?a.signatures.toLocaleString('en-GB'):'';

 $('statlabel').textContent=historicPoint?'signatures':official?'official petition signatures':'Signature history';
 showFacts(a.facts);
 displayClaims(a.activeClaims);
 const checked=a.checked&&!a.cached;
 $('snapshot').textContent=checked?'Last checked '+checkTime.format(a.checked*1000)+' UTC'
   :a.asof?'Saved count · '+checkTime.format(new Date(a.asof))+' UTC':'Waiting for Parliament';
}
let growthRev=0, historyStamp=null, points=[], historicPoint=null;
let playbackTimer=null,playOnOpen=false;
$('historyLauncher').onclick=()=>{playOnOpen=true};
$('historyButton').onclick=()=>{playOnOpen=false};
const dayStepMs=850;
function stopPlayback(){
 cancelAnimationFrame(playbackTimer);playbackTimer=null;
 if($('growthPlot').parentNode===$('playbackOverlay')){
   chartSlider.before($('growthPlot'));
   $('growthData').append($('growthAxis'));
 }
 $('paper').classList.remove('history-playing');
}
function pauseHistory(){
 if(playbackTimer===null)return;
 stopPlayback();map.pauseFollowing();
 $('growth').showPopover();
 $('growthPlay').focus();
}
function returnToLive(){
 stopPlayback();
 if(historicPoint){historicPoint=null;map.set(active.id,active.signatures);summary()}
}
const dayFormat=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
const dayLabel=stamp=>dayFormat.format(stamp*1000);
function showPoint(index,changeCrowd){
 const slider=$('growthSlider'), point=points[index];if(!point)return;
 const [stamp,count]=point, label=count.toLocaleString('en-GB')+' signatures · '+checkTime.format(stamp*1000)+' UTC';
 $('playbackCount').textContent=count.toLocaleString('en-GB');
 slider.value=index;slider.setAttribute('aria-valuetext',label);
 $('growthValue').textContent=count.toLocaleString('en-GB');
 $('growthDate').textContent=dayLabel(stamp);$('growthDate').dateTime=new Date(stamp*1000).toISOString();
 const [x,y]=chartPoints[index];
 $('growthDate').style.setProperty('--marker-x',x/300*100+'cqw');
 $('growthMarker').setAttribute('cx',x);$('growthMarker').setAttribute('cy',y);
 $('growthGuide').setAttribute('x1',x);$('growthGuide').setAttribute('x2',x);
 if(changeCrowd){
   historicPoint=point;
   map.set(active.id,count,true);summary();
 }
}
let chartPoints=[];
function plotGrowth(){
 const svg=$('growthPlot'),slider=$('growthSlider');
 function node(tag,attrs){const n=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v);return n}
 const first=points[0][0],last=points.at(-1)[0],max=Math.max(1,...points.map(p=>p[1]));
 chartPoints=points.map(([t,v])=>[5+290*(t-first)/Math.max(1,last-first),50-45*v/max]);
 const path=chartPoints.map(([x,y],i)=>(i&&Math.floor(points[i][0]/86400)-Math.floor(points[i-1][0]/86400)<=1?'L':'M')+x+' '+y).join(' ');
 svg.replaceChildren(node('line',{x1:5,x2:295,y1:51,y2:51,class:'baseline'}),
   node('line',{id:'growthGuide',y1:5,y2:51}),node('path',{d:path}),
   node('circle',{id:'growthMarker',r:3.5}));
 slider.max=points.length-1;slider.disabled=points.length===1;$('growthPlay').hidden=slider.disabled;
 showPoint(points.length-1,false);
}
async function loadGrowth(){
 const a=active;if(!a?.source)return;
 const rev=++growthRev;
 $('growthOfficial').href=a.source;
 try{
   const d=await api('./history.json');
   if(rev!==growthRev||a!==active||historicPoint)return;
   historyStamp=a.asof;points=d.points;
   $('growthData').hidden=!points.length;
   $('growthArchive').hidden=!d.archive;if(d.archive)$('growthArchive').href=d.archive;
   $('growthNote').textContent=points.length>1?'':points.length?'First recorded count. More dates will appear as Parliament publishes updates.':'Waiting for the first recorded count.';
   if(points.length)plotGrowth();
   if(playOnOpen && points.length>1 && $('growth').matches(':popover-open'))playHistory();
 }catch{if(rev===growthRev)$('growthNote').textContent='Could not load signature history. Close and reopen to try again.'}
}
function playHistory(){
 if(playbackTimer!==null||points.length<2)return;
 playOnOpen=false;
 const slider=$('growthSlider');
 const start=(!historicPoint||Number(slider.value)===points.length-1)?0:Number(slider.value);
 map.startFollowing(points.map(point=>point[1]),start,dayStepMs);
 showPoint(start,true);
 function advance(){
   if(document.hidden){pauseHistory();return}
   const next=Math.floor(map.playbackPosition());
   if(next>=points.length){
     returnToLive();
     $('historyLauncher').focus({preventScroll:true});
     return;
   }
   if(next!==Number(slider.value))showPoint(next,true);
   playbackTimer=requestAnimationFrame(advance);
 }
 playbackTimer=requestAnimationFrame(advance);
 $('playbackOverlay').append($('growthPlot'),$('growthAxis'));
 $('growth').hidePopover();
 $('paper').classList.add('history-playing');
 $('pauseHistory').focus({preventScroll:true});
}
$('growthPlay').onclick=playHistory;
$('pauseHistory').onclick=pauseHistory;
document.addEventListener('keydown',e=>{
 if(e.key!=='Escape'||document.querySelector('dialog[open]'))return;
 if(playbackTimer!==null){e.preventDefault();pauseHistory()}
 else if(!$('details').hidden&&!document.querySelector(':popover-open')){expandCard(false);$('petitionToggle').focus()}
});
// Pointer positions use elapsed time, including gaps between observations.
const chartSlider=$('growthSlider');
function scrubChart(event){
 const rect=chartSlider.getBoundingClientRect(), x=(event.clientX-rect.left)*300/rect.width;
 let closest=0;
 for(let i=1;i<chartPoints.length;i++)
   if(Math.abs(chartPoints[i][0]-x)<Math.abs(chartPoints[closest][0]-x))closest=i;
 showPoint(closest,true);
}
chartSlider.onpointerdown=e=>{
 if(e.button!==0||!e.isPrimary||chartSlider.disabled)return;
 e.preventDefault();chartSlider.focus({preventScroll:true});chartSlider.setPointerCapture(e.pointerId);scrubChart(e);
};
chartSlider.onpointermove=e=>{if(chartSlider.hasPointerCapture(e.pointerId))scrubChart(e)};
$('growthSlider').oninput=e=>{stopPlayback();showPoint(Number(e.target.value),true)};
document.addEventListener('visibilitychange',()=>{if(document.hidden)pauseHistory()});
$('growth').addEventListener('toggle',e=>{
 if(e.newState==='open'){
   expandCard(false);
   if(historicPoint)return;
   $('growthSources').open=false;$('growthPlay').hidden=true;$('growthData').hidden=true;$('growthArchive').hidden=true;
   $('growthNote').textContent='Loading history…';void loadGrowth();
 }else if(playbackTimer===null){
   playOnOpen=false;growthRev++;returnToLive();
 }
});
// Count temporary claims without sharing the selected figure or comment.
function displayClaims(count){
 $('claimTally').hidden=!!historicPoint||!Number.isInteger(count);
 if(!Number.isInteger(count))return;
 $('claimCount').textContent=count.toLocaleString('en-GB');
 $('claimUnit').textContent=count===1?'Marcher claimed':'Marchers claimed';
}

function startClaimCount(){}
function endClaimCount(){}
let slot=null,comment='';
const claimDialog=$('claimDialog'),editor=$('commentText');
const draft=()=>editor.value.trim().replace(/\s+/g,' ');
function updateEditor(){
 $('commentCount').textContent=editor.value.length+'/160';
 $('saveComment').disabled=!!comment||!draft();
}
editor.oninput=updateEditor;
let reminderPending=false,reminderTimer;
function scheduleReminder(){
 clearTimeout(reminderTimer);
 reminderTimer=setTimeout(()=>{
   if(!reminderPending||slot===null)return;
   if(document.hidden||!$('speech').hidden||document.querySelector('dialog[open], :popover-open, .history-playing, #details:not([hidden])')){
     scheduleReminder();
     return;
   }
   reminderPending=false;
   $('saveReminder').showModal();
 },3000);
}
function showSelection(){
 if(reminderPending)clearTimeout(reminderTimer);
 if(map.locate(slot,reminderPending?scheduleReminder:null))claimDialog.close();
 else {
   openMarcher();
   $('claimError').textContent='Your marcher isn’t visible in the live crowd yet. Try again later.';
 }
}
$('saveComment').onclick=()=>{
 if(slot===null||comment||$('commentEditor').hidden||!draft())return;
 comment=draft();
 claimView();showSelection();
};
$('removeComment').onclick=()=>{
 if(slot===null)return;
 comment='';
 $('speech').hidden=true;claimView();editor.focus();
};
function updateClaimButton(){
 $('submitClaim').disabled=!$('newClaim').matches(':valid');
}
$('newClaim').onchange=updateClaimButton;
function claimView(releasing=false){
 updateClaimButton();
 editor.disabled=slot===null||releasing;
 $('commentEditor').hidden=editor.disabled||!!comment;
 if(slot===null||comment)editor.value='';
 updateEditor();
 claimDialog.scrollTop=0;
 $('savedComment').hidden=!comment;
 $('savedText').textContent=comment;
 map?.setComment(slot,comment);
 $('claimLabel').textContent=slot===null?'Claim your marcher':'My marcher';
 $('claimHeading').textContent=releasing?'Release your marcher?':$('claimLabel').textContent;
 $('claimHeading').hidden=!releasing;
 if(slot!==null&&!releasing){
   const avatar=$('marcherAvatar');
   avatar.parentElement.hidden=!map.drawAvatar(slot,avatar);
 }
 $('newClaim').hidden=slot!==null;
 $('manageClaim').hidden=slot===null||releasing;
 $('findMarcher').hidden=$('releaseClaim').hidden=slot===null;
 $('releaseCheck').hidden=!releasing;
 $('claimButton').classList.toggle('claimed',slot!==null);
 $('claimError').textContent='';
}
function openMarcher(){
 if(claimDialog.open)return;
 expandCard(false);$('newClaim').reset();claimView();claimDialog.showModal();
}
$('claimButton').onclick=openMarcher;

$('closeClaim').onclick=()=>claimDialog.close();
$('newClaim').onsubmit=e=>{
 e.preventDefault();
 const choice=map.pickMarcher();
 if(choice===null){$('claimError').textContent='The live crowd isn’t ready yet. Please try again shortly.';return}
 slot=choice;comment='';
 startClaimCount();
 claimView();
 reminderPending=true;
 showSelection();
 if(!matchMedia('(prefers-reduced-motion: reduce)').matches){
   $('claimButton').animate([
     {scale:1,boxShadow:'0 0 0 0 #ff1479cc'},
     {scale:1.1,boxShadow:'0 0 0 4px #ff147980',offset:.35},
     {scale:1,boxShadow:'0 0 0 14px #ff147900'}
   ],{duration:850,iterations:2,easing:'ease-out'});
 }
};
$('findMarcher').onclick=()=>{
 $('controls').hidePopover();
 showSelection();
};
$('releaseClaim').onclick=()=>{
 $('controls').hidePopover();
 claimView(true);
 claimDialog.showModal();
 $('keepClaim').focus();
};
$('keepClaim').onclick=()=>claimDialog.close();
$('confirmRelease').onclick=()=>{
 reminderPending=false;clearTimeout(reminderTimer);
 endClaimCount();
 slot=null;comment='';map.clearMarcher();claimView();claimDialog.close();
};
const initialAssembly=api('./assembly.json');
map=await atlas(sound.setZoom,openMarcher,initialAssembly);
active=await initialAssembly;
history.replaceState(null,'','#assembly-1');
summary();
$('loading').querySelector('span').textContent='Gathering marchers…';
await map.firstFrame;
claimView();
$('claimButton').hidden=false;

