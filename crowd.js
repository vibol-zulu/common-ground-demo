// Positions, steps and personal clearance are measured in map metres.
// Advance the street current farther per displayed frame, including at full crowd load.
export const railInset=.35;
const marchPace=1.5;
export const spacing={minimum:.60,zone:4,limit:31,step:.10,stride:.16*marchPace};
const {minimum,zone,limit,step,stride}=spacing;
const travelTime=step*marchPace;
const flowScale=.000093;
// The baked vectors describe street capacity. Quiet roads should still walk.
const walkingFloor=.24;
const maxFringeDm=750;

// Inverse of tools/packing.py. The accumulator spans every plane of one field.
export function mapBytes(encoded,stride=1,packing){
 const bytes=Uint8Array.fromBase64?Uint8Array.fromBase64(encoded):Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
 if(!packing)return bytes;
 if(packing!=='planes-delta-v1'||bytes.length%stride)throw Error('Invalid packed map data');
 const result=new Uint8Array(bytes.length);
 let sum=0,k=0;
 for(let column=0;column<stride;column++){
   for(let i=column;i<result.length;i+=stride){
     sum=(sum+bytes[k++])&255;
     result[i]=sum;
   }
 }
 return result;
}

// Sort existing walking trajectories by pavement distance from the clock tower.
// A prefix of the order is one day's gathering, with the same spacing as the live crowd.
export class GatheringOrder {
 constructor(field){
  this.origin=field.origin;
  this.cols=field.cols;
  this.distance=new Uint16Array(field.cols*field.rows);
  const packed=new DataView(mapBytes(field.walkingDistance,2,field.packing).buffer);
  let offset=0,max=0;
  for(const [start,length] of field.corners)for(let i=start;i<start+length;i++,offset+=2){
   const d=packed.getUint16(offset,true);
   this.distance[i]=d;max=Math.max(max,d);
  }
  this.bins=new Uint32Array(max+maxFringeDm+1);
  this.slots=new Uint32Array(0);
  this.frame=new Float32Array(0);
 }
 sort(frame){
  const n=frame.length/4,d=this.distance,w=this.cols,[ox,oy]=this.origin;
  if(this.slots.length!==n){
   this.slots=new Uint32Array(n);this.keys=new Uint32Array(n);this.frame=new Float32Array(frame.length);
   // Stable per-person offsets: most join near the front, a few are well
   // ahead or behind it. Scrubbing the same date retains the same variation.
   const rand=random(71309);
   this.fringe=Float32Array.from({length:n},()=>rand()+rand()-1);
  }
  this.bins.fill(0);
  for(let i=0;i<n;i++){
   const x=frame[4*i]-ox-.5,y=frame[4*i+1]-oy-.5;
   const ix=Math.floor(x),iy=Math.floor(y),u=x-ix,v=y-iy,c=iy*w+ix;
   const walk=(1-v)*((1-u)*d[c]+u*d[c+1])+v*((1-u)*d[c+w]+u*d[c+w+1]);
   const key=Math.round(walk+Math.min(walk*.30,maxFringeDm)*this.fringe[i]);
   this.keys[i]=key;this.bins[key]++;
  }
  let sum=0;
  for(let i=0;i<this.bins.length;i++){const size=this.bins[i];this.bins[i]=sum;sum+=size}
  for(let i=0;i<n;i++){
   const dest=this.bins[this.keys[i]]++;
   this.slots[dest]=i;
   for(let k=0;k<4;k++)this.frame[4*dest+k]=frame[4*i+k];
  }
  return this.frame;
 }
}

function random(seed){
 let n=seed|0;
 return ()=>{n=(Math.imul(n,1664525)+1013904223)|0;return (n>>>0)/4294967296};
}
export class StreetCrowd {
 constructor(field,id,bridge,shared){
  if(shared){
   // Reuse only immutable geography. Live positions, indexes and random
   // sequence stay untouched while a historical session is running.
   for(const key of ['ox','oy','width','height','zw','area','deck','deckX','deckY',
      'deckStartX','deckStartY','deckLength','paved','terminal','east','north',
      'rank','placement','flowX','flowY','wall','cells','entries'])this[key]=shared[key];
   this.initMotion(id);return;
  }
  [this.ox,this.oy]=field.origin;this.width=field.cols;this.height=field.rows;
  const size=this.width*this.height;
  this.deck=new Uint8Array(size);
  if(bridge){
   const [x,y]=bridge.start,dx=bridge.end[0]-x,dy=bridge.end[1]-y,length=Math.hypot(dx,dy);
   this.deckStartX=x;this.deckStartY=y;this.deckLength=length;
   this.deckX=dx/length;this.deckY=dy/length;
   for(const [start,count] of field.corners)for(let c=start;c<start+count;c++){
    const rx=this.ox+c%this.width+.5-x,ry=this.oy+Math.floor(c/this.width)+.5-y;
    const along=rx*this.deckX+ry*this.deckY,side=ry*this.deckX-rx*this.deckY;
    if(along>=0 && along<=length && Math.abs(side)<=bridge.halfWidth+.7)this.deck[c]=1;
   }
  }
  this.zw=Math.ceil(this.width/zone);
  this.paved=new Uint8Array(size);this.terminal=new Int8Array(size);
  this.east=new Int16Array(size);this.north=new Int16Array(size);this.rank=new Uint16Array(size);
  const bytes=mapBytes(field.values,8,field.packing);
  const data=new DataView(bytes.buffer);
  const cells=[],entries=[];
  const weights=field.placement?mapBytes(field.placement):null;
  this.placement=new Uint8Array(size);
  let offset=0;
  for(const [start,length] of field.runs)for(let c=start;c<start+length;c++,offset+=8){
   this.paved[c]=1;
   this.placement[c]=weights?weights[offset/8]:255;
   this.east[c]=data.getInt16(offset,true);this.north[c]=data.getInt16(offset+2,true);
   this.rank[c]=data.getInt16(offset+4,true);this.terminal[c]=data.getInt16(offset+6,true);
   if(this.terminal[c]>0)entries.push(c);
  }
  this.flowX=new Int16Array(size);this.flowY=new Int16Array(size);this.wall=new Int16Array(size).fill(-2048);
  const vertices=mapBytes(field.vectors,6,field.packing);
  const vertexData=new DataView(vertices.buffer);offset=0;
  for(const [start,length] of field.corners)for(let c=start;c<start+length;c++,offset+=6){
   this.flowX[c]=vertexData.getInt16(offset,true);this.flowY[c]=vertexData.getInt16(offset+2,true);
   this.wall[c]=vertexData.getInt16(offset+4,true);
  }
  if(bridge)this.applyRailings(bridge.halfWidth-railInset);
  if(bridge&&field.bridgeStatue)this.routeAroundStatue(bridge.halfWidth-railInset-.75,...field.bridgeStatue);
  // Allow .36 m for interpolation near corners. Signed distances in the same 1/256 m units as the baked street mask.
  for(const [cx,cy,rx,ry] of field.obstacles??[]){
   const x=cx-this.ox,y=cy-this.oy,r=ry??rx;
   for(let j=Math.max(0,Math.floor(y-r)-2);j<=Math.min(y+r+2,this.height-1);j++){
    for(let i=Math.max(0,Math.floor(x-rx)-2);i<=Math.min(x+rx+2,this.width-1);i++){
     const d=ry?Math.max(Math.abs(i-x)-rx,Math.abs(j-y)-ry):Math.hypot(i-x,j-y)-rx;
     const cell=j*this.width+i;
     this.wall[cell]=Math.min(this.wall[cell],Math.floor((d-.36)*256));
    }
   }
  }
  for(const [start,length] of field.runs)for(let c=start;c<start+length;c++){
   if(this.east[c]||this.east[c-1]||this.north[c]||this.north[c-this.width])cells.push(c);
  }
  this.area=new Uint8Array(this.zw*Math.ceil(this.height/zone));
  for(const c of cells)this.area[this.zoneAt(this.ox+c%this.width,this.oy+Math.floor(c/this.width))]++;
  this.cells=Int32Array.from(cells);this.entries=Int32Array.from(entries);
  if(id!==null)this.initMotion(id);
 }
 // At Boudicca the bank path enters a pocket between the plinth and the
 // parapet. Round the inland corner first, then curve onto the open deck.
 // Bake the turn into the shared field once, before any walkers are placed.
 routeAroundStatue(inside,cx,cy,rx,ry){
  const corner=cx-rx-1,top=cy+ry+1;
  const edge=this.deckStartY+this.deckY*(corner-this.deckStartX)/this.deckX+
             inside/this.deckX;
  for(let y=Math.ceil(edge-7);y<=top+14;y++)for(let x=Math.floor(corner-16);x<=cx+rx+14;x++){
   const c=this.cell(x,y);
   if(this.wall[c]===-2048)continue;
   const u=x-corner,v=y-top;
   const blend=Math.min(1,(u+16)/9,(14-v)/6,(cx+rx+14-x)/5,(y-edge+7)/4);
   if(blend<=0)continue;
   let dx,dy;
   if(y>edge+3){
    // Walkers already behind the plinth must step away from the water
    // before turning inland. Upstream, start turning well before the base.
    dx=-Math.max(-.25,Math.min(1,(u+4)/6));
    dy=Math.max(-1,Math.min(1,-v*.55));
    if(x>=cx+rx-1&&v<0)dx*=Math.max(0,1+v);
    if(u<0)dy=-1;
    else if(u<1)dy+=(-1-dy)*(1-u);
   }else{
    // Tangent to a quarter turn about the end post.
    dx=Math.max(0,edge+.5-y);
    dy=-Math.max(0,this.deckStartX-x-1);
    if(x>=this.deckStartX-1){dx=1;dy=Math.min(this.deckY,edge-y-.6)}
   }
   const speed=11500/(Math.hypot(dx,dy)||1);
   this.flowX[c]=Math.round(this.flowX[c]*(1-blend)+dx*speed*blend);
   this.flowY[c]=Math.round(this.flowY[c]*(1-blend)+dy*speed*blend);
  }
 }
 // Cut the parapets and abutments out of the pavement field once. Both live
 // and historical walkers use this field for placement and continuous steps.
 applyRailings(rail){
  const ux=this.deckX,uy=this.deckY,length=this.deckLength;
  const inside=rail-.75,outside=rail+6.5;
  const margin=outside+12;
  for(let row=0;row<this.height;row++){
   const y=this.oy+row-this.deckStartY;
   if(y<Math.min(0,uy*length)-margin||y>Math.max(0,uy*length)+margin)continue;
   for(let col=0;col<this.width;col++){
    const c=row*this.width+col;
    if(this.wall[c]===-2048)continue;
    const x=this.ox+col-this.deckStartX;
    const along=x*ux+y*uy,side=y*ux-x*uy,d=Math.abs(side);
    if(along < -12||along>length+12||d>outside+10)continue;
    // Extend past the end posts. Leave the riverside paths beyond the apron open.
    const clearance=Math.max(-along-1.1,along-length-1.1,inside-d,d-outside);
    this.wall[c]=Math.min(this.wall[c],Math.floor(clearance*256));
    // Turn towards the entrance before reaching a railing. At the exit
    // keep walking along the deck until the side streets are accessible.
    const sign=Math.sign(side);
    let forward,lateral,blend;
    if(d>=outside-1&&(along<24||along>length-24)){
     // Guide the riverside stream around the outside corner, not into a dead end.
     const west=along<length/2,fromEnd=west?along:length-along;
     if(fromEnd < -6)continue;
     blend=Math.min(1,(fromEnd+6)/4,(outside+10-d)/6,(24-fromEnd)/5);
     forward=west?-1:1;
     lateral=west?-sign*.35:sign*.35;
    }else if(along<16&&d>inside-3){
     blend=Math.min(1,(d-inside+3)/3,(along+12)/7,(outside+10-d)/6,(16-along)/5);
     forward=Math.max(-1,Math.min(1,(-along-3)/3));
     lateral=-sign*Math.min(1,Math.max(0,(d-inside+3)/3));
     if(along>0&&d<rail){forward=1;lateral=0}
    }else if(along>length-18&&along<=length+5&&d<rail&&d>inside-6){
     blend=Math.min(1,(along-length+18)/6,(length+5-along)/4,(d-inside+6)/3);
     forward=1;
     lateral=-sign*Math.max(0,(d-inside+2)/8);
    }else continue;
    const speed=Math.min(14000,Math.max(6500,Math.hypot(this.flowX[c],this.flowY[c])))/Math.hypot(forward,lateral);
    this.flowX[c]=Math.round(this.flowX[c]*(1-blend)+blend*speed*(ux*forward-uy*lateral));
    this.flowY[c]=Math.round(this.flowY[c]*(1-blend)+blend*speed*(uy*forward+ux*lateral));
   }
  }
 }
 initMotion(id){
  this.head=new Int32Array(this.width*this.height);
  this.rounded=new Float32Array(1);this.roundedBits=new Uint32Array(this.rounded.buffer);
  this.density=new Uint16Array(this.area.length);
  this.occupancy=new Uint16Array(this.area.length);
  this.localDensity=new Float32Array(this.area.length);
  this.bins=new Int32Array(30001);
  this.r=random(521083+id);this.count=0;this.capacity=0;this.turn=0;
 }
 grow(n){
  if(n<=this.capacity)return;
  this.capacity=Math.ceil(n/4096)*4096;
  this.pairEnds=new Int32Array(this.capacity);
  this.pairs=new Int32Array(this.capacity*3);
  for(const [name,type] of [['x',Float64Array],['y',Float64Array],['dx',Float64Array],['dy',Float64Array],
    ['speed',Float32Array],['blocked',Float32Array],['effort',Float32Array],['arrived',Uint8Array],['ux',Float32Array],['uy',Float32Array],['corrections',Uint8Array],['owner',Int32Array],['member',Int32Array],['weight',Int32Array],['tail',Int32Array],['queue',Int32Array],['queued',Uint8Array],['next',Int32Array],['order',Int32Array]]){
   const a=new type(this.capacity);if(this[name])a.set(this[name]);this[name]=a;
  }
 }
 zoneAt(x,y){return Math.floor((x-this.ox)/zone)+this.zw*Math.floor((y-this.oy)/zone)}
 cell(x,y){return Math.floor(x-this.ox)+this.width*Math.floor(y-this.oy)}
 insert(i){const key=this.cell(this.x[i],this.y[i]);this.next[i]=this.head[key];this.head[key]=i+1;this.density[this.zoneAt(this.x[i],this.y[i])]++}
 index(){
  this.head.fill(0);this.density.fill(0);
  for(let i=0;i<this.count;i++)this.insert(i);
 }
 interpolate(field,c,u,v){
  const w=this.width;
  return (field[c]*(1-u)+field[c+1]*u)*(1-v)+(field[c+w]*(1-u)+field[c+w+1]*u)*v;
 }
 clearance(x,y){
  return this.interpolate(this.wall,this.cell(x,y),x-Math.floor(x),y-Math.floor(y))/256;
 }
 velocity(x,y,c){
  const u=x-Math.floor(x),v=y-Math.floor(y);
  let vx=this.interpolate(this.flowX,c,u,v),vy=this.interpolate(this.flowY,c,u,v);
  // Rounding the smoothed vectors can erase a very light current. Recover
  // its direction from the signed flows through this cell's street edges.
  if(!vx&&!vy){
   vx=this.east[c]+this.east[c-1];
   vy=this.north[c]+this.north[c-this.width];
  }
  const magnitude=Math.sqrt(vx*vx+vy*vy);
  const scale=magnitude?Math.min(flowScale,1.35/magnitude):0;
  this.vx=vx*scale;this.vy=vy*scale;
  if(this.deck[c]){
   // Follow the straight deck between the merging and diverging approaches.
   // Ease into the slower exit before the crowd has to turn on the far bank.
   const along=(x-this.deckStartX)*this.deckX+(y-this.deckStartY)*this.deckY;
   const left=this.deckLength-along;
   const blend=Math.max(0,Math.min(1,(along-5)/18,(left-5)/15));
   const pace=.84+.16*Math.min(1,Math.max(0,left/60));
   this.vx+=(this.deckX*pace-this.vx)*blend;
   this.vy+=(this.deckY*pace-this.vy)*blend;
  }
 }
 // Look a stride ahead on either shoulder when a queue persists. Use
 // the same pavement and density data as the collision solver. A blocked
 // shoulder cannot pull the current into a wall or across a railing.
 steerAroundQueue(x,y,delay){
  const norm=Math.hypot(this.vx,this.vy);
  if(!norm)return;
  const ux=this.vx/norm,uy=this.vy/norm;
  const a=x+.65*ux,b=y+.65*uy;
  const left=this.clearance(a-uy,b+ux),right=this.clearance(a+uy,b-ux);
  if(Math.max(left,right)<.15)return;
  const room=Math.min(1,left)-Math.min(1,right);
  const pressure=this.gx*uy-this.gy*ux;
  const turn=Math.min(1,Math.max(-1,room+pressure*5))*Math.min(1,(delay-.45)*2);
  this.vx-=this.vy*turn;
  this.vy+=ux*norm*turn;
 }
 updateDensity(){
  const w=this.zw;
  for(let c=w+1;c<this.density.length-w-1;c++){
   const area=2*this.area[c]+this.area[c-1]+this.area[c+1]+this.area[c-w]+this.area[c+w];
   this.localDensity[c]=area?(2*this.density[c]+this.density[c-1]+this.density[c+1]+this.density[c-w]+this.density[c+w])/area:0;
  }
 }
 crowdGradient(x,y){
  const xx=(x-this.ox)/zone-.5,yy=(y-this.oy)/zone-.5,ix=Math.floor(xx),iy=Math.floor(yy);
  const c=iy*this.zw+ix,w=this.zw,u=xx-ix,v=yy-iy,p=this.localDensity;
  this.gx=((p[c+1]-p[c])*(1-v)+(p[c+w+1]-p[c+w])*v)/zone;
  this.gy=((p[c+w]-p[c])*(1-u)+(p[c+w+1]-p[c+1])*u)/zone;
 }
 placeIn(cells){
  const c=cells[Math.floor(this.r()*cells.length)];
  this.px=Math.fround(this.ox+c%this.width+.0001+.9998*this.r());
  this.py=Math.fround(this.oy+Math.floor(c/this.width)+.0001+.9998*this.r());
 }
 // New signatures can arrive between frames. Reserve clearance from the
 // whole segment already on screen when placing one more pair of feet.
 spaceFor(x,y,skip,moving,radius=minimum+.001){
  const reach=radius+.002+(moving?stride:0),squared=radius*radius;
  const x0=Math.floor(x-reach-this.ox),x1=Math.floor(x+reach-this.ox);
  const y0=Math.floor(y-reach-this.oy),y1=Math.floor(y+reach-this.oy);
  for(let iy=y0;iy<=y1;iy++)for(let ix=x0;ix<=x1;ix++)for(let k=this.head[iy*this.width+ix];k;k=this.next[k-1]){
   const j=k-1;if(j===skip)continue;
   let rx=x-this.x[j],ry=y-this.y[j];
   if(moving){
    const dx=this.dx[j],dy=this.dy[j],length2=dx*dx+dy*dy;
    const t=length2?Math.max(0,Math.min(1,(rx*dx+ry*dy)/length2)):0;
    rx-=t*dx;ry-=t*dy;
   }
   if(rx*rx+ry*ry<squared)return false;
  }
  return true;
 }
 resize(n,moving=false,budgetLimit=5000000,joinAtEntries=false){
  this.grow(Math.min(n,this.count+Math.min(budgetLimit,350000)));
  if(n<this.count){
   this.count=n;this.index();
   if(moving){
    this.occupancy.set(this.density);
    for(let i=0;i<n;i++)this.reserve(this.x[i],this.y[i],this.x[i]+this.dx[i],this.y[i]+this.dy[i],true);
   }
  }
  // Bound work for a future petition larger than the walkable map. Retry free space later.
  const budget=Math.min(budgetLimit,Math.max(2000,(n-this.count)*24));
  for(let tries=0;this.count<Math.min(n,this.capacity)&&tries<budget;tries++){
   const arriving=joinAtEntries&&this.entries.length&&tries<budget*.6;
   this.placeIn(arriving?this.entries:this.cells);
   const x=this.px,y=this.py;
   if(this.r()*255>=this.placement[this.cell(x,y)])continue;
   const area=this.zoneAt(x,y);
   const radius=tries<budget*.65 ? .73 : minimum+.001;
   if(this.clearance(x,y)<.02||this.density[area]>=limit||moving&&this.occupancy[area]>=limit
      ||!this.spaceFor(x,y,-1,moving,radius))continue;
   if(moving)this.occupancy[area]++;
   const i=this.count++;this.x[i]=x;this.y[i]=y;this.dx[i]=this.dy[i]=0;
   this.speed[i]=.997+.006*this.r();this.arrived[i]=0;this.blocked[i]=0;this.insert(i);
  }
 }
 reserve(x,y,xx,yy,rebuild=false){
  const a=this.zoneAt(x,y),b=this.zoneAt(xx,yy);if(a===b)return true;
  const midX=this.zoneAt(xx,y),midY=this.zoneAt(x,yy),occupancy=this.occupancy;
  const diagonal=midX!==a && midX!==b;
  if(!rebuild && (occupancy[b]>=limit || diagonal && (occupancy[midX]>=limit || occupancy[midY]>=limit)))return false;
  occupancy[b]++;
  if(diagonal){occupancy[midX]++;occupancy[midY]++}
  return true;
 }
 advance(){
  const n=this.count;if(!n)return;
  this.turn=(this.turn+7919)%n;
  this.bins.fill(0);
  for(let k=0;k<n;k++){
   const i=(k+this.turn)%n,bin=this.rank[this.cell(this.x[i],this.y[i])];
   this.order[i]=this.bins[bin];this.bins[bin]=i+1;
  }
  this.updateDensity();
  // Predict the entire flow together. Testing a proposed step against a
  // stationary neighbour first would propagate a false stop through the street.
  for(let i=0;i<n;i++){
   const x=this.x[i],y=this.y[i],c=this.cell(x,y);
   this.velocity(x,y,c);
   this.crowdGradient(x,y);
   if(!this.deck[c]&&this.blocked[i]>.45)this.steerAroundQueue(x,y,this.blocked[i]);
   const magnitude=Math.hypot(this.vx,this.vy),scale=magnitude?1/magnitude:0;
   const speed=magnitude?Math.max(walkingFloor,magnitude):0;
   this.ux[i]=this.vx*scale;this.uy[i]=this.vy*scale;this.effort[i]=speed*travelTime;
   const ux=this.ux[i],uy=this.uy[i];
   const pace=Math.min(1.14,Math.max(speed*.13,speed-.30*(this.gx*ux+this.gy*uy)));
   const spread=this.deck[c]?1.5:.30+.55*this.blocked[i];
   const avoid=Math.max(-pace*.25,Math.min(pace*.25,spread*(this.gx*uy-this.gy*ux)));
   this.dx[i]=(ux*pace-uy*avoid)*travelTime*this.speed[i];this.dy[i]=(uy*pace+ux*avoid)*travelTime*this.speed[i];
   if(this.terminal[c]<0){
    const absorbed=this.east[c-1]-this.east[c]+this.north[c-this.width]-this.north[c];
    // Keep the existing exit and re-entry cycle in step with quiet roads.
    // Increase turnover only in designated exit cells, especially if backed up.
    const exitRate=Math.max(absorbed*flowScale,speed/36,
                            Math.max(0,this.blocked[i]-.6)*.5);
    if(this.r()<exitRate*travelTime)this.arrived[i]=1;
   }
  }
  // Start turning before reaching someone who had to wait on the last step.
  // Only stalled neighbours influence passing; an open road keeps one current.
  for(let j=0;j<n;j++){
   if(this.blocked[j]<.22)continue;
   const jx=this.x[j],jy=this.y[j],cx=Math.floor(jx-this.ox),cy=Math.floor(jy-this.oy);
   for(let r=cy-2;r<=cy+2;r++)for(let c=cx-2;c<=cx+2;c++)for(let k=this.head[r*this.width+c];k;k=this.next[k-1]){
    const i=k-1;if(i===j)continue;
    const ux=this.ux[i],uy=this.uy[i],rx=jx-this.x[i],ry=jy-this.y[i];
    const ahead=rx*ux+ry*uy,side=ry*ux-rx*uy;
    if(ahead<=0||ahead>=1.65||Math.abs(side)>=.78)continue;
    // On the bridge, favour filling open space over swerving around a queue.
    const passingStrength=this.deck[this.cell(this.x[i],this.y[i])] ? .25 : 1;
    const pass=passingStrength*(side>=0?-1:1)*(.78-Math.abs(side))*(1-ahead/1.65)*this.blocked[j]*travelTime;
    this.dx[i]-=uy*pass;this.dy[i]+=ux*pass;
   }
  }
  // Resolve close pairs before committing anything. Small sideways adjustments
  // let neighbours round a bend shoulder to shoulder without crossing paths.
  // Positions stay fixed until commit. Keep close neighbours in traversal
  // order so the second sweep only recomputes the changing step corrections.
  let pairs=this.pairs,used=0;
  for(let i=0;i<n;i++){
   const x=this.x[i],y=this.y[i],ix=Math.floor(x-this.ox),iy=Math.floor(y-this.oy);
   for(let row=iy-1;row<=iy+1;row++)for(let col=ix-1;col<=ix+1;col++){
    for(let key=this.head[row*this.width+col];key;key=this.next[key-1]){
     const j=key-1;if(j<=i)continue;
     const rx=x-this.x[j],ry=y-this.y[j],d2=rx*rx+ry*ry;
     if(d2>1.1 || d2<1e-12)continue;
     if(used===pairs.length){
      this.pairs=new Int32Array(used*2);this.pairs.set(pairs);pairs=this.pairs;
     }
     pairs[used++]=j;
    }
   }
   this.pairEnds[i]=used;
  }
  for(let sweep=0;sweep<2;sweep++){
   let changes=0,index=0;
   for(let i=0;i<n;i++){
    const x=this.x[i],y=this.y[i],end=this.pairEnds[i];
    while(index<end){
      const j=pairs[index++],rx=x-this.x[j],ry=y-this.y[j],d2=rx*rx+ry*ry;
      // Keeping both steps on opposite sides of the initial separating plane
      // protects the full interpolation, even when neighbours turn at a corner.
      const dot=rx*(this.dx[i]-this.dx[j])+ry*(this.dy[i]-this.dy[j]);
      const distance=Math.sqrt(d2),ahead=(rx*this.ux[i]+ry*this.uy[i])/distance;
      const personalSpace=.70+.12*ahead*ahead;
      const gap=personalSpace*distance-d2-dot;
      if(gap<=0)continue;
      const push=gap*.52/d2;
      this.dx[i]+=rx*push;this.dy[i]+=ry*push;this.dx[j]-=rx*push;this.dy[j]-=ry*push;
      changes++;
    }
   }
   for(let i=0;i<n;i++)this.constrain(i);
   if(!changes)break;
  }
  // Remaining contacts travel together for this step. A common translation
  // preserves their separation without passing a stop backwards through a crowd.
  for(let i=0;i<n;i++){
   this.corrections[i]=0;this.owner[i]=this.tail[i]=i;this.weight[i]=1;this.member[i]=-1;this.queue[i]=i;this.queued[i]=1;
  }
  let front=0,back=0,pending=n;
  const queue=i=>{
   if(this.queued[i])return;
   this.queue[back]=i;back=(back+1)%n;pending++;this.queued[i]=1;
  };
  const moveTogether=(root,dx,dy)=>{
   for(let j=root;j>=0;j=this.member[j]){
    this.dx[j]=dx;this.dy[j]=dy;queue(j);
   }
  };
  do{
   while(pending){
    const i=this.queue[front];front=(front+1)%n;pending--;this.queued[i]=0;
    const x=this.x[i],y=this.y[i],reach=minimum+.002+stride;
    const x0=Math.floor(Math.min(x,x+this.dx[i])-reach-this.ox),x1=Math.floor(Math.max(x,x+this.dx[i])+reach-this.ox);
    const y0=Math.floor(Math.min(y,y+this.dy[i])-reach-this.oy),y1=Math.floor(Math.max(y,y+this.dy[i])+reach-this.oy);
    for(let r=y0;r<=y1;r++)for(let c=x0;c<=x1;c++)for(let k=this.head[r*this.width+c];k;k=this.next[k-1]){
     const j=k-1;
     let a=this.owner[i],b=this.owner[j];if(a===b)continue;
     const rx=x-this.x[j],ry=y-this.y[j],vx=this.dx[i]-this.dx[j],vy=this.dy[i]-this.dy[j];
     const dot=rx*vx+ry*vy;if(dot>=0)continue;
     const t=Math.min(1,-dot/(vx*vx+vy*vy));
     if((rx+t*vx)**2+(ry+t*vy)**2>=(minimum+.00035)**2)continue;
     if(this.corrections[i]<80 && this.corrections[j]<80 && this.weight[a]===1 && this.weight[b]===1){
      // Transfer only the closing component of velocity. If a kerb prevents
      // one person yielding, the other takes the remainder around that shoulder.
      const dd=rx*rx+ry*ry,need=(minimum+.004)*Math.sqrt(dd)-dd-dot;
      if(need>0){
       const push=.55*need/dd;
       this.dx[i]+=rx*push;this.dy[i]+=ry*push;this.constrain(i);
       const gap=(minimum+.004)*Math.sqrt(dd)-dd-rx*(this.dx[i]-this.dx[j])-ry*(this.dy[i]-this.dy[j]);
       if(gap>0){this.dx[j]-=rx*gap/dd;this.dy[j]-=ry*gap/dd;this.constrain(j)}
       this.corrections[i]++;this.corrections[j]++;queue(i);queue(j);continue;
      }
     }
     if(this.weight[a]<this.weight[b])[a,b]=[b,a];
     const total=this.weight[a]+this.weight[b],f=this.weight[b]/total;
     let dx=this.dx[a]+(this.dx[b]-this.dx[a])*f,dy=this.dy[a]+(this.dy[b]-this.dy[a])*f;
     this.member[this.tail[a]]=b;this.tail[a]=this.tail[b];this.weight[a]=total;
     for(let m=b;m>=0;m=this.member[m])this.owner[m]=a;
     for(let m=a;m>=0;m=this.member[m]){
      const along=dx*this.ux[m]+dy*this.uy[m];
      const cell=this.cell(this.x[m],this.y[m]);
      if(along<1e-8*Math.hypot(dx,dy) || this.deck[cell] && dx*this.deckX+dy*this.deckY<0){dx=dy=0;break}
      const mx=this.x[m],my=this.y[m];
      while(this.clearance(mx+dx,my+dy)<.001 || this.clearance(mx+dx*.5,my+dy*.5)<.001){
       if(Math.abs(dx)+Math.abs(dy)<1e-8){dx=dy=0;break}
       dx*=.5;dy*=.5;
      }
     }
     moveTogether(a,dx,dy);
    }
   }
   this.occupancy.set(this.density);
   for(let bin=0;bin<this.bins.length;bin++)for(let k=this.bins[bin];k;k=this.order[k-1]){
    const i=k-1,x=this.x[i],y=this.y[i];let dx=this.dx[i],dy=this.dy[i];
    if(this.reserve(x,y,x+dx,y+dy))continue;
    while(!this.reserve(x,y,x+dx,y+dy)){dx*=.5;dy*=.5}
    moveTogether(this.owner[i],dx,dy);
   }
  }while(pending);
  for(let i=0;i<n;i++){
   const actual=this.dx[i]*this.ux[i]+this.dy[i]*this.uy[i];
   const delay=Math.max(0,1-actual/Math.max(.00001,this.effort[i]));
   this.blocked[i]=this.blocked[i]*.65+delay*.35;
  }
 }
 constrain(i){
  const ux=this.ux[i],uy=this.uy[i],x=this.x[i],y=this.y[i];
  let dx=this.dx[i],dy=this.dy[i];
  const along=Math.min(1.4*travelTime,Math.max(0,dx*ux+dy*uy)),side=dy*ux-dx*uy;
  const limit=along*.40+travelTime*.19,across=Math.min(limit,Math.max(-limit,side));
  const forward=Math.max(along,Math.abs(across)*.5);
  dx=forward*ux-across*uy;dy=forward*uy+across*ux;
  const free=this.clearance(x+dx,y+dy);
  if(free<.025){
   const gx=this.clearance(x+.3,y)-this.clearance(x-.3,y),gy=this.clearance(x,y+.3)-this.clearance(x,y-.3);
   const length=Math.hypot(gx,gy)||1;
   dx+=gx/length*(.025-free);dy+=gy/length*(.025-free);
   const distance=Math.hypot(dx,dy);if(distance>stride){dx*=stride/distance;dy*=stride/distance}
  }
  if(dx*ux+dy*uy<1e-8*Math.hypot(dx,dy) ||
     this.deck[this.cell(x,y)] && dx*this.deckX+dy*this.deckY<0){dx=dy=0}
  // The full endpoint was already sampled unless a wall or direction
  // correction changed it. After halving, the old midpoint is the endpoint.
  let endpoint=free<.025 || (dx===0 && dy===0) ? this.clearance(x+dx,y+dy) : free;
  while(true){
   const midpoint=this.clearance(x+dx*.5,y+dy*.5);
   if(endpoint>=.001 && midpoint>=.001)break;
   endpoint=midpoint;
   if(Math.abs(dx)+Math.abs(dy)<1e-8){dx=dy=0;break}
   dx*=.5;dy*=.5;
  }
  this.dx[i]=dx;this.dy[i]=dy;
 }
 commit(){
  for(let i=0;i<this.count;i++){this.x[i]+=this.dx[i];this.y[i]+=this.dy[i];this.dx[i]=this.dy[i]=0}
  this.index();
  for(let i=0;i<this.count;i++)if(this.arrived[i]){
   this.placeIn(this.entries);const x=this.px,y=this.py;
   if(this.r()*255>=this.placement[this.cell(x,y)])continue;
   if(this.clearance(x,y)<.02||this.density[this.zoneAt(x,y)]>=limit||!this.spaceFor(x,y,i,false))continue;
   const cell=this.cell(this.x[i],this.y[i]);let key=this.head[cell],prev=0;
   while(key!==i+1){prev=key;key=this.next[key-1]}
   if(prev)this.next[prev-1]=this.next[i];else this.head[cell]=this.next[i];
   this.density[this.zoneAt(this.x[i],this.y[i])]--;
   this.arrived[i]=0;this.blocked[i]=0;this.x[i]=x;this.y[i]=y;this.insert(i);
  }
 }
 // A double just below a busy zone boundary can round onto the next zone
 // in WebGL. Keep both rendered endpoints on the side that reserved the space.
 renderCoordinate(value,origin){
  const rounded=Math.fround(value);
  if(Math.floor((rounded-origin)/zone)===Math.floor((value-origin)/zone))return rounded;
  if(rounded===0)return Math.sign(value)*2**-149;
  this.rounded[0]=rounded;
  this.roundedBits[0]+=Math.sign(rounded)*Math.sign(value-rounded);
  return this.rounded[0];
 }
 frame(buffer){
  // A transferred buffer belongs exclusively to this worker until posted back.
  // Round new storage up so a few extra signatures can reuse the same pair.
  const size=this.count*16;
  if(!buffer || buffer.byteLength<size)buffer=new ArrayBuffer(Math.ceil(size/65536)*65536);
  const data=new Float32Array(buffer,0,this.count*4);
  for(let i=0,j=0;i<this.count;i++,j+=4){
   const x=this.renderCoordinate(this.x[i],this.ox),y=this.renderCoordinate(this.y[i],this.oy);
   data[j]=x;data[j+1]=y;
   data[j+2]=this.renderCoordinate(this.x[i]+this.dx[i],this.ox)-x;
   data[j+3]=this.renderCoordinate(this.y[i]+this.dy[i],this.oy)-y;
  }
  return data;
 }
}

// A small margin ahead of the displayed date keeps the edge organic.
// Chunk changes avoid reallocating and reindexing on every small increase.
export function playbackSize(count,available){
 const chunk=count<4096?512:4096;
 return Math.max(count,Math.min(available,Math.ceil((count*1.2+256)/chunk)*chunk));
}

export class PlaybackCrowd extends StreetCrowd {
 constructor(live,id,seed){
  super(null,id,null,live);
  this.seed=seed;
  this.cursor=0;
 }
 populate(target){
  if(target<this.count){
   // Seeking backwards restarts from the same radial distribution.
   this.count=this.cursor=0;this.index();
  }
  this.grow(target);
  while(this.count<target && this.cursor<this.seed.length){
   const j=this.cursor,x=this.seed[j],y=this.seed[j+1];
   this.cursor+=4;
   // Earlier walkers may have moved into the next arrival's spot.
   if(this.density[this.zoneAt(x,y)]>=limit || !this.spaceFor(x,y,-1,false,minimum))continue;
   const i=this.count++;
   this.x[i]=x;this.y[i]=y;this.dx[i]=this.dy[i]=0;
   this.blocked[i]=this.arrived[i]=0;this.speed[i]=.997+.006*this.r();
   this.insert(i);
  }
  // Only near the live total can the seed run out of free positions.
  if(this.count<target)this.resize(target);
 }
}

if(typeof WorkerGlobalScope!=='undefined' && self instanceof WorkerGlobalScope){
 let geography,crowd,generation,lastTarget,playback;
 self.onmessage=({data:m})=>{
  // Prepare immutable geography in parallel with scenery setup.
  if(m.flow){geography=new StreetCrowd(m.flow,null,m.bridge);return}
  const initial=generation!==m.generation;
  if(initial){generation=m.generation;crowd=new StreetCrowd(null,m.id,null,geography);lastTarget=0}
  if(m.historical){
   if(m.seed)playback=new PlaybackCrowd(crowd,m.id,m.seed);
   else playback.commit();
   if(playback.count!==m.count)playback.populate(m.count);
   playback.advance();
   const frame=playback.frame(m.recycle);
   self.postMessage({generation,view:m.view,target:m.count,advance:m.advance,frame},[frame.buffer]);
   return;
  }
  playback=null;
  if(m.advance&&!initial)crowd.commit();
  if(m.count!==lastTarget||crowd.count<m.count){
   const budget=initial?5000000:m.count-lastTarget>2000?500000:16000;
   const smallIncrease=!initial&&m.count>lastTarget&&m.count-lastTarget<=128;
   crowd.resize(m.count,!initial&&!m.advance,budget,smallIncrease);
  }
  if(m.advance||initial)crowd.advance();
  lastTarget=m.count;
  const frame=crowd.frame(m.recycle);
  self.postMessage({generation,view:m.view,target:m.count,advance:m.advance,frame},[frame.buffer]);
 };
}
