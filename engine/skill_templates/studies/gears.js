// A 2:1 external spur pair. Pitch circles touch along a fixed line of centres.
import {T, ctx as c, bg, light, group, mesh, box, plate, metal, label, line, disk, screen, view, gradient, glow, ease, lerp} from './stage.js';
const tau = Math.PI * 2, axis = -0.79, mod = 0.108;
const brass = metal(0xf5a032, .73, .245), steel = metal(0xa9bfd3,.83,.28);
const edge = metal(0x496073,.89,.24), hub = metal(0x192431,.74,.29);
const lemon = '#ffca56', mint = '#8cfcf0';
light(0xfff2d9,2.6,-6,6,9,true);
light(0xafd8ff,2.5,5,-4,4);
light(0xffab46,2.6,3,6,-2);
const rig = group();
const travel = (r,a) => [r*Math.cos(a),r*Math.sin(a)];
const cyl = (g,r,z,depth,mat) => {
  const part = mesh(g,new T.CylinderGeometry(r,r,depth,80),mat,0,0,z);
  part.rotation.x=Math.PI/2;
  part.castShadow=part.receiveShadow=true;
  return part;
};
function spur(teeth, offset, mat, mark) {
  const g = group(rig);
  const R = teeth*mod/2, root = R-mod*1.25, tip = R+mod;
  const alpha = 20*Math.PI/180, base = R*Math.cos(alpha);
  const inv = a => Math.tan(a)-a;
  const flank = r => Math.PI/(2*teeth) + inv(alpha) - inv(Math.acos(Math.min(1,base/r))) - 0.0025;
  const shape = new T.Shape();
  for (let j=0;j<teeth;j++) {
    const a = j*tau/teeth;
    const first = travel(root,a-flank(root)-.009);
    if (!j) shape.moveTo(...first); else shape.lineTo(...first);
    for (const sign of [-1,1]) {
      for (let k=0;k<=7;k++) {
        const r=lerp(Math.max(root,base),tip,sign<0?k/7:1-k/7);
        shape.lineTo(...travel(r,a+sign*flank(r)));
      }
    }
    shape.lineTo(...travel(root,a+flank(root)+.009));
  }
  shape.closePath();
  const count=teeth===16?5:7;
  for(let n=0;n<count;n++){
    const hole=new T.Path();
    hole.absarc(...travel(.592*R,tau*n/count), R*(teeth===16?.135:.167),0,tau,true);
    shape.holes.push(hole);
  }
  const wheel=plate(g,shape,.28,.005,mat,0,0,-.14);
  wheel.castShadow=wheel.receiveShadow=true;
  cyl(g,.313*R,.17,.108,mat);
  cyl(g,.245*R,.235,.056,hub);
  cyl(g,.186*R,.265,.055,edge);
  const bolt=mesh(g,new T.CylinderGeometry(.119*R,.119*R,.075,6),steel,0,0,.31);
  bolt.rotation.x=Math.PI/2;
  for(const r of [.344,.792]) mesh(g,new T.TorusGeometry(r*R,.011,8,96),edge,0,0,.14);
  const pin = group(g);
  pin.rotation.z=Math.PI/count;
  box(pin,.464*R,.075,.012,.005,new T.MeshBasicMaterial({color:mark}),.61*R,0,.153);
  mesh(pin,new T.SphereGeometry(.074,24,16),new T.MeshBasicMaterial({color:mark}),.82*R,0,.168);
  g.position.set(...travel(offset,axis),0);
  const basePlate=group(rig);
  basePlate.position.copy(g.position);
  cyl(basePlate,.87*R,-.34,.16,hub);
  cyl(basePlate,.69*R,-.245,.04,edge);
  return {g,R,pin};
}
const a=spur(16,-1.728,brass,0xfff0a4), b=spur(32,.864,steel,0x3ef2ef);
const contact = travel(-.864,axis);
function arc(pt,r,start,angle,color,w) {
  c.beginPath();
  c.arc(...pt,r,start,start+angle,angle<0);
  c.strokeStyle=color; c.lineWidth=w; c.lineCap='round'; c.stroke();
}
function badge(text,x,y,color){
  c.save();c.shadowColor='#000'; c.shadowBlur=12;
  c.fillStyle='#0c1929e8';c.beginPath();c.roundRect(x-122,y-39,244,78,20);c.fill();
  label(text,x,y+2,40,color,'Tight',216);
  c.restore();
}
export function frame(t,i,p,u,s) {
  bg.fillStyle=gradient(bg,0,1920,['#081220','#12283d','#081321']);
  bg.fillRect(0,0,1080,1920);
  glow(bg,645,943,840,'#2b637f8c');
  for(let x=0;x<1080;x+=38)for(let y=0;y<1920;y+=38)disk(bg,x,y,1.28,'#cde5ff36');
  // Finish and hold each measured rotation before starting the next.
  const spins = [2*p,2+.45*p,2.45+1.55*p,4+ease(.055,.87,p),5+ease(.43,.92,p),6+.32*p,6.32+2*p][i];
  a.g.rotation.z = axis - tau*spins;
  b.g.rotation.z = axis + Math.PI + Math.PI/32 + Math.PI*spins;
  const inset=i===2?ease(.02,.23,p)*(1-ease(.74,1,p)):0;
  const approach=i===0 ? 1-ease(0,.35,p) : 0;
  const tilt=(i===0 || i===6) ? .24*Math.sin(p*Math.PI):0;
  const z = 21.35 - 12.6*inset - 2.4*approach;
  const tx=.03 + (contact[0]-.03)*inset, ty=-.54+(contact[1]+.54)*inset;
  view(tx+tilt*7,ty-tilt*13,z,tx,ty,0);
  const pA=screen(a.g), pB=screen(b.g), pt=screen(rig,...contact,.2);
  const r= Math.hypot(pA[0]-pB[0],pA[1]-pB[1])/3;
  for(const [part,color] of [[a,lemon],[b,mint]]) {
    const m=screen(part.pin,.82*part.R,0,.18);
    glow(c,...m,35,color+'ba'); disk(c,...m,10,'#fff');
  }
  if(i===1){
    badge('16 teeth',pA[0]+315,pA[1]-34,lemon);
    if(p>.34)badge('32 teeth',pB[0]-354,pB[1]+105,mint);
  }
  if(i===2){
    arc(pt,101,0,tau,lemon,5);
    glow(c,...pt,75,'#ffbf442e');
    badge('Contact',pt[0],pt[1]+182,'#fff');
  }
  if(i===3||i===4){
    const n=spins-4;
    for(const [P,R,k,color] of [[pA,r,n,lemon],[pB,2*r,-n/2,mint]]) {
      arc(P,R+32,0,tau,'#ffffff36',4);
      arc(P,R+32,-Math.PI/2,Math.sign(k)*tau*(Math.abs(k)>1?Math.abs(k)-1:Math.abs(k)),color,9);
    }
    badge(n<1.99?'1 turn':'2 turns',pA[0]+316,pA[1]-40,lemon);
    if(i===4)badge(n<1.99?'½ turn':'1 turn',pB[0]-364,pB[1]+112,mint);
  }
  if(i===5) {
    for(const [P,col,delay,str] of [[pA,lemon,0,'r'],[pB,mint,.22,'2r']]){
      const q=ease(delay,delay+.23,p);
      const end=[lerp(P[0],pt[0],q),lerp(P[1],pt[1],q)];
      line([P,end],'#061326',19);line([P,end],col,9);disk(c,...P,12,col);
      if(q>.85)badge(str,P[0]+(P===pA?-10:22),P[1]+(P===pA?-83:83),col);
    }
    disk(c,...pt,15,'#fff');
  }
  c.fillStyle=gradient(c,190,576,['#07111cfc','#07111ce5','#07111c00']);c.fillRect(0,0,1080,576);
  c.fillStyle=gradient(c,1155,1580,['#07111c00','#07111cb0','#07111cfa']);c.fillRect(0,1155,1080,765);
  label('G E A R   R A T I O',516,292,31,lemon,'Mono');
  label(s.headline,516,391+13*(1-ease(0,.13,p)),95,'#fcfdff','Tight',854);
  if(i===6) {
    badge('Input',711,604,lemon);
    label('OUTPUT',203,921,33,'#d8e8f0','Mono');
    badge('2× torque',203,1000,mint);badge('½ speed',203,1093,mint);
  }
}
