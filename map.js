import {mapBytes,GatheringOrder,playbackSize,spacing,railInset} from './crowd.js?v=28eecb43abf9cf261c890033f1fc72317fe3541c';
function random(seed){let n=seed|0;n=Math.imul(n^(n>>>16),0x21f0aaad);n=Math.imul(n^(n>>>15),0x735a2d97);n^=n>>>15;return ()=>{n=(Math.imul(1664525,n)+1013904223)|0;return (n>>>0)/4294967296}}
// Carry offsets relative to the moving marchers, so panning never drags the
// markers behind the camera. Relax towards each anchor between contacts.
export function spaceMarkers(points,offsets,w,h,size,claim,dt){
 const retain=Math.exp(-dt*6);
 const sx=36*size,sy=46*size;
 for(const p of points){
   p.ax=p.x;p.ay=p.y;
   const last=offsets.get(p.id);
   if(last){p.x+=last.dx*retain;p.y+=last.dy*retain}
 }
 offsets.clear();
 // Only the handful of clickable quotes participate, independent of crowd size.
 for(let pass=0;pass<20;pass++){
   let moved=false;
   for(let i=0;i<points.length;i++){
     const a=points[i];
     for(let j=0;j<i;j++){
       const b=points[j];
       let dx=(a.x-b.x)/sx,dy=(a.y-b.y)/sy;
       if(dx*dx+dy*dy>=1)continue;
       // A deterministic direction also separates exactly coincident anchors.
       if(!dx&&!dy){dx=.01*Math.cos(i*2.4);dy=.01*Math.sin(i*2.4)}
       // Head-on crossings need a sideways component or two labels can
       // stay locked on the wrong sides of their moving anchors.
       const inv=1/Math.hypot(dx,dy);
       let nx=dx*inv,ny=dy*inv;
       if(pass===0&&(a.ax-b.ax)*nx/sx+(a.ay-b.ay)*ny/sy<=0){
         const turn=Math.min(.09,dt*2.4);
         const sign=nx*(a.ay-b.ay)/sy-ny*(a.ax-b.ax)/sx<0?-1:1;
         const c=Math.cos(turn),s=sign*Math.sin(turn);
         [nx,ny]=[nx*c-ny*s,nx*s+ny*c];
       }
       const share=a.weight/(a.weight+b.weight);
       dx=(nx-dx)*sx;dy=(ny-dy)*sy;
       a.x+=dx*share;a.y+=dy*share;
       b.x-=dx*(1-share);b.y-=dy*(1-share);
       moved=true;
     }
   }
   for(const p of points){
     if(claim){
       // Reserve a capsule around the diamond and the claimed person's body.
       const dx=p.x-claim.x,cy=p.y+6*size;
       const dy=cy-Math.max(claim.y,Math.min(claim.feet,cy));
       const distance=Math.hypot(dx,dy);
       if(distance<38){
         if(distance){p.x+=dx*(38/distance-1);p.y+=dy*(38/distance-1)}
         else p.x+=claim.x>w/2?-38:38;
         moved=true;
       }
     }
     const x=Math.max(13*size,Math.min(w-13*size,p.x));
     const y=Math.max(13*size,Math.min(h-28*size,p.y));
     if(p.x!==x||p.y!==y)moved=true;
     p.x=x;p.y=y;
   }
   if(!moved)break;
 }
 for(const p of points)offsets.set(p.id,{dx:p.x-p.ax,dy:p.y-p.ay});
}

// Keep simulation and identity in world order. Only the draw list is compacted.
// A padded rectangle covers both ends of a step, the sprite and its outline.
export class MarchViewport {
 ids=new Uint32Array(0);
 update(frame,count,v,width,height){
   const sx=3.35*v.scale,sy=1.7*v.scale;
   const u=(width/2-v.ox)/sx,d=(height/2-v.oy)/sy;
   const x=v.cx+u*v.cos-d*v.sin,y=v.cy-u*v.sin-d*v.cos;
   const pad=10*v.scale+3*v.ratio+2;
   const w=(width/2+pad)/sx+spacing.stride,h=(height/2+pad)/sy+spacing.stride;
   // Project the new viewport onto the previous axes. Small pans and
   // rotations need no rescan while all four corners remain inside.
   if(this.frame===frame && this.count===count){
     const a=Math.abs(this.cos*v.cos+this.sin*v.sin),b=Math.abs(this.cos*v.sin-this.sin*v.cos);
     const dx=x-this.x,dy=y-this.y;
     if(Math.abs(dx*this.cos-dy*this.sin)+w*a+h*b<=this.w &&
        Math.abs(dx*this.sin+dy*this.cos)+w*b+h*a<=this.h &&
        w*1.5>=this.w && h*1.5>=this.h)return false;
   }
   this.frame=frame;this.count=count;this.x=x;this.y=y;this.cos=v.cos;this.sin=v.sin;
   this.w=w*1.05;this.h=h*1.05;
   if(this.ids.length<count)this.ids=new Uint32Array(Math.ceil(count/4096)*4096);
   let n=0;
   for(let i=0;i<count;i++){
     const dx=frame[i*4]-x,dy=frame[i*4+1]-y;
     if(Math.abs(dx*v.cos-dy*v.sin)<=this.w && Math.abs(dx*v.sin+dy*v.cos)<=this.h)this.ids[n++]=i;
   }
   this.length=n;
   return true;
 }
}

// Two slow seconds lower resolution. Six smooth seconds restore one level.
// Ignore suspended tabs, pauses and isolated loading stalls.
export class RenderBudget {
 quality=1;
 elapsed=0;
 frames=0;
 smooth=0;
 sample(seconds){
   if(seconds<=0 || seconds>.5){this.elapsed=this.frames=this.smooth=0;return false}
   this.elapsed+=seconds;this.frames++;
   if(this.elapsed<2)return false;
   const fps=this.frames/this.elapsed,previous=this.quality;
   this.elapsed=this.frames=0;
   this.smooth=fps>=25?this.smooth+1:0;
   if(fps<20)this.quality=this.quality===1?.8:.6;
   if(this.smooth>=3){this.quality=this.quality===.6?.8:1;this.smooth=0}
   return previous!==this.quality;
 }
}

// The atlas contains 30 outfits, eight viewing directions and eight walk frames.
const claimOutline=2.25, pixelSize=2.2, pixelCoverage=.07;
function gpuMarch(surface,art) {
 if(!art.naturalWidth)return null;
 const gl=surface.getContext('webgl',{alpha:true,depth:true,antialias:false,preserveDrawingBuffer:false});
 if(!gl||gl.getParameter(gl.MAX_TEXTURE_SIZE)<art.width)return null;
 const vs=`
 precision highp float;
 attribute vec4 walk;
 attribute float appearance;
 uniform vec2 viewport,bearing,centre,origin;
 uniform float clock,scale,progress;
 uniform bool bubbles,still;
 uniform float pixels,coverage;
 varying highp vec4 cell;
 varying lowp vec3 coat;
 varying mediump float pointSize;
 void main(){
   vec2 xy=walk.xy+walk.zw*progress-centre;
   float depth=dot(xy,-bearing.yx);
   float u=dot(xy,vec2(bearing.x,-bearing.y))*3.35;
   float r=appearance;
   pointSize=max(1.0,scale*5.05*(0.92+.16*fract(r*19.0)));
   vec2 px=origin+vec2(u*scale,depth*1.7*scale-pointSize*.45);
   // Keep the original 24 wardrobe slots. Two dress slots each have four looks.
   float model=min(floor(r*24.),23.);
   if(model==8.||model==11.){
     float variant=floor(fract(r*24.)*4.);
     if(variant>0.)model=(model==8.?23.:26.)+variant;
   }
   cell=vec4(0.);
   // Draw translucent pixels after the people so fading never cuts holes in the crowd.
   if(bubbles){
     gl_Position=vec4(2.,2.,2.,1.);
     gl_PointSize=1.;
     if(pointSize<9. || fract(r*1031.)>=coverage)return;
     float size=pointSize*pixels*.40;
     px.y-=pointSize*.5+size*.5;
     gl_Position=vec4(px/viewport*vec2(2.,-2.)+vec2(-1.,1.),-depth/1800.,1.);
     gl_PointSize=size;
     float phase=fract(r*397.+clock*(.36+.12*fract(r*53.)));
     cell=vec4(still?.12:phase,fract(r*89.)<.5?-1.:1.,0.,0.);
     return;
   }
   if(pointSize>=6.){
     // One atlas row per four outfits. Separate direction and stride indices.
     vec2 dir=vec2(dot(walk.zw,vec2(bearing.x,-bearing.y)),dot(walk.zw,-bearing.yx));
     float a=length(dir)>.0001?atan(dir.x,dir.y):0.;
     float view=mod(floor(a*1.27323954+.5),8.);
     float stepId=floor(8.*fract(r*71.+clock*(.74+.23*fract(r*29.))));
     float factor=1.1;
     float tileX=mod(view,2.)*32.+stepId*4.+mod(model,4.);
     float tileY=floor(view*.5)*8.+floor(model/4.);
     cell=vec4(tileX,tileY,factor,model);
     px.y-=(factor-1.)*.5*pointSize;
   }
   gl_Position=vec4(px/viewport*vec2(2.0,-2.0)+vec2(-1.0,1.0),-depth/1800.0,1.0);
   gl_PointSize=pointSize*max(1.,cell.z);
     // At street and city scales carry the same outfit colour through the LOD switch.
     float id=model;
     if(id==0.||id==9.||id==16.)coat=vec3(.25,.36,.47);
     else if(id==1.||id==10.||id==13.||id==21.||id==22.)coat=vec3(.64,.31,.2);
     else if(id==3.||id==8.||id==15.||id==23.)coat=vec3(.79,.55,.2);
     else if(id==4.||id==18.)coat=vec3(.83,.74,.6);
     else if(id==11.||id==12.)coat=vec3(.5,.59,.55);
     else if(id==5.||id==7.||id==14.)coat=vec3(.32,.39,.24);
     else if(id==17.||id==19.)coat=vec3(.43,.33,.36);
     else if(id==24.)coat=vec3(.15,.4,.38);
     else if(id==25.)coat=vec3(.70,.35,.25);
     else if(id==26.)coat=vec3(.32,.27,.38);
     else if(id==27.)coat=vec3(.48,.28,.34);
     else if(id==28.)coat=vec3(.41,.50,.35);
     else if(id==29.)coat=vec3(.22,.31,.44);
     else coat=vec3(.18,.28,.29);
 }`;
 const fs=`
 precision mediump float;
 varying lowp vec3 coat;
 varying mediump float pointSize;
 uniform bool night,outline;
 uniform sampler2D sheet;
 uniform bool bubbles;
 varying highp vec4 cell;
 vec4 bubble(vec2 p,float age,float lane,float radius,vec3 colour){
   float opacity=smoothstep(0.,.14,age)*(1.-smoothstep(.58,1.,age));
   float drift=lane*smoothstep(0.,.52,age)+.018*sin(6.283*age);
   vec2 d=abs(p-vec2(drift,.038+.30*age));
   float edge=max(d.x,d.y)-radius*(.48+.52*smoothstep(0.,.42,age));
   float alpha=opacity*(1.-smoothstep(-.005,.005,edge));
   return vec4(colour*alpha,alpha);
 }
 void ideas(){
   vec2 p=vec2((gl_PointCoord.x-.5)*cell.y,1.-gl_PointCoord.y)*.4;
   vec4 a=bubble(p,cell.x,-.048,.052,vec3(1.,.11,.48));
   vec4 b=bubble(p,fract(cell.x+.333),.053,.036,vec3(.94,.21,.53));
   vec4 c=bubble(p,fract(cell.x+.667),-.013,.029,vec3(.94,.38,.63));
   gl_FragColor=a+(1.-a.a)*(b+(1.-b.a)*c);
 }
 void citizen(){
   highp vec2 q=vec2((gl_PointCoord.x-.5)*cell.z,(gl_PointCoord.y-1.)*cell.z+.95);
   highp vec2 uv=vec2(.5+q.x*1.32,(93.+(q.y-.95)*84.)/112.);
   if(uv.x<.015||uv.x>.985||uv.y<.01||uv.y>.935)discard;
   vec4 c=texture2D(sheet,(cell.xy+uv)/vec2(64.,32.));
   if(c.a<.49)discard;
   gl_FragColor=vec4(c.rgb*(night?vec3(.71,.75,.89):vec3(1.)),1.);
 }
 void marcher(){
   if(cell.z>0.){citizen();return;}
   if(pointSize<2.8){
     // At street scale a marcher is tall and narrow, even at two pixels high.
     if(pointSize>1.4 && abs(gl_PointCoord.x-.5)>.52/pointSize)discard;
     gl_FragColor=vec4(coat,1.0);return;
   }
   vec2 p=gl_PointCoord;float x=p.x-.5,y=p.y;
   // A simple silhouette avoids flickering limbs at a distance.
   if(abs(x)>(y<.29?.14:.17))discard;
   gl_FragColor=vec4(y<.29?coat*.58:(y<.72?coat:coat*.62),1.);
 }
 void main(){
   if(bubbles){ideas();return;}
   marcher();
   if(outline)gl_FragColor=vec4(46./255.,1.,113./255.,1.);
 }`;
 const program=gl.createProgram();
 for(const [type,source] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]]){
   const shader=gl.createShader(type);gl.shaderSource(shader,source);gl.compileShader(shader);
   if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader));
   gl.attachShader(program,shader);
 }
 gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));gl.useProgram(program);
 const loc=name=>gl.getUniformLocation(program,name);
 const u=Object.fromEntries(['coverage','bubbles','still','sheet','night','pixels','outline','progress','viewport','bearing','centre','origin','clock','scale'].map(n=>[n,loc(n)]));
 const motionPreference=matchMedia('(prefers-reduced-motion: reduce)');
 const atlas=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,atlas);
 gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
 gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
 gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
 gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,art);
 gl.uniform1i(u.sheet,0);
 const buffer=gl.createBuffer(),colours=gl.createBuffer();
 function attribute(name,buf,size){
   gl.bindBuffer(gl.ARRAY_BUFFER,buf);const at=gl.getAttribLocation(program,name);
   gl.enableVertexAttribArray(at);gl.vertexAttribPointer(at,size,gl.FLOAT,false,0,0);
 }
 attribute('walk',buffer,4);attribute('appearance',colours,1);
 let tones=new Float32Array(0),paint=new Float32Array(0),walk=new Float32Array(0);
 gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LEQUAL);
 // Reserve the selected slot for the outlined draw at the same foot position.
 function drawOthers(count,selected){
   if(selected===null){gl.drawArrays(gl.POINTS,0,count);return}
   if(selected>0)gl.drawArrays(gl.POINTS,0,selected);
   if(selected+1<count)gl.drawArrays(gl.POINTS,selected+1,count-selected-1);
 }
 return {
   appearance:slot=>tones[slot],
   upload(frame,slots,list){
     const paletteSize=slots?.length??list.count;
     if(paletteSize>tones.length){
       tones=new Float32Array(Math.ceil(paletteSize/4096)*4096);const r=random(107);
       for(let i=0;i<tones.length;i++)tones[i]=r();
     }
     const n=list.length;
     if(n>paint.length){
       paint=new Float32Array(Math.ceil(n/4096)*4096);
       walk=new Float32Array(paint.length*4);
     }
     for(let i=0;i<n;i++){
       const slot=list.ids[i],src=slot*4,dst=i*4;
       paint[i]=tones[slots?slots[slot]:slot];
       walk[dst]=frame[src];walk[dst+1]=frame[src+1];walk[dst+2]=frame[src+2];walk[dst+3]=frame[src+3];
     }
     gl.bindBuffer(gl.ARRAY_BUFFER,colours);gl.bufferData(gl.ARRAY_BUFFER,paint.subarray(0,n),gl.DYNAMIC_DRAW);
     gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.bufferData(gl.ARRAY_BUFFER,walk.subarray(0,n*4),gl.DYNAMIC_DRAW);
   },
   draw(count,time,progress,v){
     gl.uniform1f(u.pixels,pixelSize);
     gl.uniform1i(u.night,v.night);
     gl.uniform1f(u.progress,progress);
     gl.viewport(0,0,surface.width,surface.height);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
     gl.uniform2f(u.viewport,surface.width,surface.height);gl.uniform2f(u.bearing,v.cos,v.sin);
     gl.uniform2f(u.centre,v.cx,v.cy);gl.uniform2f(u.origin,v.ox,v.oy);
     gl.uniform1f(u.scale,v.scale);gl.uniform1f(u.clock,time);
     drawOthers(count,v.selected);
     if(v.selected!==null){
       // Keep the outline and body at the same depth, behind foreground walkers.
       const radius=Math.min(claimOutline*v.ratio,v.scale);
       gl.uniform1i(u.outline,1);
       for(let k=0;k<16;k++){
         const a=k*Math.PI/8;
         gl.uniform2f(u.origin,v.ox+radius*Math.cos(a),v.oy+radius*Math.sin(a));
         gl.drawArrays(gl.POINTS,v.selected,1);
       }
       gl.uniform1i(u.outline,0);
       gl.uniform2f(u.origin,v.ox,v.oy);
       gl.drawArrays(gl.POINTS,v.selected,1);
     }
     if(!v.reading&&v.scale*5.05*1.08>=9){
       gl.uniform1f(u.coverage,pixelCoverage);
       gl.uniform1i(u.bubbles,1);
       gl.uniform1i(u.still,motionPreference.matches);
       gl.enable(gl.BLEND);
       gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
       gl.depthMask(false);
       drawOthers(count,v.selected);
       gl.depthMask(true);
       gl.disable(gl.BLEND);
       gl.uniform1i(u.bubbles,0);
     }
   }
 };
}

// Both renderers read the same collision-checked positions.
function signatureMarch(geo,art) {
 let surface=document.createElement('canvas'),gpu;
 let redraw,earlyError;
 let pen,pixels,ink,zBuffer,frame=new Float32Array(),ready=null;
 let liveFrame=frame,historicalView=false,gathering,slots=null;
 // Keep a single sorted snapshot for camera bounds and instant scrubbing.
 let historySeed=null,sendSeed=false,view=0;
 let spare=null;
 let assembly=null,generation=0,target=0,visibleCount=0,requested=-1,busy=false,start=0,now=0,progress=0;
 let sentAt=0,workerSeconds=spacing.step,blendSeconds=spacing.step;
 let firstDraw,failDraw;
 const firstFrame=new Promise((resolve,reject)=>{firstDraw=resolve;failDraw=reject});
 const worker=new Worker(new URL('./crowd.js?v=28eecb43abf9cf261c890033f1fc72317fe3541c',import.meta.url),{type:'module'});
 // Only the distance field is needed on the UI thread for timeline ordering.
 const {walkingDistance,packing,origin,cols,rows,corners,...routes}=geo.flow;
 worker.postMessage({flow:{...routes,packing,origin,cols,rows,corners},bridge:geo.bridge});
 geo.flow={walkingDistance,packing,origin,cols,rows,corners};
 function request(advance){
   if(busy||assembly===null||document.hidden)return;
   busy=true;requested=target;sentAt=performance.now();
   const message={id:assembly,generation,view,count:target,advance,historical:historicalView};
   if(sendSeed){message.seed=historySeed;sendSeed=false}
   if(spare){
     message.recycle=spare;
     worker.postMessage(message,[spare]);
     spare=null;
   }else worker.postMessage(message);
 }
 const list=new MarchViewport();
 function install(message,restart){
   list.frame=null; // GatheringOrder reuses its sorted array between steps.
   if(historicalView){
     frame=gathering.sort(message.frame);slots=gathering.slots;
     // Sorting copies the trajectories, so the input can return immediately.
     spare=message.frame.buffer;
   }else{
     // Only retire the old live buffer after the next one has arrived.
     if(liveFrame.length)spare=liveFrame.buffer;
     liveFrame=frame=message.frame;slots=null;
   }
   if(restart){start=now;progress=0;blendSeconds=Math.max(spacing.step,workerSeconds*1.12)}
   const waiting=Math.max(0,visibleCount-frame.length/4),status=document.querySelector('#spaceStatus');
   status.hidden=!waiting;
   status.textContent=waiting?waiting.toLocaleString('en-GB')+' waiting for space to enter the march.':'';
 }
 worker.onmessage=({data})=>{
   if(data.generation!==generation||data.view!==view)return;
   busy=false;
   if(historicalView&&data.target!==target){request(false);return}
   if(data.advance)workerSeconds=.8*workerSeconds+.2*Math.min(1,(performance.now()-sentAt)/1000);
   // A queued step cannot change the screen until interpolation completes.
   if(data.advance&&frame.length&&data.target===target&&progress<1){ready=data;return}
   install(data,historicalView||data.advance||!frame.length);
   if(firstDraw){firstDraw();firstDraw=null}
   redraw?.();
   if(requested!==target)request(false);
 };
 worker.onerror=()=>{
   const message='Crowd animation could not load. Reload the scene to retry.';
   if(!redraw)earlyError=new Error(message);
   else if(firstDraw)failDraw(new Error(message));
   else document.querySelector('#status').textContent=message;
 };
 function enableSoftware(){
   gpu=null;surface=document.createElement('canvas');pen=surface.getContext('2d');pixels=null;
 }
 function prepareRenderer(){
   try{gpu=gpuMarch(surface,art)}
   catch(error){console.warn('Using simplified marchers',error)}
   if(gpu)surface.addEventListener('webglcontextlost',enableSoftware);else enableSoftware();
 }
 const colours=[0xff575436,0xff676d45,0xff777654,0xff506794,0xff517794,0xff68536b,0xff879397];
 function paintSoftware(time,v){
   const w=surface.width,h=surface.height;
   if(!pixels||pixels.width!==w||pixels.height!==h){
     pixels=pen.createImageData(w,h);ink=new Uint32Array(pixels.data.buffer);zBuffer=new Float32Array(w*h);
   }
   ink.fill(0);zBuffer.fill(-Infinity);
   const height=Math.max(1,Math.round(5.05*v.scale)),half=Math.floor(height*.14);
   const pad=Math.round(Math.min(claimOutline*v.ratio,v.scale));
   const end=list.length;
   // Match the depth buffer precision so the outline never overwrites its own figure.
   for(let offset=0;offset<end+(v.selected===null?0:1);offset++){
     if(offset===v.selected)continue;
     const highlight=offset===end,i=list.ids[highlight?v.selected:offset]*4;
     const x=frame[i]+frame[i+2]*progress-v.cx,y=frame[i+1]+frame[i+3]*progress-v.cy,d=Math.fround(-x*v.sin-y*v.cos);
     const sx=Math.floor(v.ox+3.35*v.scale*(x*v.cos-y*v.sin)),sy=Math.floor(v.oy+1.7*v.scale*d);
     if(sx+half<0||sy<0||sx-half>=w||sy-height>=h)continue;
     let side=0,front=0;
     if(height>=6){
       const dx=frame[i+2],dy=frame[i+3],travel=Math.max(.00001,Math.hypot(dx,dy));
       side=(dx*v.cos-dy*v.sin)/travel;front=(-dx*v.sin-dy*v.cos)/travel;
     }
     const slot=slots?slots[i/4]:i/4;
     const shade=colours[((Math.imul(slot,2654435761)>>>0)%colours.length)];
     for(let row=Math.max(0,sy-height+1);row<=Math.min(sy,h-1);row++){
       const head=height>4 && row<sy-height*.73;
       const radius=head?Math.floor(half*.65):half;
       const centre=head?sx+Math.round(height*.055*side):sx;
       const colour=head?(row<sy-height*(.85+.07*front)?0xff3b4243:0xff798daf):shade;
       if(highlight){
         for(let j=Math.max(0,row-pad);j<=Math.min(h-1,row+pad);j++){
           const extra=Math.round(Math.sqrt(pad*pad-(j-row)**2));
           for(let col=Math.max(0,centre-radius-extra);col<=Math.min(w-1,centre+radius+extra);col++){
             if(d>zBuffer[j*w+col])ink[j*w+col]=0xff71ff2e;
           }
         }
       }
       for(let col=Math.max(0,centre-radius);col<=Math.min(w-1,centre+radius);col++){
         const k=row*w+col;if(d>=zBuffer[k]){zBuffer[k]=d;ink[k]=colour}
       }
     }
   }
   pen.putImageData(pixels,0,0);
 }
 return {
   firstFrame,prepareRenderer,
   attach(draw){if(earlyError)throw earlyError;redraw=draw},
   isStarting(){return !!firstDraw},
   set(id,count,historical){
     if(id!==assembly){
       assembly=id;generation++;liveFrame=frame=new Float32Array();slots=null;ready=null;busy=false;requested=-1;progress=0;target=0;
     }
     visibleCount=count;
     if(historicalView!==historical){
       // Ignore queued frames from the previous mode, including rapid seeks.
       historicalView=historical;view++;busy=false;ready=null;requested=-1;spare=null;
       workerSeconds=spacing.step;progress=0;start=now;
       if(historical){
         gathering??=new GatheringOrder(geo.flow);
         historySeed=gathering.sort(liveFrame).slice();
         sendSeed=true;frame=historySeed;slots=null;
       }else{
         historySeed=null;sendSeed=false;frame=liveFrame;slots=null;
       }
     }
     target=historical?playbackSize(count,historySeed.length/4):count;
     if(historical && (frame.length<4*count||target<requested)){frame=historySeed;slots=null}
     if(requested!==target){
       if(ready&&!historical)install(ready,true);
       ready=null;request(false);
     }
   },
   drawAvatar(slot,canvas){
     if(!art.naturalWidth)return false;
     if(canvas.dataset.slot===String(slot))return true;
     let r=gpu?.appearance(slot);
     if(r===undefined){
       const next=random(107);
       for(let i=0;i<=slot;i++)r=Math.fround(next());
     }
     // Match the shader's float precision and dress variants. Use a fixed
     // three-quarter view so camera rotation never spins the portrait.
     const wardrobe=Math.fround(r*24);
     let model=Math.min(23,Math.floor(wardrobe));
     const variant=Math.floor((wardrobe%1)*4);
     if(variant&&(model===8||model===11))model=(model===8?23:26)+variant;
     const ctx=canvas.getContext('2d');
     ctx.clearRect(0,0,canvas.width,canvas.height);
     for(let step=0;step<8;step++){
       const x=32+step*4+model%4,y=Math.floor(model/4);
       ctx.drawImage(art,x*64,y*112,64,112,step*64,0,64,112);
     }
     canvas.style.setProperty('--stride',1/(.74+.23*(r*29%1))+'s');
     canvas.dataset.slot=slot;
     return true;
   },
   pick(excluded){
     const count=Math.min(visibleCount,frame.length/4);
     if(historicalView||!count)return null;
     // Prefer an unobstructed stretch of the march for the first reveal.
     const first=Math.floor(Math.random()*count);
     let fallback=null;
     for(let n=0;n<Math.min(count,4000);n++){
       const slot=(first+n)%count,x=frame[4*slot],y=frame[4*slot+1];
       if(excluded.has(slot))continue;
       fallback??=slot;
       if(x>250&&x<420&&Math.abs(y-41.4+.05365*(x-204))<7)return slot;
     }
     return fallback;
   },
   // Assign each sample once, near a landmark, then follow that same slot.
   sampleSlots(targets,exclude){
     const used=new Map(),count=Math.min(visibleCount,frame.length/4);
     targets.forEach(([x,y],index)=>{
       let best=null,distance=Infinity;
       for(let id=0;id<count;id++){
         const dx=frame[id*4]-x;
         if(dx*dx>=distance)continue;
         const dy=frame[id*4+1]-y,d=dx*dx+dy*dy;
         if(d<distance && id!==exclude && !used.has(id)){best=id;distance=d}
       }
       if(best!==null)used.set(best,index);
     });
     return used;
   },
   liveCount(){return historicalView?0:Math.min(visibleCount,frame.length/4)},
   position(slot){
     if(historicalView||slot===null||slot>=Math.min(visibleCount,frame.length/4))return null;
     const i=4*slot;
     return [frame[i]+progress*frame[i+2],frame[i+1]+progress*frame[i+3]];
   },
   timelineBounds(counts){
     if(!historySeed?.length)return null;
     // Each date reveals a prefix of the same ordered crowd. Measure all dates in one pass.
     let left=Infinity,right=-Infinity,bottom=Infinity,top=-Infinity,i=0;
     return counts.map(count=>{
       const end=Math.min(historySeed.length,Math.max(1,count)*4);
       for(;i<end;i+=4){
         const x=historySeed[i],y=historySeed[i+1];
         left=Math.min(left,x);right=Math.max(right,x);
         bottom=Math.min(bottom,y);top=Math.max(top,y);
       }
       return {x:(left+right)/2,y:(bottom+top)/2,width:right-left,height:top-bottom};
     });
   },
   sync(time,playing){
     now=time;
     progress=Math.min(1,Math.max(0,(time-start)/blendSeconds));
     if(ready&&progress>=1){install(ready,true);ready=null}
     if(requested!==target)request(false);
     else if(playing&&frame.length&&!ready)request(true);
   },
   draw(ctx,time,view){
     const count=Math.min(visibleCount,frame.length/4);if(count<=0)return;
     const {width,height}=ctx.canvas;
     if(surface.width!==width||surface.height!==height){surface.width=width;surface.height=height}
     if(list.update(frame,count,view,width,height))gpu?.upload(frame,slots,list);
     if(!list.length)return;
     if(view.selected!==null){
       const index=list.ids.subarray(0,list.length).indexOf(view.selected);
       view.selected=index<0?null:index;
     }
     if(gpu)gpu.draw(list.length,time,progress,view);else paintSoftware(time,view);
     ctx.save();ctx.setTransform(1,0,0,1,0,0);ctx.drawImage(surface,0,0);ctx.restore();
   }
 };
}

// Conservative screen bounds for the orthographic camera. Project the
// centre once and add the rotated half-extents, including the roof height.
export function inView(bounds,view){
 const {x,y,rx,ry,h}=bounds,{cos,sin,cx,cy,scale,ox,oy,w,height}=view;
 const dx=x-cx,dy=y-cy;
 const u=ox+scale*3.35*(dx*cos-dy*sin);
 const padX=scale*3.35*(rx*Math.abs(cos)+ry*Math.abs(sin))+3;
 if(u < -padX || u>w+padX)return false;
 const v=oy-scale*1.7*(dx*sin+dy*cos);
 const padY=scale*1.7*(rx*Math.abs(sin)+ry*Math.abs(cos))+3;
 return v>=-padY && v<=height+padY+scale*h*2.88;
}

function boundsOf(points,h){
 let l=Infinity,r=-Infinity,b=Infinity,t=-Infinity;
 for(const [x,y] of points){
   l=Math.min(l,x);r=Math.max(r,x);b=Math.min(b,y);t=Math.max(t,y);
 }
 return {x:(l+r)/2,y:(b+t)/2,rx:(r-l)/2,ry:(t-b)/2,h};
}

// Sunlit and shaded slate sampled from the Palace of Westminster mesh.
const palaceSlate=['#6b7678','#5b6466'];

// The earlier Westminster model has its own local axes. Project its original roof facets,
// towers and painted details together so the depth buffer also resolves the open courtyards.
// Build the interlocking roofs and walls once. Share the Palace depth renderer
// so even the far side of a turret is hidden by the stonework in front of it.
function masonry(){
 const triangles=[],lines=[],origin=[215,360],unit=.02;
 // Keep one depth buffer. Record contiguous vertex ranges per site so
 // adjacent visible sites can still be submitted in a single draw call.
 const groups=[];
 let l=Infinity,r=-Infinity,b=Infinity,t=-Infinity,h=0;
 function finishGroup(){
   const first=groups.at(-1)?.end??0,line=groups.at(-1)?.lineEnd??0;
   const end=triangles.length/10,lineEnd=lines.length/10;
   if(first===end&&line===lineEnd)return;
   groups.push({first,end,line,lineEnd,x:(l+r)/2,y:(b+t)/2,
     rx:(r-l)/2+unit,ry:(t-b)/2+unit,h:h+unit});
   l=b=Infinity;r=t=-Infinity;h=0;
 }
 function vertex(out,[x,y,z],colour,style=0){
   l=Math.min(l,x);r=Math.max(r,x);b=Math.min(b,y);t=Math.max(t,y);h=Math.max(h,z);
   for(const v of [x-origin[0],y-origin[1],z]){
     const n=Math.round(v/unit);
     out.push(n&255,(n>>8)&255);
   }
   const rgb=parseInt(colour.slice(1),16);
   out.push(rgb>>16,(rgb>>8)&255,rgb&255,style);
 }
 function panel(points,colour,style=0){
   for(let i=2;i<points.length;i++)for(const v of [points[0],points[i-1],points[i]])vertex(triangles,v,colour,style);
 }
 function edge(a,b,c='#676b5d'){
   vertex(lines,a,c);vertex(lines,b,c);
 }
 // Slice irregular mapped footprints between successive corners. Pairing
 // crossings keeps the roof out of concave recesses and internal courtyards.
 function cap(rings,h,colour){
   const edges=[],levels=new Set();
   for(const ring of rings)ring.forEach(([x,y],i)=>{
     const [u,v]=ring[(i+1)%ring.length];
     levels.add(y);
     if(y!==v)edges.push({lo:Math.min(y,v),hi:Math.max(y,v),at:t=>x+(t-y)*(u-x)/(v-y)});
   });
   const ys=[...levels].sort((a,b)=>a-b);
   for(let j=1;j<ys.length;j++){
     const y=ys[j-1],v=ys[j],m=(y+v)/2;
     const cross=edges.filter(e=>e.lo<m&&m<e.hi).sort((a,b)=>a.at(m)-b.at(m));
     for(let i=1;i<cross.length;i+=2){
       const a=cross[i-1],b=cross[i];
       panel([[a.at(y),y,h],[b.at(y),y,h],[b.at(v),v,h],[a.at(v),v,h]],colour);
     }
   }
 }
 function solid(ring,z,h,colours,roof,detail,upper=ring){
   const top=upper.map(p=>[...p,h]);
   ring.forEach(([x,y],i)=>{
     const j=(i+1)%ring.length,[u,v]=ring[j],a=[x,y,z],b=[u,v,z];
     const axis=Math.abs(u-x)>Math.abs(v-y)?0:1;
     const wall=[a,b,top[j],top[i]];
     if(typeof detail==='function')detail(wall,colours[axis],axis);
     else panel(wall,colours[axis],detail==='windows'?axis+1:detail==='neighbour'?axis+247:0);
     edge(top[i],top[j]);
     if(ring.length<=6)edge(a,top[i]);
   });
   if(roof)panel(top,roof);
 }
 function footprint({rings,height},neighbour=false){
   for(const ring of rings)solid(ring,0,height,['#d6c2a2','#b3aa90'],null,neighbour?'neighbour':'windows');
   cap(rings,height,neighbour?'#99a09a':palaceSlate[0]);
 }
 function build(){
   finishGroup();
   return {groups,origin,unit,masonry:true,angle:0,eastScale:1,depthRange:900,triangles:new Uint8Array(triangles),lines:new Uint8Array(lines)};
 }
 return {solid,panel,edge,cap,footprint,finishGroup,build};
}

// Union Flag, 60 × 30 construction. Tile the cloth without overlapping faces
// so the reverse is a true mirror and the diagonal stripes never fight for depth.
export function unionFlagPanels(){
 const blue='#012169',white='#ffffff',red='#c8102e',panels=[];
 function rect(x,y,w,h,colour){
   panels.push([[[x,y],[x+w,y],[x+w,y+h],[x,y+h]],colour]);
 }
 rect(0,12,60,6,red);
 for(const x of [0,35]){
   rect(x,10,25,2,white);rect(x,18,25,2,white);
 }
 // Split the top and bottom white arms around the red cross.
 for(const y of [0,18]){
   rect(25,y,2,12,white);rect(27,y,6,12,red);rect(33,y,2,12,white);
 }
 // Each corner uses local coordinates from the outer corner towards the centre.
 // The saltire has perpendicular widths 3 white, 2 red, 1 white at the hoist.
 for(const fly of [false,true])for(const bottom of [false,true]){
   let rest=[[0,0],[25,0],[25,10],[0,10]];
   const emit=(points,colour)=>panels.push([points.map(([x,y])=>[fly?60-x:x,bottom?30-y:y]),colour]);
   const reversed=fly!==bottom;
   for(const [offset,colour] of [[-3,blue],[reversed?-2:0,white],[reversed?0:2,red],[3,white]]){
     const above=[],below=[],d=offset*Math.hypot(1,.5);
     for(let i=0;i<rest.length;i++){
       const [x,y]=rest[i],[u,v]=rest[(i+1)%rest.length];
       const a=y-x/2-d,b=v-u/2-d;
       if(a<=0)above.push([x,y]);
       if(a>=0)below.push([x,y]);
       if(a*b<0){
         const t=a/(a-b),point=[x+t*(u-x),y+t*(v-y)];
         above.push(point);below.push(point);
       }
     }
     emit(above,colour);rest=below;
   }
   emit(rest,blue);
 }
 return panels;
}

function landmarkMesh(data, ctx, project, depth, lighting) {
 const c=Math.cos(data.angle),s=Math.sin(data.angle),[x,y]=data.origin;
 function location(a,b){return [x+(c*a-s*b)*data.eastScale,y+s*a+c*b]}
 const surface=document.createElement('canvas');
 let gl=surface.getContext('webgl',{antialias:true,alpha:true});
 if(!gl&&data.groundFallback)return {x,y,draw(){}};
 const unpack=b64=>b64 instanceof Uint8Array?b64:mapBytes(b64);
 const lines=unpack(data.lines);
 let faces,indices;
 if(data.planes){
   const bytes=data.planes,steps=data.steps,count=bytes.length/10;
   faces=new Uint8Array(bytes.length);
   for(let k=0;k<10;k++)for(let i=0;i<count;i++)faces[10*i+k]=bytes[k*count+i];
   indices=new Uint16Array(steps.length/2);
   let index=0;
   for(let i=0;i<indices.length;i++){
     index=(index+steps[i]+256*steps[i+indices.length])&65535;
     indices[i]=index;
   }
 }else faces=data.packing?mapBytes(data.triangles,10,data.packing):unpack(data.triangles);
 let elements,detail,nightUniform;
 let program,axes,origin,position,colour,style,triangles,strokes;
 function upload(bytes){const buf=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buf);gl.bufferData(gl.ARRAY_BUFFER,bytes,gl.STATIC_DRAW);return buf}
 if(gl){
   program=gl.createProgram();
   for(const [type,src] of [[gl.VERTEX_SHADER,`
     attribute vec3 position,colour;attribute float style;
     uniform vec3 origin;uniform mat3 axes;uniform bool night;
     varying lowp vec3 paint;varying mediump vec2 elevation;varying mediump float gothic;
     void main(){vec3 p=position*${(data.unit??.01).toFixed(3)};gl_Position=vec4(origin+axes*p,1.);
       if(style>2.5 && style<${data.masonry?'246.5':'249.5'})gl_Position.z-=(style+18.)*.000001;
       paint=colour;gothic=style==250.?-1.:step(250.5,style);
       if(night){
         // Keep the clock dial luminous, light the stone from below and
         // leave the slate roofs cool. The wider city uses a quieter palette.
         if(${data.groundFallback?'true':'false'}){
           paint=style<.5?vec3(.188,.239,.337):style<1.5?vec3(.38,.41,.506):vec3(.294,.325,.416);
         }else if(gothic>.5)paint=vec3(1.,.79,.43);
         else if(colour.r>.94 && colour.b>.84)paint=vec3(1.,.96,.76);
         else if(colour.r>colour.b+.12)paint=colour*vec3(.98,.79,.58);
         else paint=colour*vec3(.36,.46,.66);
       }
       float k=style-251.;
       elevation=style==250.?vec2(0.,p.z):k>3.5?vec2(0.,3.05):vec2((mod(k,2.)-.5)*1.56,step(1.5,k)*2.25);
       if(${data.masonry?'true':'false'} && (style==1. || style==2. || style==247. || style==248.)){
         bool alongX=style==1. || style==247.;
         if(night && style>=247.)paint=alongX?vec3(.38,.41,.506):vec3(.294,.325,.416);
         gothic=-3.;elevation=vec2(alongX?p.x:p.y,p.z-1.)/vec2(3.6,5.4);
       }
       if(night && ${data.groundFallback?'true':'false'} && style>.5){
         gothic=-2.;elevation=vec2(style<1.5?p.x:p.y,p.z)/vec2(4.2,5.4);
       }
     }
   `],[gl.FRAGMENT_SHADER,`
     precision mediump float;varying lowp vec3 paint;varying mediump vec2 elevation;varying mediump float gothic;
     uniform float detail;uniform bool night;
     void main(){vec3 col=paint;
       if(gothic< -2.5){
         vec2 pane=fract(elevation);
         float u=abs(pane.x-.5);
         if(u<.24 && pane.y>.12 && pane.y<.86-.74*u){
           float lit=fract(dot(mod(floor(elevation),17.),vec2(.371,.213)));
           col=night?(lit<.26?vec3(1.,.79,.43):vec3(.118,.176,.267)):vec3(.447,.522,.533);
         }
       }else if(gothic< -1.5){
         vec2 cell=floor(elevation),pane=fract(elevation);
         float lit=fract(dot(mod(cell,17.),vec2(.371,.213)));
         if(abs(pane.x-.5)<.21 && abs(pane.y-.5)<.28)
           col=lit<.26?vec3(.94,.75,.47):vec3(.118,.176,.267);
       }else if(gothic<-.5){
         float course=fract(elevation.y/1.08);
         col*=1.+detail*(.026-.105*(1.-smoothstep(.05,.22,course)));
       }else if(gothic>.5){
         // Recess, paired pointed lights and a small quatrefoil above the transom.
         float u=abs(elevation.x),z=elevation.y;
         float reveal=min(.78-u,min(z,(3.05-z)*.975-u));
         float arch=abs(z-1.93-.47*sqrt(max(0.,1.-pow(abs(u-.38)/.38,2.))));
         float bar=min(u,min(abs(z-1.18),arch));
         float eye=abs(length(vec2(u,z-2.58))-.15);
         vec3 glass=paint*.81+vec3(.0,.012,.024);
         glass*=.74+.26*smoothstep(.02,.17,reveal);
         float trim=1.-smoothstep(.035,.087,min(bar,eye));
         col=mix(paint,mix(glass,vec3(.82,.73,.58),trim),detail);
       }
       gl_FragColor=vec4(col,1.);}
   `]]){
     const sh=gl.createShader(type);gl.shaderSource(sh,src);gl.compileShader(sh);gl.attachShader(program,sh);
   }
   gl.linkProgram(program);
   if(!gl.getProgramParameter(program,gl.LINK_STATUS))gl=null;
 }
 if(gl){
   gl.useProgram(program);axes=gl.getUniformLocation(program,'axes');origin=gl.getUniformLocation(program,'origin');
   position=gl.getAttribLocation(program,'position');colour=gl.getAttribLocation(program,'colour');style=gl.getAttribLocation(program,'style');
   for(const a of [position,colour,style])gl.enableVertexAttribArray(a);
   nightUniform=gl.getUniformLocation(program,'night');
   detail=gl.getUniformLocation(program,'detail');
   if(indices){
     elements=gl.createBuffer();gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,elements);
     gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,indices,gl.STATIC_DRAW);
   }
   triangles=upload(faces);strokes=upload(lines);gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LEQUAL);
   surface.addEventListener('webglcontextlost',()=>{gl=null});
 }
 const runs=[];
 function selectGroups(view){
   let count=0;
   for(const group of data.groups){
     if(!inView(group,view))continue;
     let run=runs[count-1];
     if(!run||run.end!==group.first){
       run=runs[count]??={};
       run.first=group.first;run.line=group.line;count++;
     }
     run.end=group.end;run.lineEnd=group.lineEnd;
   }
   runs.length=count;
   return count;
 }
 function paintBuffer(buf,bytes,mode){
   gl.bindBuffer(gl.ARRAY_BUFFER,buf);gl.vertexAttribPointer(position,3,gl.SHORT,false,10,0);
   gl.vertexAttribPointer(colour,3,gl.UNSIGNED_BYTE,true,10,6);gl.vertexAttribPointer(style,1,gl.UNSIGNED_BYTE,false,10,9);
   if(indices&&mode===gl.TRIANGLES)gl.drawElements(mode,indices.length,gl.UNSIGNED_SHORT,0);
   else if(data.groups){
     for(const r of runs){
       if(mode===gl.TRIANGLES)gl.drawArrays(mode,r.first,r.end-r.first);
       else gl.drawArrays(mode,r.line,r.lineEnd-r.line);
     }
   }else gl.drawArrays(mode,0,bytes.length/10);
 }
 // Rasterise the same triangles in a cropped depth buffer on devices without WebGL.
 const software=document.createElement('canvas'),pen=software.getContext('2d');
 const xy=[];
 let fallback,stamp='',left=0,top=0;
 function paintFallback(){
   if(!fallback){
     const dv=new DataView(faces.buffer),unit=data.unit??.01;
     fallback=Array.from({length:indices?.length??faces.length/10},(_,i)=>{
       const off=(indices?indices[i]:i)*10,a=dv.getInt16(off,true)*unit,b=dv.getInt16(off+2,true)*unit;
       return [...location(a,b),dv.getInt16(off+4,true)*unit,faces[off+9]===1?a:b,faces[off+9]>=250?0:data.masonry&&faces[off+9]>=247?faces[off+9]-246:faces[off+9],
         faces[off+6]|(faces[off+7]<<8)|(faces[off+8]<<16)|0xff000000];
     });
   }
   const m=ctx.getTransform();
   const key=[lighting.night,m.a,m.e,m.f,...project(x+10,y+10),ctx.canvas.width,ctx.canvas.height].join(',');
   if(key!==stamp){
     stamp=key;
     // Reuse projected vertices when the camera moves. Avoid copying
     // whole buildings into a temporary array on the software path.
     let xmin=Infinity,ymin=Infinity,xmax=-Infinity,ymax=-Infinity,count=0;
     const ranges=data.groups?runs:[{first:0,end:fallback.length}];
     for(const {first,end} of ranges)for(let i=first;i<end;i++){
       const [gx,gy,z,u,kind,paint]=fallback[i];
       const [sx,sy]=project(gx,gy,z),px=sx*m.a+m.e,py=sy*m.d+m.f;
       const v=xy[count++]??=[];
       v[0]=px;v[1]=py;v[2]=depth(gx-x,gy-y)+z*.59+(kind>2?(kind+18)*.0007:0);
       v[3]=u;v[4]=z;v[5]=kind;v[6]=paint;
       xmin=Math.min(xmin,px);xmax=Math.max(xmax,px);ymin=Math.min(ymin,py);ymax=Math.max(ymax,py);
     }
     left=Math.max(0,Math.floor(xmin));top=Math.max(0,Math.floor(ymin));
     const w=Math.max(0,Math.min(ctx.canvas.width,Math.ceil(xmax))-left),h=Math.max(0,Math.min(ctx.canvas.height,Math.ceil(ymax))-top);
     software.width=w;software.height=h;
     if(!w||!h)return;
     const pixels=pen.createImageData(w,h),colours=new Uint32Array(pixels.data.buffer);
     const zbuf=new Float32Array(w*h);zbuf.fill(-Infinity);
     for(let i=0;i<count;i+=3){
       const a=xy[i],b=xy[i+1],c=xy[i+2],kind=a[5],paint=a[6];
       const dx=b[0]-a[0],dy=b[1]-a[1],ex=c[0]-a[0],ey=c[1]-a[1],det=dx*ey-dy*ex;
       if(Math.abs(det)<.01)continue;
       const x1=Math.max(left,Math.floor(Math.min(a[0],b[0],c[0]))),x2=Math.min(left+w,Math.ceil(Math.max(a[0],b[0],c[0])));
       const y1=Math.max(top,Math.floor(Math.min(a[1],b[1],c[1]))),y2=Math.min(top+h,Math.ceil(Math.max(a[1],b[1],c[1])));
       for(let py=y1;py<y2;py++)for(let px=x1;px<x2;px++){
         const qx=px+.5-a[0],qy=py+.5-a[1],v=(qx*ey-qy*ex)/det,t=(dx*qy-dy*qx)/det;
         if(v<0||t<0||v+t>1)continue;
         const r=1-v-t,z=a[2]*r+b[2]*v+c[2]*t,k=(py-top)*w+px-left;
         if(z<zbuf[k]-.00001)continue;
         let col=paint;
         if(kind===1||kind===2){
           const u=(a[3]*r+b[3]*v+c[3]*t)/3.6,level=(a[4]*r+b[4]*v+c[4]*t-1)/5.4;
           const side=Math.abs(u-Math.floor(u)-.5),row=level-Math.floor(level);
           if(side>.018&&side<.29&&row>.12&&row<.84-side*.68&&(row<.44||row>.49))col=0xff79857b;
         }
         if(lighting.night){
           const red=col&255,green=(col>>>8)&255,blue=(col>>>16)&255;
           if(red<240)col=red>blue+30?0xff000000|red|((green*.79)<<8)|((blue*.58)<<16):0xff000000|(red*.36)|((green*.46)<<8)|((blue*.66)<<16);
         }
         colours[k]=col;zbuf[k]=z;
       }
     }
     pen.putImageData(pixels,0,0);
   }
   if(software.width&&software.height){ctx.save();ctx.setTransform(1,0,0,1,0,0);ctx.drawImage(software,left,top);ctx.restore()}
 }
 return {x,y,location,draw(view){
   if(data.groups&&!selectGroups(view))return;
   if(!gl){if(!data.groundFallback)paintFallback();return}
   const w=ctx.canvas.width,h=ctx.canvas.height;
   if(surface.width!==w||surface.height!==h){surface.width=w;surface.height=h}
   const m=ctx.getTransform();
   function clip(a,b,z){
     const [gx,gy]=location(a,b),[u,v]=project(gx,gy,z);
     return [2*(m.a*u+m.e)/w-1,1-2*(m.d*v+m.f)/h,-(depth(gx-x,gy-y)+.59*z)/(data.depthRange??700)];
   }
   const o=clip(0,0,0),matrix=[clip(1,0,0),clip(0,1,0),clip(0,0,1)].flatMap(k=>k.map((v,i)=>v-o[i]));
   gl.viewport(0,0,w,h);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
   gl.uniform3fv(origin,o);gl.uniformMatrix3fv(axes,false,matrix);
   gl.uniform1i(nightUniform,lighting.night?1:0);
   gl.uniform1f(detail,Math.min(1,Math.max(0,(m.a-1.1)/2.5)));
   paintBuffer(triangles,faces,gl.TRIANGLES);
   if(lines.length&&m.a>.72){gl.uniform3fv(origin,[o[0],o[1],o[2]-.00003]);paintBuffer(strokes,lines,gl.LINES)}
   ctx.save();ctx.setTransform(1,0,0,1,0,0);ctx.drawImage(surface,0,0);ctx.restore();
 }};
}

// London Eye, OSM way 204068874. Local axes run along the bank and inland.
// The axle, feet and landing stay fixed. Only the rim and pod centres turn.
function londonEye(ctx,project,depth,lighting){
 const x=486.73,y=308.68,h=70.5,n=32,turn=2*Math.PI;
 const a=.1278,b=Math.sqrt(1-a*a);

 const ring=new Float64Array(128*2),pods=new Float64Array(n*2);
 const podDepth=new Float64Array(n),order=Array.from({length:n},(_,i)=>i);
 const backToFront=(i,j)=>podDepth[i]-podDepth[j];
 const pod=new Path2D(),glass=new Path2D(),trim=new Path2D();
 pod.ellipse(0,0,1,1,0,0,turn);
 glass.ellipse(0,-.08,.93,.72,0,0,turn);
 for(const t of [-.48,0,.48]){trim.moveTo(t,-.71);trim.lineTo(t,.53)}
 trim.moveTo(-.78,-.32);trim.lineTo(.78,-.32);
 return {x,y,draw(time){
   const night=lighting.night,ink=night?'#394166':'#56696a',ivory=night?'#ffe6f2':'#fffbed',steel=night?'#b686bd':'#c7d3cc';
   const [u,v]=project(x,y,h),m=ctx.getTransform(),s=m.a;
   const cx=u*s+m.e,cy=v*s+m.f;
   if(cx+245*s<0||cy+245*s<0||cx-245*s>ctx.canvas.width||cy-245*s>ctx.canvas.height)return;
   const [alongX,alongY]=project(x+a,y+b,h),[landX,landY]=project(x+b,y-a,h);
   const ax=alongX-u,ay=alongY-v,bx=landX-u,by=landY-v;
   const close=s>.62,detail=s>1.65,face=Math.abs(ax)/3.35;
   const count=close?128:64,step=turn/count,phase=time*turn/1800;
   const co=Math.cos(step),si=Math.sin(step),alongDepth=depth(a,b);
   let c=Math.cos(phase),t=Math.sin(phase);
   for(let i=0;i<count;i++){
     const px=c*ax,py=c*ay-t*2.88;
     ring[i*2]=px;ring[i*2+1]=py;
     if(i%(count/n)===0){
       const slot=i*n/count;
       pods[slot*2]=px*62.6;pods[slot*2+1]=py*62.6;
       // The camera looks down, so height also brings a cabin closer.
       podDepth[slot]=c*alongDepth+t*(1.7/2.88);
     }
     const next=c*co-t*si;t=t*co+c*si;c=next;
   }
   ctx.save();ctx.translate(u,v);ctx.lineCap='round';ctx.lineJoin='round';
   function stroke(colour,width){
     ctx.strokeStyle=colour;ctx.lineWidth=width;ctx.stroke();
   }
   function tube(x0,y0,x1,y1,width){
     ctx.beginPath();ctx.moveTo(x0,y0);ctx.lineTo(x1,y1);
     stroke(ink,width+1.5);stroke(steel,width);
     ctx.beginPath();ctx.moveTo(x0,y0-width*.16);ctx.lineTo(x1,y1-width*.16);
     stroke(ivory,width*.57);
   }
   // Cantilever over the river with a boarding deck and two splayed legs.
   const floor=h*2.88;
   tube(-20*ax+bx*8,floor-20*ay+by*8-9,20*ax+bx*8,floor+20*ay+by*8-9,10);
   function support(){
     ctx.beginPath();
     for(const side of [-1,1]){
       ctx.moveTo(bx*11,by*11);ctx.lineTo(side*9*ax+bx*39,floor+side*9*ay+by*39);
     }
     stroke('#596e70',close?.85:1.3);
     for(const side of [-1,1]){
       const footX=side*22*ax+bx*23,footY=floor+side*22*ay+by*23;
       tube(footX-2*ax,footY-2*ay,footX+2*ax,footY+2*ay,10);
       tube(footX,footY-3,11*bx,11*by,7);
     }
     tube(11*bx,11*by,0,0,13);
   }
   const inland=depth(b,-a)>0;
   if(!inland)support();
   // Stroke the cable pairs and lattice in batches, without scaling the
   // line widths down to zero when the wheel is viewed edge-on.
   ctx.beginPath();
   for(let i=0;i<n;i++){
     const j=i*2*count/n;
     ctx.moveTo(-bx*4,-by*4);ctx.lineTo(59*ring[j],59*ring[j+1]);
     if(close){
       ctx.moveTo(bx*4,by*4);ctx.lineTo(59*ring[j],59*ring[j+1]);
     }
   }
   stroke('#51656399',close?.84:1.65);stroke('#fffdf1',close?.44:.92);
   function rim(radius,offset,width){
     ctx.beginPath();
     for(let j=0;j<count*2;j+=2)ctx.lineTo(radius*ring[j]+offset*bx,radius*ring[j+1]+offset*by);
     ctx.closePath();stroke(ink,width+(close?.83:1.6));stroke(ivory,width);
   }
   const near=inland?1:-1;
   if(close||face<.35)rim(60,-near*1.35,1.22);
   rim(57.5,0,close?1.05:1.7);
   ctx.beginPath();
   for(let i=0;i<count;i++){
     const r=i%2?57.5:60,z=i%2?0:near*1.35;
     ctx.lineTo(r*ring[2*i]+z*bx,r*ring[2*i+1]+z*by);
   }
   ctx.closePath();stroke('#748482',close?1.45:2);stroke(ivory,close?.92:1.35);
   rim(60,near*1.35,close?1.45:2.45);
   // Each bearing spans the two rim rails. The outer pod shell stays
   // horizontal while the bearings revolve with the truss.
   ctx.beginPath();
   for(let i=0;i<n;i++){
     const j=i*2*count/n,px=60*ring[j],py=60*ring[j+1];
     ctx.moveTo(px-bx*1.35,py-by*1.35);
     ctx.lineTo(pods[2*i],pods[2*i+1]);ctx.lineTo(px+bx*1.35,py+by*1.35);
   }
   stroke(ink,3);stroke(ivory,1.8);
   // Draw the far cabins behind the axle. Ease down the illustrated
   // capsule size where the two arcs converge in an edge-on view.
   order.sort(backToFront);
   const edge=1-Math.min(1,face/.42);
   function cabin(index){
     const i=order[index];
     const px=pods[2*i],py=pods[2*i+1];
     const taper=1-edge*(.18+.21*Math.max(0,1-Math.abs(podDepth[i])*2));
     const rx=(7.6+3.6*(1-face))*taper,ry=(6.5+1.4*face)*taper;
     if((u+px+rx)*s+m.e<0||(v+py+ry)*s+m.f<0||
        (u+px-rx)*s+m.e>ctx.canvas.width||(v+py-ry)*s+m.f>ctx.canvas.height)return;
     // Ease a hidden cabin out before its outline doubles up with a
     // nearer one. Only the narrow side views need overlap checks.
     let opacity=1;
     if(edge>0){
       for(let k=index+1;k<n;k++){
         const j=order[k]*2,dx=pods[j]-px,dy=pods[j+1]-py;
         if(Math.abs(dx)>2.4*rx||Math.abs(dy)>2.4*ry)continue;
         const separation=Math.hypot(dx/rx,dy/ry);
         opacity=Math.min(opacity,Math.max(0,(separation-1.45)/.9));
       }
       if(!opacity)return;
     }
     ctx.save();ctx.translate(px,py);ctx.scale(rx,ry);
     ctx.globalAlpha*=opacity*(1-.22*edge*Math.max(0,-podDepth[i]));
     ctx.fillStyle=ivory;ctx.fill(pod);
     ctx.lineWidth=close?.12:.2;ctx.strokeStyle=ink;ctx.stroke(pod);
     ctx.fillStyle=night?'#ff669e':'#70979c';ctx.fill(glass);
     if(close){
       ctx.fillStyle=night?'#ffe7b9':'#c3dcd6';ctx.fillRect(-.68,-.48,1.35,.21);
       ctx.strokeStyle=ivory;ctx.lineWidth=.075;ctx.stroke(trim);
       if(detail){
         ctx.fillStyle='#536e72';ctx.fillRect(-.65,.32,1.3,.12);
         ctx.fillStyle=steel;ctx.fillRect(-.46,.71,.92,.15);
       }
     }
     ctx.restore();
   }
   let nextPod=0;
   while(nextPod<n&&podDepth[order[nextPod]]<0)cabin(nextPod++);
   if(inland)support();
   tube(-5*bx,-5*by,5*bx,5*by,15);
   ctx.beginPath();ctx.arc(near*bx*5,near*by*5,6,0,turn);
   ctx.fillStyle=ivory;ctx.fill();stroke(ink,1);
   while(nextPod<n)cabin(nextPod++);
   ctx.restore();
 }};
}

// Centre the two lanes on the third and fifth Westminster Bridge arches.
// Bend east on the approach to Hungerford and fade at the detailed map edge.
export function boatPose(time,start,speed){
 const y=((start+time*speed+465)%1325+1325)%1325-465;
 const bend=Math.max(0,y-305),curve=speed>0?.0006:.00042;
 const x=341+.125*(y-34)+curve*bend*bend+Math.sign(speed)*39.15;
 const a=Math.atan2(1,.125+2*curve*bend)+(speed<0?Math.PI:0);
 return {x,y,a,opacity:Math.min(1,(y+465)/55,(860-y)/55)};
}

// Prepare the illustration in map coordinates so every camera bearing sees the same streets and facades.
function scenery(geo, surroundings, baseMap, ctx, project, depth, lighting) {
 const groundPath = rings => {
   const path = new Path2D();
   for (const ring of rings) {
     ring.forEach(([x,y],i) => i ? path.lineTo(x,y) : path.moveTo(x,y));
     path.closePath();
   }
   return path;
 };
 const ground = groundPath([geo.ground]);
 const nightGround={'#b9c9a1':'#254652','#e9e4d5':'#586278','#efe8d7':'#667488','#c7cac1':'#495467'};
 const layers = geo.layers.map(layer => ({...layer, paths:layer.polygons.map(groundPath)}));
 const plane = (x,y,z,dx,dy,vertical) => {
   const [u,v]=project(x,y,z), [ux,vx]=project(x+dx,y+dy,z);
   const [uy,vy]=vertical ? project(x,y,z+1) : project(x-dy,y+dx,z);
   ctx.transform(ux-u,vx-v,uy-u,vy-v,u,v);
 };
 function face(points,fill,stroke=lighting.night?'#202d40':'#676b5d') {
   ctx.beginPath();
   points.forEach(([x,y,z],i) => {
     const [u,v]=project(x,y,z);
     if(i)ctx.lineTo(u,v);else ctx.moveTo(u,v);
   });
   ctx.closePath();ctx.fillStyle=fill;ctx.fill();
   if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=.7;ctx.stroke()}
 }
 const facades=new Map();
 function facade(length,height,type) {
   const bays=Math.max(1,Math.round(length/3.4)), rows=Math.max(1,Math.floor(height/5));
   const key=[bays,rows,type,lighting.night].join('/');
   if(facades.has(key))return facades.get(key);
   const surface=document.createElement('canvas');
   surface.width=type==='clock'?180:Math.max(32,bays*12);
   surface.height=type==='clock'?180:Math.max(40,rows*18);
   const pen=surface.getContext('2d'), w=surface.width,h=surface.height;
   if(type==='clock'){
     pen.translate(w/2,h/2);pen.scale(w/2,h/2);pen.fillStyle='#fff6df';pen.strokeStyle='#806c53';pen.lineWidth=.035;
     pen.beginPath();pen.arc(0,0,.68,0,Math.PI*2);pen.fill();pen.stroke();
     pen.strokeStyle='#4c5552';pen.lineWidth=.027;
     for(let i=0;i<12;i++){pen.rotate(Math.PI/6);pen.beginPath();pen.moveTo(0,-.56);pen.lineTo(0,-.63);pen.stroke()}
     pen.lineWidth=.045;pen.beginPath();pen.moveTo(-.27,.22);pen.lineTo(0,0);pen.lineTo(.32,.34);pen.stroke();
   }else if(type==='shaft'){
     pen.fillStyle='#ac9574';for(const u of [.12,.2,.34,.5,.66,.8,.88])pen.fillRect(w*u,0,1.2,h);
     pen.fillStyle='#ead3a6';for(const v of [.32,.65,.96])pen.fillRect(0,h*v,w,1.4);
   }else{
     const lights=random(bays*137+rows);
     pen.fillStyle='#728588';
     const bw=w/bays,rh=h/rows;
     for(let row=0;row<rows;row++)for(let bay=0;bay<bays;bay++){
       if(lighting.night)pen.fillStyle=lights()<.27?(lights()<.5?'#ffd58b':'#e0aa68'):'#1e2d44';
       const x=(bay+.5)*bw,y=(row+.18)*rh;
       pen.beginPath();pen.moveTo(x-bw*.23,y);pen.lineTo(x+bw*.23,y);pen.lineTo(x+bw*.23,y+.56*rh);
       pen.lineTo(x,y+.7*rh);pen.lineTo(x-bw*.23,y+.56*rh);pen.closePath();pen.fill();
     }
     pen.fillStyle=lighting.night?'#727688':'#e4cfaa';for(let j=0;j<rows;j++)pen.fillRect(0,(j+.12)*rh,w,.8);
   }
   facades.set(key,surface);return surface;
 }
 function block(ring,z,h,colours,roof,detail,upper=ring) {
   const sides=[];
   for(let i=0;i<ring.length;i++){
     const j=(i+1)%ring.length,[x,y]=ring[i],[ex,ey]=ring[j],dx=ex-x,dy=ey-y;
     if(depth(dy,-dx)<=0 && upper===ring)continue;
     sides.push({i,j,x,y,dx,dy,order:depth((x+ex)/2,(y+ey)/2)});
   }
   sides.sort((a,b)=>a.order-b.order);
   for(const {i,j,x,y,dx,dy} of sides){
     face([[...ring[i],z],[...ring[j],z],[...upper[j],h],[...upper[i],h]],colours[Math.abs(dx)>Math.abs(dy)?0:1]);
     const length=Math.hypot(dx,dy);
     if(detail && length>2){
       ctx.save();plane(x,y,z,dx/length,dy/length,true);ctx.drawImage(facade(length,h-z,detail),0,0,length,h-z);ctx.restore();
     }
   }
   face(upper.map(p=>[...p,h]),roof);
 }
 const water=groundPath(geo.water);
 // Leave the river on the continuous base layer to avoid double-painted edges.
 const land=new Path2D(ground);
 land.addPath(water);
 const [b0,b1]=[geo.bridge.start,geo.bridge.end],width=geo.bridge.halfWidth;
 const length=Math.hypot(b1[0]-b0[0],b1[1]-b0[1]),ux=(b1[0]-b0[0])/length,uy=(b1[1]-b0[1])/length;
 function bridgePoint(t,side,z=0){return [b0[0]+ux*t-uy*side,b0[1]+uy*t+ux*side,z]}
 // The lossless surroundings layer from tools/context.py has a distinct blue
 // channel for each land-use colour. Recolour once, in bounded scratch strips.
 let nightMap;
 function makeNightMap(){
   const palette={
     '#e4deca':'#485268','#b9c9a1':nightGround['#b9c9a1'],'#a8bc99':'#21414d',
     '#90b7b8':'#142d45','#bad3d0':'#33536b','#9ea69d':'#303d56',
     '#f0ecde':nightGround['#e9e4d5'],'#f0ead9':nightGround['#efe8d7'],
     '#c7cac1':nightGround['#c7cac1']
   };
   const bytes=new Uint8Array(256*4);
   for(const [day,night] of Object.entries(palette)){
     const rgb=parseInt(night.slice(1),16);
     bytes.set([rgb>>16,rgb>>8,rgb,255],4*parseInt(day.slice(-2),16));
   }
   const colours=new Uint32Array(bytes.buffer);
   const output=document.createElement('canvas'),strip=document.createElement('canvas');
   const w=output.width=strip.width=baseMap.naturalWidth,h=output.height=baseMap.naturalHeight;
   strip.height=128;
   const src=strip.getContext('2d',{willReadFrequently:true}),dest=output.getContext('2d',{alpha:false});
   for(let y=0;y<h;y+=strip.height){
     src.drawImage(baseMap,0,-y);
     const pixels=src.getImageData(0,0,w,Math.min(strip.height,h-y));
     const rgba=pixels.data,words=new Uint32Array(rgba.buffer);
     for(let i=0;i<words.length;i++)words[i]=colours[rgba[i*4+2]]||colours[202];
     dest.putImageData(pixels,0,y);
   }
   return output;
 }
 function drawBaseMap(){
   const [west,south,east,north]=surroundings.bounds;
   ctx.save();ctx.translate(west,north);ctx.scale(1,-1);
   if(lighting.night&&!nightMap)nightMap=makeNightMap();
   ctx.drawImage(lighting.night?nightMap:baseMap,0,0,east-west,north-south);
   ctx.restore();
 }
 function stroke3(points,colour,w){
   ctx.beginPath();points.forEach((p,i)=>i?ctx.lineTo(...project(...p)):ctx.moveTo(...project(...p)));
   ctx.strokeStyle=colour;ctx.lineWidth=w;ctx.stroke();
 }
 // Reuse one span of ironwork in bridge-local metres on both elevations.
 const span=length/7,green='#386856',mint='#91b49a',gilt='#d3a04e';
 const rib=new Path2D(),web=new Path2D(),panels=new Path2D(),rails=new Path2D();
 const underside=t=>-1.13-5.17*(2*t/span-1)**2;
 web.moveTo(0,0);web.lineTo(span,0);
 for(let j=48;j>=0;j--){
   const t=j*span/48,z=underside(t);
   web.lineTo(t,z);if(j===48)rib.moveTo(t,z);else rib.lineTo(t,z);
 }
 web.closePath();
 for(let j=0;j<32;j++){
   const w=span/32,t=(j+.5)*w,h=-underside(t)-1.18;
   if(h<.37)continue;
   const z=-.49-h;
   panels.moveTo(t-.45,z+.28);panels.lineTo(t-.45,-.48);
   panels.lineTo(t+.45,-.48);panels.lineTo(t+.45,z+.28);
   panels.quadraticCurveTo(t+.24,z+.27,t,z);
   panels.quadraticCurveTo(t-.24,z+.27,t-.45,z+.28);panels.closePath();
 }
 for(let j=0;j<36;j++){
   const w=span/36,t=(j+.5)*w;
   rails.moveTo(t-w/2,.22);rails.lineTo(t-w/2,1.22);
   rails.moveTo(t+.41,.73);rails.ellipse(t,.73,.41,.42,0,0,2*Math.PI);
   for(const sign of [-1,1]){
     rails.moveTo(t,.33);rails.quadraticCurveTo(t+sign*.55,.72,t,1.13);
   }
 }
 function strokePath(path,col,w){
   ctx.lineWidth=w;ctx.strokeStyle=col;ctx.stroke(path);
 }
 function lamp(t,offset){
   const at=(d,z)=>bridgePoint(t+d,offset,z);
   const stem=(d,z,h,w,col)=>stroke3([at(d,z),at(d,h)],col,w);
   stem(0,0,1.5,2.2,green);stem(0,1.5,5.65,.91,green);
   for(const z of [1.43,1.74,3.72,4.25,5.26])stem(0,z,z+.13,1.36,gilt);
   for(const d of [-1,1,0]){
     const z=d?4.65:5.65;
     if(d){
       stroke3([at(0,3.66),at(d*.38,4.19),at(d*.9,4.43),at(d,z)],green,.48);
       stroke3([at(0,4.44),at(d,4.44)],green,.43);
     }
     // The lantern has a faceted glass body, a copper cap and a gilt finial.
     const [x,y]=project(...at(d,z));
     ctx.save();ctx.translate(x,y);
     if(lighting.night){
       ctx.fillStyle='#ffb95042';ctx.beginPath();ctx.arc(0,-1.2,6,0,Math.PI*2);ctx.fill();
       ctx.fillStyle='#ffe395';ctx.beginPath();ctx.arc(0,-1.2,2.1,0,Math.PI*2);ctx.fill();
     }
     ctx.beginPath();ctx.moveTo(-.78,0);ctx.lineTo(-1.18,-2.22);ctx.lineTo(1.18,-2.22);
     ctx.lineTo(.78,0);ctx.closePath();ctx.fillStyle='#fff0bc';ctx.fill();
     ctx.lineWidth=.36;ctx.strokeStyle=green;ctx.stroke();
     ctx.fillStyle=green;ctx.fillRect(-.11,-2.2,.22,2.2);
     ctx.beginPath();ctx.moveTo(-1.49,-2.25);ctx.lineTo(0,-3.46);ctx.lineTo(1.49,-2.25);ctx.fill();
     ctx.fillStyle=gilt;ctx.beginPath();ctx.arc(0,-3.56,.36,0,Math.PI*2);ctx.fill();ctx.restore();
   }
 }
 function railing(side){
   const offset=side*(width-railInset),fine=ctx.getTransform().a>.8;
   ctx.save();plane(...bridgePoint(0,offset),ux,uy,true);
   ctx.fillStyle=green;ctx.fillRect(0,0,length,.27);ctx.fillRect(0,1.16,length,.19);
   ctx.fillStyle=mint;ctx.fillRect(0,1.33,length,.06);
   for(let i=0;i<7;i++){
     if(fine)strokePath(rails,green,.095);
     else {ctx.fillStyle='#58836fad';ctx.fillRect(0,.27,span,.89)}
     for(let j=0;j<6;j++){
       const x=j*span/6;
       ctx.fillStyle=green;ctx.fillRect(x-.13,0,.26,1.39);
       ctx.fillStyle=mint;ctx.fillRect(x-.19,1.37,.38,.11);
     }
     ctx.translate(span,0);
   }
   ctx.restore();
   for(let i=0;i<=7;i++)lamp(Math.max(.65,Math.min(length-.65,i*span)),offset);
 }
 // Fixed, broken reflections stay anchored to each light as the camera turns.
 const reflections=[new Path2D(),new Path2D(),new Path2D()],ripple=random(782764);
 function reflection(path,x,y,length){
   for(let j=0;j<24;j++){
     const f=ripple(),w=.6+ripple()*3;
     path.rect(x+(ripple()-.5)*(3+12*f)-w/2,y+length*f,w,.42+ripple()*.8);
   }
 }
 for(let i=0;i<=7;i++)for(const side of [-1,1]){
   const [x,y]=bridgePoint(i*span,side*15);reflection(reflections[0],x,y,side*24);
 }
 for(let i=0;i<12;i++)reflection(reflections[1],222-i*2,6-19*i,-15);
 for(let i=0;i<7;i++)reflection(reflections[2],473+i*2,250+i*17,22);
 const frontSide=()=>depth(-uy,ux)>0?1:-1;
 function riverAndBridge(time){
   drawBoats(time);
   ctx.save();plane(0,0,0,1,0,false);ctx.clip(water,'evenodd');
   if(lighting.night){
     ctx.fillStyle='#fed78491';ctx.fill(reflections[0]);
     ctx.fillStyle='#ffbe605c';ctx.fill(reflections[1]);
     ctx.fillStyle='#f87ba668';ctx.fill(reflections[2]);
   }
   ctx.restore();
   const side=frontSide(),offset=side*width,fine=ctx.getTransform().a>.8;
   ctx.save();plane(...bridgePoint(0,offset),ux,uy,true);
   for(let i=0;i<7;i++){
     ctx.fillStyle=lighting.night?'#37716f':'#78a18b';ctx.fill(web);
     if(fine){
       ctx.fillStyle='#426e62';ctx.fill(panels);strokePath(panels,'#a7bea0',.085);
     }
     strokePath(rib,green,.56);strokePath(rib,mint,.24);
     ctx.fillStyle=green;ctx.fillRect(0,-.38,span,.38);
     ctx.fillStyle=mint;ctx.fillRect(0,-.16,span,.1);
     ctx.translate(span,0);
   }
   ctx.restore();
   for(let i=1;i<7;i++){
     const a=i*span,p=(u,z,d=1.15)=>bridgePoint(a+u,offset+side*d,z);
     const near=depth(ux,uy)>0?1:-1;
     for(const sign of [-near,near]){
       const l=sign*1.72;
       face([p(l,-7.35,.04),p(0,-7.35,1.85),p(0,-2.95,1.85),p(l,-2.95,.04)],sign<0?'#989e91':'#bcbca8','#797f74');
       if(fine)for(let z=-6.6;z<-3;z+=.88)stroke3([p(l,z,.04),p(0,z,1.85)],'#888f82',.28);
     }
     // Close the ends of the pier cap and shield housing in oblique views.
     const edge=near*1.96;
     face([p(edge,-3.4,0),p(edge,-3.4),p(edge,-2.8),p(edge,-2.8,0)],'#a9a693','#808678');
     face([p(-1.96,-2.8,0),p(1.96,-2.8,0),p(1.96,-2.8),p(-1.96,-2.8)],'#e0d8c2',null);
     face([p(near*1.38,-2.8,0),p(near*1.38,-2.8),p(near*1.15,0),p(near*1.15,0,0)],'#345e51',green);
     face([p(-1.15,0,0),p(1.15,0,0),p(1.15,0),p(-1.15,0)],mint,green);
     face([p(-1.96,-3.4),p(1.96,-3.4),p(1.96,-2.8),p(-1.96,-2.8)],'#d4cbb2','#808678');
     face([p(-1.38,-2.8),p(1.38,-2.8),p(1.15,0),p(-1.15,0)],green);
     face([p(-.79,-.49),p(.79,-.49),p(.68,-1.8),p(0,-2.33),p(-.68,-1.8)],gilt,green);
     face([p(-.53,-.74),p(.53,-.74),p(.43,-1.63),p(0,-1.97),p(-.43,-1.63)],'#9c5544',null);
   }
   face([bridgePoint(0,-width),bridgePoint(length,-width),bridgePoint(length,width),bridgePoint(0,width)],lighting.night?'#465568':'#c6c8ba','#768d80');
   for(const side of [-1,1]){
     stroke3([bridgePoint(0,side*(width-2.8)),bridgePoint(length,side*(width-2.8))],'#ede7d5',2.2);
   }
   railing(-frontSide());
 }

 const exterior=landmarkMesh(surroundings,ctx,project,depth,lighting);
 // One continuous gravel surface across the edge of the detail map.
 const parade=groundPath(surroundings.parade),grit=new Path2D(),grain=random(42569582);
 for(let i=0;i<1450;i++){
   grit.rect(-190+grain()*160,358+grain()*194,.35+grain()*.65,.35);
 }
 function drawGround(time){
   ctx.save();plane(0,0,0,1,0,false);drawBaseMap();
   ctx.clip(ground);ctx.clip(land,'evenodd');
   ctx.fillStyle=lighting.night?'#485268':'#e4deca';ctx.fill(ground);
   ctx.save();
   ctx.fillStyle=lighting.night?'#535369':'#d9c6a7';ctx.fill(parade);
   ctx.strokeStyle=lighting.night?'#656477':'#bcac91';ctx.lineWidth=.55;ctx.stroke(parade);
   ctx.clip(parade);ctx.fillStyle='#927e614d';ctx.fill(grit);ctx.restore();
   for(const layer of layers){
     ctx.fillStyle=lighting.night?nightGround[layer.fill]:layer.fill;ctx.strokeStyle=layer.stroke?(lighting.night?'#455c70':layer.stroke):'transparent';ctx.lineWidth=.45;
     for(const path of layer.paths){ctx.fill(path,'evenodd');if(layer.stroke)ctx.stroke(path)}
   }
   ctx.restore();riverAndBridge(time);
 }
 // Detail the mapped footprints without replacing the street network.
 // Coordinates are metres east and north of the scene origin.
 function addLondonDetails(){
   const slate=palaceSlate;
   const tau=2*Math.PI,bronze=['#506963','#293f3f'],lead=['#586673','#3b4b57'];
   const stone=['#e7d7b5','#c6b696'],chalk=['#f6edd6','#d9cbb2'],copper=['#74a499','#49776f'];
   const blue=['#526f86','#395267'],red=['#cc393c','#962b37'],black=['#30383f','#192431'];
   const colours=new Map([[stone,['#bd905b','#896649']],[chalk,['#eac089','#977b63']],
     [copper,['#498584','#30595e']],[slate,['#27364f','#212e43']],[bronze,['#77938c','#384e56']]]);
   const tone=c=>lighting.night&&colours.has(c)?colours.get(c):c;
   const light=()=>lighting.night?'#ffe4a0':'#fff5d7';
   const ink=()=>lighting.night?'#263149':'#645f54';
   let fine=false;
   const mesh=masonry();
   let building=false;
   const centres=[];
   function site(x,y,paint){
     mesh.finishGroup();
     centres.push([x,y]);
     const base=buildingAt(x,y);
     if(base){
       mesh.footprint(base.building);
       objects.splice(objects.indexOf(base),1);
     }
     building=fine=true;paint();building=fine=false;
   }
   const shape=(...args)=>building?mesh.solid(...args):block(...args);
   const buildingAt=(x,y)=>objects.find(o=>o.building&&Math.hypot(o.x-x,o.y-y)<1);
   function place(x,y,r,paint,limit=0,base=null){
     // The roof and its original footprint must sort as a single object.
     const drawBase=base?.draw;
     const object=base??{x,y,streetFurniture:r<20};
     if(!base)objects.push(object);
     else delete object.bounds; // the flag and roof extend beyond the base
     object.draw=function(time){
       drawBase?.(time);
       const m=ctx.getTransform(),s=m.a;
       if(s<limit)return;
       const [u,v]=project(x,y),cx=m.e+s*u,cy=m.f+s*v,pad=4*r*s;
       if(cx< -pad||cy< -pad||cx>ctx.canvas.width+pad||cy>ctx.canvas.height+pad)return;
       fine=s>.72;
       ctx.save();ctx.lineJoin='round';ctx.lineCap='round';paint(time);ctx.restore();
     };
   }
   function rect(x,y,w,d,a=0){
     const c=Math.cos(a),s=Math.sin(a);
     return [[-w,-d],[w,-d],[w,d],[-w,d]].map(([u,v])=>[x+(u*c-v*s)/2,y+(v*c+u*s)/2]);
   }
   function box(x,y,z,w,d,h,c,detail=null,a=0){
     const t=tone(c);shape(rect(x,y,w,d,a),z,z+h,t,t[0],detail);
   }
   function roof(x,y,z,w,d,h,c=slate,a=0){
     const t=tone(c);
     shape(rect(x,y,w,d,a),z,z+h,t,t[0],null,rect(x,y,Math.max(.4,w-Math.min(w,d)*.76),d*.22,a));
   }
   function round(x,y,z,r,h,c,top=r,n=12,angle=0){
     const ring=radius=>Array.from({length:n},(_,i)=>[x+radius*Math.cos(angle+tau*i/n),y+radius*Math.sin(angle+tau*i/n)]);
     const base=ring(r),t=tone(c);
     shape(base,z,z+h,t,t[0],null,top===r?base:ring(top));
   }
   function line(from,to,col,w){
     if(!building)return stroke3([from,to],col,w);
     const [x,y,z]=from,r=w/6.7;
     const beam=dx=>[[x-dx,y,z],[x+dx,y,z],[to[0]+dx,to[1],to[2]],[to[0]-dx,to[1],to[2]]];
     mesh.panel(beam(r),col);
     mesh.panel([[x,y-r,z],[x,y+r,z],[to[0],to[1]+r,to[2]],[to[0],to[1]-r,to[2]]],col);
   }
   const panels=unionFlagPanels();
   // Cache the same artwork for canvas landmarks, including the Palace mast.
   const cloth=document.createElement('canvas');
   cloth.width=360;cloth.height=180;
   const paint=cloth.getContext('2d');
   paint.scale(6,6);paint.fillStyle='#fff';paint.fillRect(0,0,60,30);
   for(const [points,colour] of panels){
     if(colour==='#ffffff')continue;
     paint.beginPath();
     for(const [x,y] of points)paint.lineTo(x,y);
     paint.fillStyle=colour;paint.fill();
   }
   function flyFlag(x,y,top,size,direction=1){
     ctx.save();plane(x,y,top,direction,0,true);
     ctx.scale(size,-size);
     ctx.drawImage(cloth,0,0,4,2);
     ctx.restore();
   }
   function flag(x,y,z,size=1,direction=1){
     const top=z+8*size;
     line([x,y,z],[x,y,top],light(),1.15);
     if(!building)return flyFlag(x,y,top,size,direction);
     for(const [points,colour] of panels){
       mesh.panel(points.map(([u,v])=>[x+1.15/6.7+u*size/15,y,top-v*size/15]),colour);
     }
   }
   // The Palace already includes the pole at the centre of Victoria Tower.
   const palace=landmarkMesh(geo.palace,ctx,project,depth,lighting);
   const mast=palace.location(-51.49,-160.73);
   objects.push({...palace,draw(){
     palace.draw();
     flyFlag(...mast,102,1.65);
   }});
   function dial(x,y,z,r,dx,dy,rose=false){
     const p=(i,k=1)=>[x+dx*r*k*Math.cos(tau*i/48),y+dy*r*k*Math.cos(tau*i/48),z+r*k*Math.sin(tau*i/48)];
     const ink=rose?chalk[0]:lead[1];
     mesh.panel(Array.from({length:48},(_,i)=>p(i)),rose?'#5d7784':'#fff6df');
     for(let i=0;i<48;i++){
       mesh.edge(p(i),p(i+1),ink);
       if(rose)mesh.edge(p(i,.42),p(i+1,.42),ink);
       if(i%4===0)mesh.edge(p(i,rose?0:.82),p(i),ink);
     }
     if(!rose)for(const i of [6,20])mesh.edge([x,y,z],p(i,.63),ink);
   }
   function tower(x,y,z,w,h){
     box(x,y,z,w,w,h,stone,'windows');
     for(const k of [.44,.73,1])box(x,y,z+k*h-.75,w+.7,w+.7,.85,chalk);
     for(const [u,v] of rect(x,y,w-.7,w-.7)){
       box(u,v,z,1.35,1.35,h+2,chalk);
       round(u,v,z+h+2,1,4,stone,.1,4);
     }
     if(fine)for(const side of [-1,1])for(let j=-2;j<=2;j++){
       box(x+j*w/6,y+side*w/2,z+h,.9,.75,1.25,chalk);
       box(x+side*w/2,y+j*w/6,z+h,.75,.9,1.25,chalk);
     }
   }
   // Westminster Abbey: aisles, clerestory, north transept, Lady Chapel and west towers.
   // The cloister and adjoining roofs overlap the Abbey in oblique views.
   const abbey=buildingAt(-49,-127),margaret=buildingAt(-2,-73);
   for(const o of [...objects])if(o.building&&o!==abbey&&o!==margaret&&o.x>-208&&o.x<35&&o.y>-256&&o.y< -55){
     mesh.footprint(o.building,true);objects.splice(objects.indexOf(o),1);
   }
   site(-49,-127,()=>{
     box(-55,-126,0,126,28,17,stone,'windows',-.085);
     box(-55,-126,17,124,15,13,chalk,'windows',-.085);
     roof(-55,-126,30,126,16,7,slate,-.085);
     for(const side of [-1,1])for(let j=0;j<12;j++){
       const x=-107+j*9,y=-126-(x+55)*.085;
       if(x>-59&&x< -24)continue;
       box(x,y+side*14,0,1.8,2.5,20,stone);
       // Embed both ends of the sloping stone buttress in the pier and nave.
       mesh.solid(rect(x,y+side*14,1.5,2),18.8,26,stone,chalk[0],null,
                  rect(x,y+side*6.4,1.5,2));
       if(fine)round(x,y+side*14,20,1,3,stone,.1,4);
     }
     // Leave a plain stone surround for both roses, splitting between window bays.
     box(-42,-126,0,26,66,28,stone,(wall,colour,axis)=>{
       if(axis===1)return mesh.panel(wall,colour,2);
       const y=wall[0][1];
       function section(left,right,base,top,style){
         mesh.panel([[left,y,base],[right,y,base],[right,y,top],[left,y,top]],colour,style);
       }
       section(-55,-29,0,16.6,1);
       section(-55,-48,16.6,28,1);
       section(-48,-36,16.6,28,0);
       section(-36,-29,16.6,28,1);
     });
     roof(-42,-126,28,66,26,9,slate,Math.PI/2);
     for(const y of [-92.9,-159.1])dial(-42,y,22,5,1,0,true);
     round(13,-132,0,13,23,chalk,13,10);
     round(13,-132,23,13,6,slate,7,10);
     for(let j=0;j<8;j++){
       const a=j*tau/8;round(13+13*Math.cos(a),-132+13*Math.sin(a),6,1.25,21,stone,1,6);
     }
     box(-118,-120,0,13,26,32,stone,'windows');
     for(const side of [-1,1])tower(-119,-120+side*10,0,11,63);
   });
   site(-2,-73,()=>{
     box(-1,-73,0,42,18,15,chalk,'windows');roof(-1,-73,15,44,19,6);
     tower(-20,-60,0,8,29);
   });
   function clock(x,y,z,w,c,angle=0){
     box(x,y,z,w,w,w,chalk,null,angle);
     const offset=w/2+.08;
     for(let i=0;i<4;i++){
       const a=angle+i*Math.PI/2,dx=Math.cos(a),dy=Math.sin(a);
       dial(x+offset*dx,y+offset*dy,z+w/2,w*.34,-dy,dx);
     }
     round(x,y,z+w,w*.62,2,c,w*.47,8,angle);
     round(x,y,z+w+2,w*.46,4,c,w*.4,8,angle);
     round(x,y,z+w+6,w*.51,5,c,.18,8,angle);
     line([x,y,z+w+11],[x,y,z+w+14],light(),1.5);
   }
   // Horse Guards and the sentry boxes facing the gravel parade.
   site(-26,468,()=>{
     for(const s of [-1,1])roof(-29-s*7,466+s*32,9,18,29,6,slate,.18);
     box(-35,466,9,19,32,7,chalk,'windows',.18);
     roof(-35,466,16,19,32,4,slate,.18);
     clock(-35,466,20,9,slate);
     for(const side of [-1,1]){
       const p=(u,h)=>[-35+side*12-.18*u,466+side*2.16+.984*u,h];
       const arch=Array.from({length:17},(_,i)=>p(-3*Math.cos(i*Math.PI/16),5+3*Math.sin(i*Math.PI/16)));
       mesh.panel([p(-3,0),...arch,p(3,0)],'#273640');
     }
     for(const y of [454,478]){box(-54,y,0,2,2,3,black);roof(-54,y,3,2.4,2.4,1)}
   });
   function fence(x,y,dx,dy,z,h){
     const count=Math.ceil(Math.hypot(dx,dy)/.62);
     for(let i=0;i<=count;i++){
       const a=x+dx*i/count,b=y+dy*i/count;
       line([a,b,z],[a,b,z+h],black[1],.72);
     }
     for(const k of [.3,.86])line([x,y,z+k*h],[x+dx,y+dy,z+k*h],black[1],1);
   }
   place(-58,326,37,()=>{
     roof(-59,326,15,32,39,4);flag(-59,327,19,1.3);
     if(depth(0,-1)>0){
       box(-56,306.8,0,2.6,.6,3.8,chalk);box(-56,306.35,0,1.8,.36,3.3,black);
       const [u,v]=project(-56,306.1,2.5);ctx.fillStyle=light();ctx.textAlign='center';ctx.font='bold 1.6px Georgia';ctx.fillText('10',u,v);
       if(fine){fence(-72,305,14,0,0,1.6);fence(-54,305,10,0,0,1.6)}
     }
   },0,buildingAt(-59,327));
   place(24,313,14,()=>{fence(23,305,2,16,0,3.2);for(const y of [305,313,321])box(24,y,0,.85,.85,3.7,black)},.8);
   // A hipped roof follows four surveyed corners, including tapered wings.
   // Order the two short ends across the ridge, then back along the far edge.
   function hip(a,b,c,d,z,h,material=slate){
     const mid=([x,y],[u,v])=>[(x+u)/2,(y+v)/2];
     const p=mid(a,b),q=mid(c,d);
     const ridge=(u,v)=>[u[0]*.91+v[0]*.09,u[1]*.91+v[1]*.09,z+h];
     const l=ridge(p,q),r=ridge(q,p);
     const [A,B,C,D]=[a,b,c,d].map(pt=>[...pt,z]);
     mesh.panel([A,B,l],material[1]);mesh.panel([B,C,r,l],material[0]);
     mesh.panel([C,D,r],material[1]);mesh.panel([D,A,l,r],material[1]);
     for(const [u,v] of [[A,l],[B,l],[C,r],[D,r],[l,r]])mesh.edge(u,v,'#737a79');
   }
   function column(x,y,z,h,r){
     round(x,y,z,r*1.36,.65,stone,r*1.36,8);
     round(x,y,z+.65,r,h-1.5,chalk,r*.85,10);
     round(x,y,z+h-.85,r*.85,.52,stone,r*1.32,10);
     round(x,y,z+h-.33,r*1.36,.33,chalk,r*1.36,8);
   }
   // County Hall. Keep the roof inside the riverside curve and leave the
   // three open courts clear, with separate ridges over the cross wings.
   site(544,160,()=>{
     for(const corners of [
       [[483,54],[504,50],[514,134],[493,139]],
       [[500,192],[521,191],[529,273],[511,277]],
       [[538,43],[559,39],[615,257],[592,261]],
       [[495,52],[499,87],[568,74],[559,39]],
       [[506,127],[510,146],[582,132],[577,113]],
       [[516,174],[518,198],[596,183],[591,159]],
       [[523,219],[524,234],[604,218],[600,204]],
       [[525,254],[528,274],[615,257],[611,238]]
     ])hip(...corners,18,7,slate);
     // Slate returns and a continuous cornice above the curved arcade.
     const arc=(i,r)=>{const t=i*.155;return [484+r*Math.cos(t)+4*Math.sin(t),164+r*Math.sin(t)]};
     for(let i=-8;i<=8;i++){
       column(...arc(i,29),3,14.4,.95);
       if(i===8)break;
       const bay=[arc(i,27),arc(i+1,27),arc(i+1,34),arc(i,34)];
       mesh.solid(bay,17.4,18.8,stone,chalk[0]);
       mesh.solid(bay,18.8,19.25,chalk,chalk[0]);
       mesh.panel([[...arc(i,29),19.25],[...arc(i+1,29),19.25],[...arc(i+1,42),24],[...arc(i,42),24]],slate[0]);
     }
     // Join the clock pavilion to the rear range and cap the river terrace.
     hip([543,138],[552,191],[587,184],[578,133],18,5,slate);
     // Keep the clock and its plinth on the pavilion ridge, facing the arcade.
     const pavilion=[539,159],bearing=-.19;
     box(...pavilion,18,33,42,4,stone,null,bearing);
     roof(...pavilion,22,34,43,5,slate,bearing);
     box(...pavilion,23,14,14,4,stone,null,bearing);
     box(...pavilion,27,15,15,1,chalk,null,bearing);
     clock(...pavilion,28,9,slate,bearing);
     const terrace=buildingAt(501,163);
     if(terrace){
       objects.splice(objects.indexOf(terrace),1);
       const rim=terrace.building.rings[0];
       mesh.solid(rim,0,3,stone,null,'windows');
       mesh.cap([rim],3,'#d7c9b0');
       for(let j=0;j<12;j++){
         const x=488+j*.54,y=143+j*3.8;
         box(x,y,3,.7,.7,1.25,chalk);
         if(j<11)box(x+.27,y+1.9,3.85,.46,3.9,.25,stone,null,-.14);
       }
     }
     for(const [x,y] of [[493,68],[502,121],[514,209],[520,260],[553,58],[572,130],[587,195],[600,246]]){
       box(x,y,21,2.8,3.2,5.2,stone,null,-.18);
       box(x,y,26.2,3.4,3.8,.7,chalk,null,-.18);
     }
     for(const [x,y] of [[483,54],[501,192]])for(let i=0;i<6;i++){
       const v=y+9+i*11,u=x+(v-y)*.13+3.6;
       box(u,v,18,5,3.8,3.1,chalk,'windows',-.13);
       roof(u,v,21.1,5.4,4.2,1.6,slate,-.13);
     }
     flag(498,91,25);flag(515,233,25);
   });
   // National Gallery. All portico details share the facade's local axes.
   site(-107,893,()=>{
     const angle=.23,c=Math.cos(angle),s=Math.sin(angle);
     const at=(u,v)=>[-107+c*u-s*v,887+s*u+c*v];
     const slab=(u,v,z,w,d,h,m,detail)=>box(...at(u,v),z,w,d,h,m,detail,angle);
     const pitch=(u,v,z,w,d,h,m)=>roof(...at(u,v),z,w,d,h,m,angle);
     const glass=['#adc2c2','#728b92'];
     slab(0,0,0,125,26,18,chalk,'windows');
     for(const z of [1,6,16.7,18])slab(0,0,z,126,27,z===18?.9:.45,stone);
     pitch(0,0,18.9,124,26,4.2,slate);
     for(const sign of [-1,1]){
       const u=sign*52;
       slab(u,-1,0,20,29,20,stone,'windows');
       slab(u,-1,19.5,21,30,1,chalk);
       pitch(u,-1,20.5,21,30,4,slate);
       for(const j of [-1,1])slab(u+j*9,-15.6,0,1.45,1.5,19.5,chalk);
       round(...at(u,-1),23,4,2,stone);
       round(...at(u,-1),25,4.6,3,slate,2.5);
       round(...at(u,-1),28,1,1.6,chalk);
     }
     // Glazed roof lights sit above the low rear exhibition halls.
     slab(0,27,0,109,30,18,stone,'windows');
     slab(0,27,17.5,110,31,.65,chalk);
     slab(0,27,18.15,109,30,.35,slate);
     for(const u of [-42,-21,0,21,42]){
       slab(u,27,18.5,17,23,.7,slate);
       pitch(u,27,19.2,16,22,3.4,glass);
     }
     for(let j=0;j<6;j++)slab(0,-19+j*.55,j*.4,40-j*.65,15-j*1.1,.4,stone);
     slab(0,-13.2,2.4,34,.8,14.6,lead);
     for(const u of [-9,0,9]){
       slab(u,-13.8,2.4,5,.6,9,stone);
       slab(u,-14.2,2.4,4,.4,8,bronze);
     }
     for(let j=0;j<8;j++)column(...at((j-3.5)*4.45,-19.5),2.4,14.6,1.24);
     slab(0,-16,17,37,11,2.4,stone);
     slab(0,-16,19.4,38,12,.65,chalk);
     const front=[...at(0,-22),26],back=[...at(0,-8),26];
     for(const sign of [-1,1]){
       const end=[...at(sign*19,-22),20.05];
       mesh.panel([end,front,back,[...at(sign*19,-8),20.05]],slate[0]);
       line(end,front,chalk[0],4);
     }
     mesh.panel([[...at(-19,-22),20.05],[...at(19,-22),20.05],front],stone[0]);
     const dome=at(0,6);
     round(...dome,18,12,9,stone,12,24);
     for(let i=0;i<16;i++){
       const t=i*tau/16;
       column(dome[0]+12*Math.cos(t),dome[1]+12*Math.sin(t),21,6,.64);
     }
     for(const [z,r,h,top,m] of [[27,13.6,1.1,13.6,chalk],[28.1,13,4,11.8,slate],[32.1,11.8,4,8.8,slate],[36.1,8.8,2.8,4,slate],[38.9,4,1,4,stone],[39.9,3,3,3,chalk],[42.9,3.5,2,1,slate],[44.9,.6,2,.2,bronze]])round(...dome,z,r,h,m,top,24);
   });
   function fountain(x,y){
     place(x,y,17,()=>{
       round(x,y,0,13,1,chalk,13,20);round(x,y,1,12,.15,lighting.night?blue:copper,12,20);
       round(x,y,1,2.2,4,bronze,1);round(x,y,5,1,1.5,bronze,4);
       for(let j=0;j<8;j++){
         const a=j*tau/8;stroke3([[x,y,6],[x+2*Math.cos(a),y+2*Math.sin(a),8],[x+5*Math.cos(a),y+5*Math.sin(a),1.5]],lighting.night?'#92cbdc':'#effbf4',1.15);
       }
     });
   }
   fountain(-117,824);fountain(-69,836);
   function figure(x,y,z,k=1,pose=0){
     const p=(a,b,h)=>[x+k*a,y+k*b,z+k*h];
     const metal=tone(bronze);
     for(const s of [-1,1])line(p(0,0,1.2),p(.23*s,0,0),metal[1],1.45*k);
     round(x,y,z+.85*k,.45*k,1.23*k,bronze,.32*k,6);
     for(const s of [-1,1])line(p(0,0,1.9),p(.55*s,.18,pose===1?2.14:1.2),metal[0],1.2*k);
     round(x,y,z+2.08*k,.26*k,.54*k,bronze,.25*k,6);
     if(pose===2)line(p(.55,.18,1.4),p(.7,.22,0),metal[1],.65*k);
   }
   site(-85,797,()=>{
     for(let j=0;j<4;j++)box(-85,797,j*.65,19-j*3,19-j*3,.65,stone);
     box(-85,797,2.6,7,7,7,bronze);round(-85,797,9.6,3.8,2,chalk,3);
     round(-85,797,11.6,2.1,33,stone,1.65);round(-85,797,44.6,2,2.2,bronze,3);
     box(-85,797,46.8,5,5,1,chalk);figure(-85,797,47.8,1.85);
     for(const [x,y] of rect(-85,797,15,15)){
       const s=Math.sign(x+85);box(x,y,1,5,3,1,stone);box(x,y,2,3.8,1.8,1.3,bronze);
       round(x+s*1.4,y,3,1,1.6,bronze,.8,7);
       for(const side of [-1,1])box(x+2*s,y+side*.65,2,2,.48,.45,bronze);
     }
   });
   // Trees along the cloister, churchyard and inner colonnade can land on
   // either side of a wall. Keep their crowns in the same depth pass.
   const treesInMesh=new Set();
   building=true;
   for(const [west,east,south,north] of [[-183,36,-237,-38],[480,625,40,280]]){
     mesh.finishGroup();
     geo.trees.forEach(([x,y],i)=>{
       if(x<=west||x>=east||y<=south||y>=north)return;
       treesInMesh.add(i);
       const h=(9+6*random(i+119)())/2.88;
       const leaves=['#acbc98','#99ac88'];
       round(x,y,0,.3,h,['#807963','#746b57'],.25,5);
       round(x,y,h-1.4,.9,1.5,leaves,2,9);
       round(x,y,h+.1,2,1.65,leaves,.75,9);
     });
   }
   building=false;
   const sites=landmarkMesh(mesh.build(),ctx,project,depth,lighting);
   // Parliament Square: Churchill, Mandela and Gandhi.
   for(const [x,y,k,pose] of [[18.7,32.2,1.42,2],[-37.8,-14.2,1.1,1],[-41.3,1.6,1.04,2]]){
     place(x,y,9,()=>{box(x,y,0,2.7,2.7,1.9,stone);figure(x,y,1.9,k,pose)});
   }
   place(204.5,60,10,()=>{
     box(204.5,60,0,4.5,5,2.4,stone);
     for(const y of [59,61]){
       box(205,y,3.5,2.7,1,1.1,bronze);
       for(const s of [-1,1])line([205+s,y,4],[205+1.4*s,y,2.4],tone(bronze)[1],1.5);
       line([206,y,4],[206.5,y,5.4],tone(bronze)[0],3);box(206.7,y,5.1,.9,.5,.55,bronze);
     }
     box(203,60,3.2,1.6,2,1,bronze);figure(203,60,4,1.22,1);
     line([203.6,60,6.3],[204,60,8.6],ink(),.85);
   });
   place(42,235.5,16,()=>{
     for(let i=0;i<3;i++)box(42,235.5,i*.48,6-i,8-i,.48,stone);
     box(42,235.5,1.44,3.2,5.7,8.2,chalk);box(42,235.5,9.64,3.6,6,.65,stone);
     box(42,235.5,10.29,2.4,4.7,.86,chalk);
     const side=depth(1,0)>0?1:-1;
     const step=depth(0,1)>0?2:-2;
     for(const y of [235.5-step,235.5,235.5+step])flag(42+1.8*side,y,3,.49,side);
   });
   for(const [x,y] of [[-3,70],[-44,74],[14,84],[16,100],[207.6,140],[207.4,138]]){
     place(x,y,5,()=>{
       box(x,y,0,1.12,1.12,2.5,red);roof(x,y,2.5,1.22,1.22,.28,red);
       for(const side of [-1,1])for(const [dx,dy] of [[side,0],[0,side]]){
         if(depth(dx,dy)<=0)continue;
         ctx.save();plane(x+.57*dx,y+.57*dy,0,-dy,dx,true);
         ctx.fillStyle=light();ctx.fillRect(-.43,2.13,.86,.22);
         ctx.fillStyle=lighting.night?'#ffb960':'#859897';
         for(let j=0;j<6;j++)for(let i=-1;i<=1;i++)ctx.fillRect(i*.29-.12,.23+j*.31,.24,.26);
         ctx.restore();
       }
     },.65);
   }
   for(const [x,y] of [[123,61],[171,61],[78,52]]){
     place(x,y,6,()=>{
       line([x,y,0],[x,y,4.2],ink(),1.3);
       const [u,v]=project(x,y,4);ctx.beginPath();ctx.arc(u,v,2,0,tau);ctx.strokeStyle='#e0363d';ctx.lineWidth=1.1;ctx.stroke();
       ctx.fillStyle='#173e83';ctx.fillRect(u-3,v-.72,6,1.44);ctx.fillStyle='#fff';ctx.fillRect(u-1.8,v-.14,3.6,.28);
     },.65);
   }
   // Twin Golden Jubilee footbridges flank the railway crossing.
   place(440,622,210,()=>{
     const p=(t,d,z)=>[286+290*t+d*.445,675-143*t+d*.896,z];
     const near=depth(.445,.896)>0?1:-1;
     for(const side of [-near,near]){
       if(side===near){
         face([p(0,12,4),p(1,12,4),p(1,36,4),p(0,36,4)],lighting.night?'#303d56':'#687674');
         for(let j=0;j<5;j++)line(p(0,14+j*5,4),p(1,14+j*5,4),lighting.night?'#465568':'#7d8782',1.6);
       }
       const d=side===1?47:0;
       line(p(0,d,5),p(1,d,5),ink(),14);line(p(0,d,5),p(1,d,5),tone(chalk)[0],11);
       for(let j=0;j<7;j++){
         const t=(j+.5)/7,tip=p(t,d+side*9,30);
         line(p(t,d,0),p(t,d,5),tone(stone)[0],8);
         line(p(t,d,5),tip,light(),3.2);
         for(let k=-4;k<=4;k++)line(tip,p(t+k/56,d,5),light(),fine?.95:1.3);
       }
     }
   });
   // Use the same simulation clock as the march and Eye, below both decks.
   const traffic=[[175,-4.2,true],[810,-4.2,false],[-128,5,true],[480,5,false]];
   function drawBoats(time){
     for(const [start,speed,ferry] of traffic){
       const {x,y,a,opacity}=boatPose(time,start,speed);
       if(!opacity)continue;
       ctx.save();ctx.globalAlpha*=opacity;
       const c=Math.cos(a),s=Math.sin(a),p=(u,v,z)=>[x+u*c-v*s,y+v*c+u*s,z-6.8];
       const l=ferry?17:12;
       for(const side of [-1,1])line(p(-l,side*3,0),p(-l-11,side*5,0),lighting.night?'#577186':'#d5ebe5',1.2);
       const hull=[[-l,-3],[l-4,-3],[l,0],[l-4,3],[-l,3]].map(([u,v])=>p(u,v,0).slice(0,2));
       block(hull,-6.8,-5.4,blue,light());box(x,y,-5.4,l*1.52,5,2,blue,null,a);
       box(x,y,-3.4,l*1.6,5.6,.5,chalk,null,a);
       if(!ferry)box(x,y,-2.9,8,4,2,stone,'windows',a);
       for(const side of [-1,1])if(depth(-s*side,c*side)>0)for(let j=-l*.67;j<l*.69;j+=2.4)
         line(p(j,side*2.53,2.6),p(j+1.8,side*2.53,2.6),light(),1.65);
       ctx.restore();
     }
   }
   return {sites,drawBoats,centres,treesInMesh};
 }

 // Nelson's Column replaces the low block created from its mapped plinth.
 const objects=geo.buildings.filter(b=>Math.hypot(b.center[0]+85.21,b.center[1]-796.94)>1).map(b=>{
   const ring=b.rings[0];
   const ridge=b.pitched?ring.map(([x,y])=>[b.center[0]+.77*(x-b.center[0]),b.center[1]+.62*(y-b.center[1])]):null;
   const bounds=boundsOf(ring,b.height+(ridge?4.4:0));
   return {x:b.center[0],y:b.center[1],building:b,bounds,draw(){
     if(lighting.night)block(ring,0,b.height,['#616981','#4b536a'],'#303d56','windows');
     else block(ring,0,b.height,['#d6c2a2','#b3aa90'],'#99a09a','windows');
     if(ridge)block(ring,b.height,b.height+4.4,lighting.night?['#34425b','#26334c']:['#76847d','#697872'],lighting.night?'#283651':'#83908b',null,ridge);
   }};
 });
 objects.push({x:(b0[0]+b1[0])/2,y:(b0[1]+b1[1])/2,draw:()=>railing(frontSide())});
 const {sites,drawBoats,centres,treesInMesh}=addLondonDetails();
 objects.push(londonEye(ctx,project,depth,lighting));
 geo.trees.forEach(([x,y],i)=>{
   if(treesInMesh.has(i))return;
   const rng=random(i+119),h=9+6*rng();
   const leaves=['#99ac88','#acbc98','#b8c8a2'],nightLeaves=['#204553','#275460','#39656a'];
   objects.push({x,y,bounds:{x,y,rx:4,ry:4,h:9},draw(){
     const [u,v]=project(x,y);ctx.save();ctx.translate(u,v);
     ctx.fillStyle='#929b8055';ctx.beginPath();ctx.ellipse(2,0,8,3,0,0,Math.PI*2);ctx.fill();
     ctx.fillStyle=lighting.night?'#393949':'#807963';ctx.fillRect(-1,-h,2,h);
     for(const [j,dx,dy,r] of [[0,-3,-1,5.5],[1,3,-1,5.8],[2,0,-4,6.5]]){
       ctx.fillStyle=(lighting.night?nightLeaves:leaves)[(i+j)%3];ctx.beginPath();ctx.arc(dx,dy-h,r,0,Math.PI*2);ctx.fill();ctx.strokeStyle=lighting.night?'#1a3648':'#889980';ctx.lineWidth=.6;ctx.stroke();
     }
     ctx.restore();
   }});
 });
 // The Whitehall courtyard trees and gatehouses sit behind the surrounding
 // 3D walls. Draw them first so they cannot float over the roofs on rotation.
 const courts=objects.filter(({x,y,streetFurniture})=>streetFurniture||(x>=-170&&x<=24&&y>=70&&y<=303));
 // The depth pass is shared by distant sites. Sort the surrounding
 // illustration against its local landmark, not one city-wide midpoint.
 const sceneryObjects=objects.filter(o=>!courts.includes(o));
 for(const o of sceneryObjects){
   const distance=([x,y])=>(x-o.x)**2+(y-o.y)**2;
   o.nearest=centres.reduce((a,b)=>distance(a)<distance(b)?a:b);
 }
 return {drawGround,exterior,sites,courts,objects:sceneryObjects};
}

const portraitPhone=(w,h)=>w<=540&&w<h*.8;
function streetScaleFor(w,h){
 if(portraitPhone(w,h))return Math.min(w/1950,h/2600);
 return w<h*.8?Math.min(w/2200,h/1740):Math.min(w/3150,h/2080);
}
// Place the bridge midpoint below the title card. Invert the opening projection
// once per resize so panning, rotation and tracking keep their existing anchors.
export function phoneOpening(w,h,bridge){
 const angle=-1,scale=streetScaleFor(w,h);
 // Narrow screens wrap the petition title onto extra lines.
 const compact=Math.max(0,Math.min(1,(375-w)/55));
 const targetX=w*(.558-.073*compact),targetY=h*(.647+.048*compact);
 const u=(targetX-w*.5)/(3.35*scale),v=((targetY-h*.51)/scale-72)/1.7;
 const [x,y]=bridge.start.map((value,i)=>(value+bridge.end[i])/2);
 return {angle,scale,x:x-Math.cos(angle)*u+Math.sin(angle)*v,
                     y:y+Math.sin(angle)*u+Math.cos(angle)*v};
}
export async function atlas(onZoom,onMarcher,initialAssembly){
 const canvas=document.querySelector('#map'),ctx=canvas.getContext('2d'),paper=document.querySelector('#paper');
 async function geometry(path){
   const response=await fetch(path);
   if(!response.ok)throw Error('The map geometry could not be loaded.');
   return response.json();
 }
 // Use the same versioned URLs as the preloads, including after a map rebuild.
 const asset=id=>document.getElementById(id).href;
 const art=new Image();art.src=asset('citizensAsset');
 const baseMap=new Image();baseMap.src=asset('baseAsset');
 const [assembly,geo]=await Promise.all([initialAssembly,geometry(asset('groundAsset'))]);
 // Keep these fixed obstacles in the shared live and historical clearance field.
 geo.flow.bridgeStatue=[204.5,60,2.8,3];
 geo.flow.obstacles=[[42,235.5,3.5,4.6],[-117,824,13.4],[-69,836,13.4],[-85,797,11,11],
   [18.7,32.2,1.8,1.8],[-37.8,-14.2,1.8,1.8],[-41.3,1.6,1.8,1.8],geo.flow.bridgeStatue,
   [-3,70,1],[-44,74,1],[14,84,1],[16,100,1],[207.6,140,1],[207.4,138,1],
   [123,61,.65],[171,61,.65],[78,52,.65],[24,313,1.6,8.6]];
 // Placement only needs the street data. Run it alongside image decoding,
 // Palace inflation and GPU setup, even when the artwork arrives last.
 const crowd=signatureMarch(geo,art);
 if(assembly)crowd.set(assembly.id,assembly.signatures??0,false);
 // Inflate each losslessly packed array once, before uploading the Palace mesh.
 const palaceReady=Promise.all(['planes','steps'].map(async key=>{
   const compressed=geo.palace[key+'Z'];
   const value=compressed??geo.palace[key];
   const bytes=mapBytes(value);
   if(compressed){
     const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
     geo.palace[key]=new Uint8Array(await new Response(stream).arrayBuffer());
     delete geo.palace[key+'Z'];
   }else geo.palace[key]=bytes;
 }));
 // The preloads are already in flight. Allow a paint between expensive GPU tasks.
 const [surroundings]=await Promise.all([geometry(asset('contextAsset')),palaceReady,
   baseMap.decode(),art.decode().catch(()=>{}).then(()=>crowd.prepareRenderer())]);
 await new Promise(resolve=>setTimeout(resolve,0));
 const reduced=matchMedia('(prefers-reduced-motion: reduce)');
 const homeAngle=()=>paper.clientWidth<paper.clientHeight*.8?-1.30:-.72;
 const orbitPeriod=240;
 const xs=geo.ground.map(p=>p[0]),ys=geo.ground.map(p=>p[1]);
 const tileX=(Math.max(...xs)+Math.min(...xs))/2,tileY=(Math.max(...ys)+Math.min(...ys))/2;
 let overview=false,centreX=257,centreY=0;
 const dx=Math.max(...xs)-Math.min(...xs),dy=Math.max(...ys)-Math.min(...ys),span=Math.hypot(dx,dy);
 let angle=homeAngle(), cosine=Math.cos(angle), sine=Math.sin(angle);
 let orbit=!reduced.matches, playing=!reduced.matches;
 let zoom=1,pan=[0,0],scale=1,ox=0,oy=0,W=1,H=1;
 let marchTime=0,last=0,press=null,resumeAt=0;
 let aid=assembly?.id??1;
 let liveView=null,following=false,flight=null;
 function depth(x,y){return -x*sine-y*cosine}
 function proj(x,y,z=0){
   const dx=x-centreX,dy=y-centreY;
   return [(dx*cosine-dy*sine)*3.35,depth(dx,dy)*1.7-z*2.88];
 }
 const nightButton=document.querySelector('#nightMode');
 const quickNight=document.querySelector('#quickNight');
 const lighting={night:false};
 function applyLighting(){
   nightButton.setAttribute('aria-pressed',String(lighting.night));
   quickNight.setAttribute('aria-pressed',String(lighting.night));
   quickNight.title=lighting.night?'Switch to day mode':'Switch to night mode';
   paper.classList.toggle('night',lighting.night);
 }
 try{lighting.night=localStorage.getItem('common-ground:night')==='1'}catch{}
 applyLighting();
 nightButton.onclick=quickNight.onclick=()=>{
   lighting.night=!lighting.night;applyLighting();
   try{
     if(lighting.night)localStorage.setItem('common-ground:night','1');
     else localStorage.removeItem('common-ground:night');
   }catch{}
   draw();
 };
 const scene=scenery(geo,surroundings,baseMap,ctx,proj,depth,lighting);
 const [west,south,east,north]=surroundings.bounds;
 function cameraCenter(){return [W*.5,H*.51]}
 function streetScale(){return streetScaleFor(W,H)}
 function playbackPosition(){
   if(flight.started===null){
     if(following)return flight.start;
     flight.started=performance.now();
   }
   return flight.start+(performance.now()-flight.started)/flight.step;
 }
 function followCrowd(){
   if(!following)return false;
   flight.bounds??=crowd.timelineBounds(flight.counts);
   if(!flight.bounds)return false;
   flight.started??=performance.now();
   const lastDay=flight.bounds.length-1;
   const day=Math.min(lastDay,playbackPosition());
   if(day===flight.day&&flight.width===W&&flight.height===H)return false;
   Object.assign(flight,{day,width:W,height:H});
   const c=Math.abs(cosine),s=Math.abs(sine);
   function logScale(b){
     const width=c*b.width+s*b.height,height=s*b.width+c*b.height;
     return Math.log(Math.min(3.6,W*.84/(3.35*(width+16)),H*.76/(1.7*(height+16)+5)));
   }
   // Overlap several days of each change so large jumps in signatures ease in
   // ahead of time. A steady log-scale component keeps quiet days moving too.
   const first=flight.bounds[0],end=flight.bounds[lastDay];
   let size=logScale(first);
   centreX=first.x;centreY=first.y;
   let previous=size;
   for(let i=1;i<=lastDay;i++){
     const before=flight.bounds[i-1],after=flight.bounds[i];
     const from=Math.max(0,i-5),to=Math.min(lastDay,i+4);
     const t=Math.max(0,Math.min(1,(day-from)/(to-from)));
     const weight=t*t*(3-2*t);
     const next=logScale(after);
     size+=(next-previous)*weight;
     centreX+=(after.x-before.x)*weight;
     centreY+=(after.y-before.y)*weight;
     previous=next;
   }
   const steady=logScale(first)+(logScale(end)-logScale(first))*day/lastDay;
   zoom=Math.exp(.76*size+.24*steady)/streetScale();
   setCamera();return true;
 }
 function startFollowing(counts,start,step){
   tracking=null;
   liveView??={overview,centreX,centreY,angle,zoom,pan:[...pan]};
   // Look along Bridge Street, between Portcullis House and Elizabeth Tower.
   angle=-2;cosine=Math.cos(angle);sine=Math.sin(angle);
   overview=false;pan=[0,0];following=true;
   if(flight?.paused&&flight.day!==null&&Math.floor(flight.day)===start){
     flight.start=flight.day;flight.started=performance.now();flight.paused=false;
   }else{
     flight={counts,start,step,started:null,bounds:null};
   }
   flight.day=null;
 }
 function restoreView(){
   if(!liveView)return;
   ({overview,centreX,centreY,angle,zoom,pan}=liveView);
   liveView=null;following=false;flight=null;cosine=Math.cos(angle);sine=Math.sin(angle);setCamera();
 }
 function setCamera(){
   const portrait=W<H*.8;
   const projectedWidth=Math.abs(cosine)*dx+Math.abs(sine)*dy;
   const projectedDepth=Math.abs(sine)*dx+Math.abs(cosine)*dy;
   if(!overview){scale=streetScale()*zoom}
   else scale=(portrait?Math.min(W/(projectedWidth*3.56),H/(projectedDepth*1.85+300)):Math.min(W/(span*3.58),H/(span*2.25+240)))*zoom;
   // Keep every viewport corner inside the mapped ground throughout an orbit.
   const across=(W+4)/3.35,back=(H+4)/1.7;
   scale=Math.max(scale,Math.hypot(across,back)/Math.min(east-west,north-south));
   onZoom?.(scale/streetScale());
   const [cx,cy]=cameraCenter();
   const lift=liveView?0:72*scale;
   ox=cx+pan[0];oy=cy+lift+pan[1];
   const u=(W/2-ox)/(3.35*scale),v=(H/2-oy)/(1.7*scale);
   const x=centreX+cosine*u-sine*v,y=centreY-sine*u-cosine*v;
   const hx=(Math.abs(cosine)*across+Math.abs(sine)*back)/(2*scale);
   const hy=(Math.abs(sine)*across+Math.abs(cosine)*back)/(2*scale);
   const shiftX=x-Math.max(west+hx,Math.min(east-hx,x));
   const shiftY=y-Math.max(south+hy,Math.min(north-hy,y));
   ox+=(shiftX*cosine-shiftY*sine)*3.35*scale;
   oy+=depth(shiftX,shiftY)*1.7*scale;
   if(shiftX||shiftY)pan=[ox-cx,oy-cy-lift];
 }
 const budget=new RenderBudget();
 function resolution(){
   const native=Math.min(devicePixelRatio||1,2);
   const d=Math.max(Math.min(native,.8),native*budget.quality);
   const w=Math.round(W*d),h=Math.round(H*d);
   if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
   ctx.setTransform(w/W,0,0,h/H,0,0);
 }
 function resize(){const b=paper.getBoundingClientRect();
   const phone=portraitPhone(b.width,b.height),wasPhone=portraitPhone(W,H);
   const untouched=!liveView&&!tracking&&zoom===1&&!pan.some(Boolean);
   const reframe=untouched&&!overview&&(phone||wasPhone);
   if(reframe){
     const home=phone?phoneOpening(b.width,b.height,geo.bridge):{angle:homeAngle(),x:257,y:0};
     centreX=home.x;centreY=home.y;
     if(phone!==wasPhone)angle=home.angle;
   }else if(untouched&&(W<H*.8)!==(b.width<b.height*.8))angle=homeAngle();
   cosine=Math.cos(angle);sine=Math.sin(angle);
   const keepScale=!reframe&&!overview&&!following&&!tracking&&W>1;
   W=b.width;H=b.height;
   if(keepScale)zoom=scale/streetScale();
   resolution();setCamera();draw();
   if(speaker!==null)placeSpeech()}
 const speech=document.getElementById('speech');
 let selected=null,tracking=null;
 // Snapshot of full public posts and replies. The markers are illustrative,
 // with no association between commenters and individual petition signatures.
 const discussion='https://state.com/discussions/a379c059-673c-41f5-a040-896d8134f810';
 // Parent posts outside the twelve mapped voices have no marker of their own.
 const extraParents={
  "funding-proposal": "This seems like a far too regressive a tax method for funding the BBC. They are reducing the cost for those who can already afford it, whilst making those who could never pay for the service suddenly have to pay a large amount annually. Additionally if they are to make it mandatory for all, why continue to collect the funds via the existing means of debt collectors? Surely that is a massive waste of funds, unless I have misunderstood this part."
};
 const samples=[
  {
    "id": "no-tv",
    "name": "Claire Harrison",
    "text": "Why should I pay for this? I dont have a TV or radio so why should I pay £150 for something i do not and cannot use when household bills are already stretching me?"
  },
  {
    "id": "income-fee",
    "parentId": "funding-proposal",
    "replyTo": "Benjamin Stephenson",
    "name": "Ali Gajani",
    "text": "In Sweden and Finland, the broadcaster fee is tied to income. It’s not a flat fee. I think that’s a more fair approach than what Andy “The PM” is trying to do here.",
    "avatar": "state-1.jpg"
  },
  {
    "id": "news-choice",
    "parentId": "public-trust",
    "replyTo": "Gabriel Furey",
    "name": "Ali Gajani",
    "text": "Shouldn’t people get to chose who they pay to get their news from ?",
    "avatar": "state-1.jpg"
  },
  {
    "id": "public-trust",
    "name": "Gabriel Furey",
    "text": "At a time when so many of us are suspicious of the media and misinformation spreads faster than ever, the BBC is one of the few sources most people across the UK still share and trust. £150 a year, or about 40p a day, seems a fair price to keep an independent public broadcaster that belongs to all of us, not to billionaires or advertisers.",
    "avatar": "state-2.jpg"
  },
  {
    "id": "bias",
    "parentId": "education",
    "replyTo": "Willow Martin",
    "name": "Alexander Asseily",
    "text": "I agree with most of your points but the BBC is far from being unbiased. If anything, the news is its weakest and most shameful output. I would agree however on other services like kids programs, tv shows, radio etc",
    "avatar": "state-3.jpg"
  },
  {
    "id": "soft-power",
    "name": "Liam Downer-Sanderson",
    "text": "The BBC has a soft power element and will provide the nation with a crucial communications line in a time of crisis (such as a mass cyberattack or wartime) and therefore we should keep it. However, its taxpayer funding should be limited to domestic news broadcasts, the BBC world service and BBC Parliament. I'd be open to hearing what else the BBC considers a core service but would need to be persuaded beyond those."
  },
  {
    "id": "shared-services",
    "parentId": "extortion",
    "replyTo": "Ali Gajani",
    "name": "Benjamin Stephenson",
    "text": "I disagree with how they have gone about it, but I don't agree that not using a public service is a reason to not have to contribute to it. For instance just because someone uses private healthcare, doesn't mean they should get to skip contributions to the NHS. These public services have wide benefits & the BBC is a massive soft power influence for the UK, and good for public education.",
    "avatar": "state-5.jpg"
  },
  {
    "id": "extortion",
    "name": "Ali Gajani",
    "text": "Paying for the BBC when I don’t even watch. This is like extortion of some kind. Highly disagree with this approach.",
    "avatar": "state-1.jpg"
  },
  {
    "id": "public-good",
    "name": "Joseph Petros",
    "text": "Unbiased, fact-checked and reliable information at a time of crisis or normality, is vital to a thriving and functioning society - not to mention its effects on democracy. A public broadcaster is a public good, and should be free at the point of use. The proposed solution is clearly regressive and will hurt the most for the worst off. However, it is a short-term solution to keep an independent public broadcaster belonging to us and not billionaires or advertisers. Yet, it seems unlikely that this solution will be effective given the funds will continue to be collected via the existing means of debt collectors.",
    "avatar": "state-6.jpg"
  },
  {
    "id": "education",
    "name": "Willow Martin",
    "text": "It's one of the few media outlets we have that isn't funded by a billionaire. I find it really strange how it's become a 'progressive' move on the Left to hate on this choice. Yes it's not ideal, but I think £150 to access unbiased news, non-ad news, free educational resources, etc. is a price I'm willing to pay. Also it's not even every person, it's just every household so more than likely it works out £75 per person of the household if it's a family home.",
    "avatar": "state-7.jpg"
  },
  {
    "id": "labour",
    "name": "Vibol M (VebeM)",
    "text": "HOT TAKE: My guess is Labour sees the BBC as a friendly voice and doesn't want to lose it or see its influence fade. To me, it looks like most independent news channels on social media are beating legacy broadcasters in the fight for attention. A compulsory fee keeps the BBC's money coming in even if it loses relevance.\n\nSeparate question: if the BBC loses Trump's defamation case, what happens to that £150 fee in the coming years? Surely they won't increase it…?",
    "avatar": "state-8.jpg"
  },
  {
    "id": "impartiality",
    "parentId": "public-trust",
    "replyTo": "Gabriel Furey",
    "name": "curious_cornflower_36",
    "text": "Agreed that it's super important to have some level of \"impartiality\". Otherwise we become an increasingly polarised nation, like we've seen in the US. It's absolutely terrifying what some \"respected\" news outlets are allowed to publish",
    "avatar": "state-9.png"
  }
];
 let owner=null,ownText='',speaker=null,hover=null,hoverId=null;
 function dismiss(){
   speaker=null;cancelHover();if(!speech.hidden)speech.hidden=true;
   speech.textContent='';canvas.style.cursor='';
 }
 const markers=[],markerOffsets=new Map();
 let lastLayout=0;
 // Two opening quotation marks, drawn once so the icon is independent of fonts.
 const quoteIcon=new Path2D();
 for(const x of [-7,1]){
   quoteIcon.moveTo(x,5);
   quoteIcon.lineTo(x,0);
   quoteIcon.quadraticCurveTo(x,-4.5,x+5,-6);
   quoteIcon.lineTo(x+6,-3.5);
   quoteIcon.quadraticCurveTo(x+3.2,-2.5,x+3.2,-.5);
   quoteIcon.lineTo(x+6,-.5);
   quoteIcon.lineTo(x+6,5);
   quoteIcon.closePath();
 }
 const voiceTargets=[[288,34],[276,41],[258,36],[235,44],[211,39],[355,36],
                     [462,27],[531,19],[148,46],[52,45],[0,0],[100,180]];
 let voices=new Map(),voiceCount=0;
 const iconToggle=document.getElementById('commentIcons');
 let iconsVisible=true;
 iconToggle.onclick=()=>{
   iconsVisible=!iconsVisible;
   iconToggle.setAttribute('aria-pressed',String(iconsVisible));
   cancelHover();dismiss();draw();
 };
 const claimDialog=document.getElementById('claimDialog');
 // Redraw the pixel clusters even when the march is paused.
 const overlayObserver=new MutationObserver(()=>draw());
 overlayObserver.observe(claimDialog,{attributeFilter:['open']});
 overlayObserver.observe(speech,{attributeFilter:['hidden']});
 const diamond=new Path2D('M0 -11 L8 0 L0 11 L-8 0 Z');
 const claimGreen='#2eff71';
 let claimMark=null;
 function quoteScale(){
   return Math.min(1.25,.78+scale*.08+Math.max(0,scale-1)*.055);
 }
 function drawMarkers(){
   markers.length=0;claimMark=null;
   if(claimDialog.open||!speech.hidden)return;
   const person=crowd.position(selected);
   if(person&&selected===owner){
     const [u,v]=proj(...person),x=ox+u*scale,feet=oy+v*scale;
     const y=feet-5.35*scale-16+(reduced.matches?0:1.6*Math.sin(marchTime*2.5));
     claimMark={x,y,feet};
     ctx.save();ctx.translate(x,y);
     ctx.fillStyle=claimGreen;ctx.shadowColor=claimGreen;
     ctx.shadowBlur=10*canvas.width/W;
     ctx.fill(diamond);ctx.fill(diamond);ctx.restore();
   }
   if(!iconsVisible)return;
   const size=quoteScale();
   const count=crowd.liveCount();
   if(!count)return;
   // Keep samples attached to their marchers as Parliament reports new signatures.
   if(!voiceCount||count<voiceCount){
     dismiss();
     voices=crowd.sampleSlots(voiceTargets,owner);
     voiceCount=count;
   }
   function add(id){
     const point=crowd.position(id);
     if(!point)return;
     const phase=(Math.imul(id,2246822519)>>>0);
     const lift=reduced.matches?0:1.5*Math.sin(marchTime*1.8+phase%628/100);
     const [u,v]=proj(...point),feet=oy+v*scale;
     const x=ox+u*scale,y=feet-5.45*scale-28*size+lift;
     if(x<0||x>W||y<0||feet>H+scale*4)return;
     markers.push({x,y,id,phase,weight:id===speaker ? .08 : id===owner ? .2 : 1});
   }
   if(owner!==null&&ownText)add(owner);
   for(const id of voices.keys())if(id!==owner)add(id);
   const now=performance.now();
   spaceMarkers(markers,markerOffsets,W,H,size,claimMark,(now-lastLayout)/1000);
   lastLayout=now;
   for(const {x,y,id,phase} of markers){
     ctx.save();ctx.translate(x,y);ctx.scale(size,size);
     // Match the floating squares, keeping the quotation pixel opaque and tappable.
     ctx.strokeStyle='#1e1b17';ctx.lineWidth=1.5;
     ctx.fillStyle=id===speaker||id===hoverId?'#bc0757':'#ff1c7a';
     ctx.fillRect(-11,-11,22,22);ctx.strokeRect(-11,-11,22,22);
     ctx.fillStyle='#fff';
     ctx.save();ctx.scale(.75,.75);ctx.fill(quoteIcon);ctx.restore();
     ctx.scale(phase%2?1:-1,1);ctx.lineWidth=1;
     ctx.fillStyle='rgba(240,54,135,.9)';ctx.fillRect(-9,13,8,8);ctx.strokeRect(-9,13,8,8);
     ctx.fillStyle='rgba(240,97,161,.78)';ctx.fillRect(1,21,5,5);ctx.strokeRect(1,21,5,5);
     ctx.restore();
   }
   if(hover)updateHover();
 }
 function markerAt(x,y,touch=false){
   const size=quoteScale(),radius=Math.max(touch?22:15,15*size);
   let nearest,best=Infinity;
   for(const m of markers){
     const dx=Math.abs(x-m.x),dy=y-m.y,d=dx*dx+dy*dy;
     if(dx<=radius&&dy>=-radius&&dy<=26*size&&d<best){nearest=m;best=d}
   }
   return nearest;
 }
 // Opening a comment captures a screen position, independent of later camera motion.
 let speechX=0,speechY=0;
 function placeSpeech(){
   const x=Math.max(8,Math.min(W-speech.offsetWidth-8,speechX));
   const y=Math.max(8,Math.min(H-speech.offsetHeight-8,speechY));
   speech.style.transform='translate('+x+'px,'+y+'px)';
 }
 // Local only. These snapshot keys follow posts, never simulated people.
 const reactionFallback=new Map();
 let ownReaction=null;
 function reactionBar(post){
   const key=post?'common-ground:782764:reaction:'+post.id:null;
   const choices=['Strongly agree','Agree','Neutral','Disagree','Strongly disagree'];
   let current=post?reactionFallback.get(key):ownReaction;
   if(current===undefined){
     try{current=localStorage.getItem(key)}catch{current=null}
   }
   const bar=document.createElement('div');
   bar.className='reaction-bar';
   bar.setAttribute('role','group');
   bar.setAttribute('aria-label','Your reaction to this comment');
   const thumb='M2 9h4v11H2zM8 9l7-7 1.3 1.3L15 8h5a2 2 0 0 1 1.9 2.7l-3 8A2 2 0 0 1 17 20H8z';
   const buttons=choices.map((choice,i)=>{
     const button=document.createElement('button');
     button.type='button';
     button.title=choice;
     button.setAttribute('aria-label',choice);
     const double=i===0||i===4;
     const width=double?34:24;
     const icon=i===2?'<path fill="none" stroke="currentColor" stroke-width="2.5" d="M4 13q4-5 8-1t8-1"/>':
       '<g transform="'+(i>2?'rotate(180 '+width/2+' 12)':'')+'"><path d="'+thumb+'"/>'+
       (double?'<path transform="translate(10 0)" d="'+thumb+'"/>':'')+'</g>';
     button.innerHTML='<svg aria-hidden="true" height="18" viewBox="0 0 '+width+' 24" fill="currentColor">'+icon+'</svg>';
     button.onclick=()=>{
       current=current===choice?null:choice;
       if(!post)ownReaction=current;
       else try{
         if(current===null)localStorage.removeItem(key);
         else localStorage.setItem(key,current);
         reactionFallback.delete(key);
       }catch{reactionFallback.set(key,current)}
       update();
     };
     bar.append(button);
     return button;
   });
   const caption=document.createElement('div');
   caption.className='reaction-caption';
   caption.innerHTML='<span>Strongly agree</span><span>Strongly disagree</span>';
   const note=document.createElement('small');
   note.className='speech-note';
   bar.append(caption,note);
   function update(){
     buttons.forEach((button,i)=>button.setAttribute('aria-pressed',String(current===choices[i])));
     note.hidden=!reactionFallback.has(key);
     note.textContent='Browser storage unavailable · This visit only';
   }
   update();
   return bar;
 }
 function reveal(slot){
   if(slot==null||slot===speaker||(slot===owner?!ownText:!voices.has(slot))){dismiss();return}
   const person=crowd.position(slot);
   if(!person){dismiss();return}
   speaker=slot;
   const own=slot===owner;
   const post=own?null:samples[voices.get(slot)];
   const label=document.createElement('div');
   label.className='speech-byline';
   const avatar=document.createElement('div');
   avatar.className='speech-avatar';
   avatar.setAttribute('aria-hidden','true');
   if(own){
     const portrait=document.createElement('canvas');
     portrait.width=512;portrait.height=112;
     if(crowd.drawAvatar(slot,portrait)){
       avatar.classList.add('speech-marcher');
       avatar.append(portrait);
     }else avatar.textContent='You';
   }else{
     avatar.textContent=post.name.split(/[ _]+/).slice(0,2).map(word=>word[0]).join('').toUpperCase();
     if(post.avatar){
       const photo=new Image(36,36);
       photo.alt='';
       photo.onerror=()=>photo.remove();
       photo.src='./avatars/'+post.avatar;
       avatar.append(photo);
     }
   }
   const author=document.createElement('div');
   const name=document.createElement('strong');
   name.textContent=own?'You':post.name;
   const source=document.createElement('small');
   source.textContent=own?'Comment preview':'State discussion';
   author.append(name,source);
   label.append(avatar,author);
   const body=document.createElement('div');
   body.className='speech-text';
   body.textContent=own?ownText:post.text;
   const close=document.createElement('button');
   close.type='button';close.setAttribute('aria-label','Close comment');
   close.textContent='×';close.onclick=dismiss;
   speech.replaceChildren(label,body,close);
   if(post?.replyTo){
     const original=samples.find(item=>item.id===post.parentId)?.text??extraParents[post.parentId];
     const thread=document.createElement('details');
     const reply=document.createElement('summary');
     reply.className='speech-reply';
     reply.textContent='Replying to '+post.replyTo;
     const quote=document.createElement('blockquote');
     quote.className='speech-original';
     quote.textContent=original;
     thread.append(reply,quote);
     thread.ontoggle=()=>{if(thread.isConnected)placeSpeech()};
     body.before(thread);
   }
   speech.append(reactionBar(post));
   const link=document.createElement('a');
   link.target='_blank';link.rel='noopener noreferrer';
   if(own){
     const prompt=document.createElement('div');
     prompt.className='speech-account';
     prompt.textContent='With a State account, you’ll be able to save your marcher and comment and come back to see how others react.';
     speech.append(prompt);
     link.href=document.querySelector('#manageClaim .account-link').href;
     link.textContent='Create an account or sign in ↗';
   }else{
     link.href=discussion;
     link.textContent='Join the discussion on state.com';
   }
   speech.append(link);
   const [u,v]=proj(...person),x=ox+u*scale,feet=oy+v*scale;
   speech.hidden=false;
   speech.scrollTop=0;
   const w=speech.offsetWidth,h=speech.offsetHeight;
   const left=Math.max(8,Math.min(W-w-8,x-w/2));
   const top=(markers.find(m=>m.id===speaker)?.y??(feet-5.45*scale))-h-20;
   const below=top<8;
   speechX=left;speechY=below?feet+15:top;
   placeSpeech();
 }
 function locate(slot,onArrival){
   const point=crowd.position(slot);
   if(!point)return false;
   dismiss();selected=slot;
   const [cx,cy]=cameraCenter(),u=(cx-ox)/(3.35*scale),v=(cy-oy)/(1.7*scale);
   tracking={onArrival,started:performance.now(),x:centreX+cosine*u-sine*v,y:centreY-sine*u-cosine*v,scale,last:point};
   overview=false;draw();return true;
 }
 function track(point){
   const t=tracking;
   if(!point||Math.hypot(point[0]-t.last[0],point[1]-t.last[1])>30){tracking=null;return}
   t.last=point;
   const f=reduced.matches?1:Math.min(1,(performance.now()-t.started)/1200);
   const k=f*f*(3-2*f);
   centreX=t.x+(point[0]-t.x)*k;centreY=t.y+(point[1]-t.y)*k;
   const size=t.scale*(6.2/t.scale)**k;
   zoom=size/streetScale();pan=[0,-72*size+H*.075*k];setCamera();
   if(f===1 && t.onArrival){
     t.onArrival();
     t.onArrival=null;
   }
 }
 // Object positions are fixed. Re-sort only when the bearing changes.
 const layers=scene.objects.map((object,index)=>({object,index,order:0}));
 let layerAngle=null,warmed=false;
 function draw(){
   if(document.hidden)return;
   crowd.sync(marchTime,playing);
   // Warm the scenery once while placement runs, without repainting empty streets.
   if(crowd.isStarting()&&warmed)return;
   warmed=true;
   if(following&&flight.day===null)followCrowd();
   const person=crowd.position(selected);
   if(tracking)track(person);

   ctx.clearRect(0,0,W,H);ctx.save();ctx.translate(ox,oy);ctx.scale(scale,scale);scene.drawGround(marchTime);
   const ratio=canvas.width/W;
   crowd.draw(ctx,marchTime,{night:lighting.night,reading:!speech.hidden,selected:person&&speech.hidden?selected:null,ratio,cos:cosine,sin:sine,cx:centreX,cy:centreY,ox:ox*ratio,oy:oy*ratio,scale:scale*ratio});
   const view={cos:cosine,sin:sine,cx:centreX,cy:centreY,scale,ox,oy,w:W,height:H};
   for(const object of scene.courts)if(!object.bounds||inView(object.bounds,view))object.draw(marchTime);
   scene.exterior.draw();
   if(layerAngle!==angle){
     for(const layer of layers){
       const {x,y,nearest}=layer.object;
       layer.order=depth(x,y);
       layer.behind=layer.order<depth(...nearest);
     }
     layers.sort((a,b)=>a.order-b.order||a.index-b.index);
     layerAngle=angle;
   }
   for(const {object,behind} of layers)if(behind&&(!object.bounds||inView(object.bounds,view)))object.draw(marchTime);
   scene.sites.draw(view);
   for(const {object,behind} of layers)if(!behind&&(!object.bounds||inView(object.bounds,view)))object.draw(marchTime);
   ctx.restore();
   drawMarkers();

 }
 let animation=null;
 function visibility(){
   cancelAnimationFrame(animation);
   budget.sample(0);
   if(document.hidden)return;
   last=performance.now();
   draw();
   animation=requestAnimationFrame(tick);
 }
 function tick(t){
   animation=requestAnimationFrame(tick);
   if(t-last<1000/30-1)return;
   const elapsed=(t-last)/1000,delta=Math.min(elapsed,.1);last=t;
   const framing=followCrowd();
   if(!playing){budget.sample(0);if(framing||(tracking&&t-tracking.started<1300))draw();return}
   if(budget.sample(elapsed))resolution();
   marchTime+=delta;
   if(orbit&&!tracking&&!liveView&&!press&&t>resumeAt){
     angle=(angle+delta*2*Math.PI/orbitPeriod)%(2*Math.PI);
     cosine=Math.cos(angle);sine=Math.sin(angle);setCamera();
   }
   draw();
 }
 const orbitButton=document.querySelector('#orbit');
 function updateOrbit(){orbitButton.setAttribute('aria-pressed',String(orbit))}
 orbitButton.onclick=()=>{tracking=null;orbit=!orbit;updateOrbit()};
 reduced.addEventListener('change',e=>{if(e.matches){playing=false;orbit=false;updatePlay();updateOrbit();draw()}});
 updateOrbit();
 function pointer(e){const b=canvas.getBoundingClientRect();return [e.clientX-b.left,e.clientY-b.top]}
 const touches=new Map();
 let pinchDistance=0;
 function fingerDistance(){
   const [a,b]=touches.values();return Math.hypot(a[0]-b[0],a[1]-b[1]);
 }

 function updateHover(){
   const claimed=onClaimedPerson(...hover,false);
   hoverId=iconsVisible&&!claimed?markerAt(...hover)?.id??null:null;
   canvas.style.cursor=claimed||hoverId!==null?'pointer':'';
 }
 function cancelHover(){hover=null;hoverId=null;canvas.style.cursor=''}
 canvas.onpointerleave=()=>{cancelHover();if(!playing)draw()};
 document.addEventListener('pointerdown',e=>{if(e.target!==canvas&&!speech.contains(e.target)&&!e.target.closest(".zoom-controls")){cancelHover();dismiss()}});
 document.addEventListener('keydown',e=>{if(e.key==='Escape'){cancelHover();dismiss()}});
 // Rotate about the current view even after panning away from the tile centre.
 function rotateBy(radians){
   cancelHover();tracking=null;following=false;
   const u=(W/2-ox)/(3.35*scale),v=(H/2-oy)/(1.7*scale);
   const x=cosine*u-sine*v,y=-sine*u-cosine*v;
   angle=(angle+radians)%(2*Math.PI);
   cosine=Math.cos(angle);sine=Math.sin(angle);
   const [cx,cy]=cameraCenter();
   pan=[W/2-cx-(x*cosine-y*sine)*3.35*scale,
        H/2-cy-(depth(x,y)*1.7+(liveView?0:72))*scale];
   resumeAt=performance.now()+2500;
   setCamera();draw();
 }
 // Use the last drawn diamond and body so moving targets match the displayed frame.
 function onClaimedPerson(x,y,touch){
   if(!claimMark)return false;
   const dx=Math.abs(x-claimMark.x),radius=touch?20:7;
   if(dx<=(touch?20:11)&&Math.abs(y-claimMark.y)<=(touch?20:14))return true;
   const size=scale;
   return dx<=Math.max(radius,size+2)
     &&Math.abs(y-claimMark.feet+2.45*size)<=Math.max(radius,2.7*size+2);
 }
 canvas.onpointerdown=e=>{
   cancelHover();
   const xy=pointer(e);touches.set(e.pointerId,xy);canvas.setPointerCapture(e.pointerId);
   if(touches.size===2){pinchDistance=fingerDistance();press.moved=true;return}
   if(e.shiftKey&&e.button===0&&e.pointerType!=='touch'){
     press={x:xy[0],rotate:true,moved:false};
     canvas.style.cursor='ew-resize';
     return;
   }
   press={x:xy[0],y:xy[1],pan:[...pan],moved:false,claimed:onClaimedPerson(...xy,e.pointerType==='touch'),marker:markerAt(...xy,e.pointerType==='touch')?.id};
 };
 canvas.onpointermove=e=>{
   const [x,y]=pointer(e);
   if(touches.has(e.pointerId))touches.set(e.pointerId,[x,y]);
   if(touches.size===2){
     const distance=fingerDistance(),[a,b]=touches.values();
     if(pinchDistance>0&&distance>0)zoomBy(distance/pinchDistance,[(a[0]+b[0])/2,(a[1]+b[1])/2]);
     pinchDistance=distance;return;
   }
   if(!press&&e.pointerType!=='touch'){
     const previous=hoverId;
     hover=[x,y];updateHover();
     if(previous!==hoverId&&!playing)draw();
   }
   if(press){
     if(press.rotate){
       const dx=x-press.x;
       if(dx && (press.moved||Math.abs(dx)>3)){
         press.moved=true;press.x=x;
         rotateBy(-dx*Math.PI/Math.max(320,W*.55));
         canvas.style.cursor='ew-resize';
       }
       return;
     }
     const dx=x-press.x,dy=y-press.y;if(Math.hypot(dx,dy)>4)press.moved=true;
     if(press.moved){tracking=null;following=false;pan=[press.pan[0]+dx,press.pan[1]+dy];setCamera();draw()}
     return;
   }
 };
 function release(e){
   if(press?.rotate)canvas.style.cursor='';
   touches.delete(e.pointerId);resumeAt=performance.now()+2500;
   if(touches.size){const [x,y]=touches.values().next().value;press={x,y,pan:[...pan],moved:true};return}
   if(press&&!press.rotate&&!press.moved&&e.type==='pointerup'&&e.button===0){
     if(press.claimed&&owner!==null&&selected===owner){
       press=null;cancelHover();dismiss();onMarcher?.();return;
     }
     if(!iconsVisible){press=null;return}
     const slot=press.marker;
     reveal(slot);
     if(!playing)draw();
   }
   press=null;
 }
 canvas.onpointerup=release;canvas.onpointercancel=release;
 function zoomBy(f,anchor=cameraCenter()){
   cancelHover();
   tracking=null;
   following=false;
   resumeAt=performance.now()+2500;
   const old=zoom;zoom=Math.max(.8,Math.min(Math.max(64,22/streetScale()),zoom*f));const factor=zoom/old;
   const [cx,cy]=cameraCenter();pan=[cx,cy].map((c,i)=>(pan[i]+c-anchor[i])*factor+anchor[i]-c);
   setCamera();draw();
 }
 function fit(){tracking=null;following=false;overview=true;centreX=tileX;centreY=tileY;angle=homeAngle();cosine=Math.cos(angle);sine=Math.sin(angle);zoom=1;pan=[0,0];setCamera();draw()}
 canvas.addEventListener('wheel',e=>{
   e.preventDefault();zoomBy(Math.exp(-Math.max(-100,Math.min(100,e.deltaY))*.002),pointer(e))
 },{passive:false});
 document.querySelector('#plus').onclick=()=>zoomBy(1.35);document.querySelector('#minus').onclick=()=>zoomBy(1/1.35);document.querySelector('#fit').onclick=fit;
 function updatePlay(){const b=document.querySelector('#pause');b.textContent=playing?'Ⅱ':'▷';b.setAttribute('aria-label',playing?'Pause animation':'Play animation')}
 document.querySelector('#pause').onclick=()=>{playing=!playing;updatePlay();draw()};updatePlay();
 canvas.onkeydown=e=>{
   if(e.shiftKey&&(e.key==='ArrowLeft'||e.key==='ArrowRight')){
     e.preventDefault();rotateBy((e.key==='ArrowLeft'?1:-1)*Math.PI/12);return;
   }
   const delta={ArrowLeft:[35,0],ArrowRight:[-35,0],ArrowUp:[0,35],ArrowDown:[0,-35]}[e.key];if(delta){tracking=null;following=false;resumeAt=performance.now()+2500;pan=pan.map((v,i)=>v+delta[i]);setCamera();draw()}else if(e.key==='+')zoomBy(1.35);else if(e.key==='-')zoomBy(1/1.35);else if(e.key==='Home')fit();else return;e.preventDefault()};
 crowd.attach(draw);
 new ResizeObserver(resize).observe(paper);resize();
 document.addEventListener('visibilitychange',visibility);
 if(!document.hidden)animation=requestAnimationFrame(tick);
 return {firstFrame:crowd.firstFrame,startFollowing,playbackPosition,
   pickMarcher:()=>crowd.pick(voices),drawAvatar:crowd.drawAvatar,locate,
   setComment(id,text){
     if(owner!==id||ownText!==text)ownReaction=null;
     owner=id;ownText=text;cancelHover();dismiss();draw();
   },
   clearMarcher(){tracking=null;selected=null;draw()},
   pauseFollowing(){flight.paused=following;following=false},
   set(id,signatures,historical=false){
   if(historical){tracking=null;cancelHover();dismiss()}
   const changed=id!==aid;
   aid=id;
   if(!historical)restoreView();
   crowd.set(id,signatures??0,historical);
   if(changed){marchTime=0;fit()}else draw();
 }};
}
