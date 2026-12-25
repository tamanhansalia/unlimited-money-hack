// A 12-column indexed sunset. Follow row eight from raw samples to packets
// and back, then try the same operation on a row with no adjacent repeats.
import {ctx as c, bg, view, label, line, disk, ease, lerp, canvas} from './stage.js';
const ink='#182242', paper='#faf5e5', blue='#1559ee', orange='#ff681f', green='#047358';
const palette = { B:blue,O:orange,Y:'#ffd151',A:'#ffe69b',S:'#9bddff',W:'#fffcf2',
  D:ink, M:'#4857ae', L:'#799bf9', F:'#fd9567', T:'#40c6dc' };
const picture = [
  'SSSSSSSSSSSS',
  'SSWWSSSSYYSS',
  'SWWWWSAYYYYF',
  'AAAAAAAYYYYA',
  'FFLLFFFFYYFL',
  'LMMMLLLFLLLM',
  'MMDDMMMLLMMM',
  'BBBBBBBBOOOO',
  'BTTTBTBOOOOY',
  'BBBBBOOOOYYY',
];
const cx=516, x=j=>cx+(j-5.5)*71;
const sheet=canvas(1080,1920,g=>{
  g.fillStyle=paper;g.fillRect(0,0,1080,1920);
  for(let y=2;y<1920;y+=31)for(let x=2;x<1080;x+=31)disk(g,x,y,1.36,'#41381a26');
});
function block(x,y,w,h,color,r=0) {
  c.fillStyle=color;c.beginPath();c.roundRect(x-w/2,y-h/2,w,h,r);c.fill();
}
function tile(x,y,size,color) {
  if(size<1)return;
  block(x,y+size*.08,size,size,ink,3);
  block(x,y,size,size,color,3);
  block(x,y-size*.42,size-2,size*.12,'#ffffff38');
}
function stamp(text,x,y,w,color=ink){
  block(x+5,y+6,w,80,ink,6);block(x,y,w,80,color,6);
  label(text,x,y+1,43,paper,'Mono',w-26);
}
function art(p,extract,t) {
  const unit=61+6*ease(0,.92,p);
  const mid=864;
  c.save();
  c.globalAlpha=1-extract;
  block(cx+13,mid+15,unit*12+34,unit*10+34,ink,5);
  block(cx,mid,unit*12+26,unit*10+26,'#fffef7',5);
  for(let row=0;row<picture.length;row++) {
    if(row===7)continue;
    for(let j=0;j<12;j++){
      const color=palette[picture[row][j]];
      block(cx+(j-5.5)*unit,mid+(row-4.5)*unit,unit+.8,unit+.8,color);
    }
  }
  for(let j=0;j<3;j++){
    const px=cx+(j*2-4.9)*unit,py=mid+unit*(3.16+.74*(j%2));
    block(px+7*Math.sin(t*3+j),py,unit*.59,unit*.11,'#f9fffcb0');
  }
  c.restore();
  const y=lerp(mid+2.5*unit,684,extract);
  const stride=lerp(unit,71,extract);
  if(extract>0)block(cx,y,12*stride+21,stride+22,ink,6);
  for(let j=0;j<12;j++){
    block(cx+(j-5.5)*stride,y,stride+.6-extract*8,stride-extract*8,palette[picture[7][j]]);
  }
}
function bracket(l,r,y,color,amount) {
  const end=lerp(l,r,amount);
  line([[l,y-18],[l,y],[end,y],[end,y-18]],color,6);
}
function packet(x,y,n,color,scale,showNames) {
  if(scale<.01)return;
  c.save();c.translate(x,y);c.scale(scale,scale);
  block(7,8,250,132,ink,6);block(0,0,250,132,ink,6);
  block(-59,0,115,115,'#fffdf4',2);block(59,0,115,115,color,2);
  label(n,-59,1,79,ink,'Tight');
  if(showNames){
    label('COUNT',-62,-108,29,ink,'Mono');label('COLOR',65,-108,29,ink,'Mono');
  }
  c.restore();
}
export function frame(t,i,p,u,s) {
  view(0,0,10);
  bg.drawImage(sheet,0,0);
  const colors=picture[7].split('').map(key=>palette[key]);
  // Small, stepped progress marks echo the twelve-pixel motif.
  for(let j=0;j<7;j++)block(cx+(j-3)*35,242,25,13,j<=i?ink:'#dfdaca');
  label('PIXEL COMPRESSION',cx,307,34,green,'Mono',816,'center',.10);
  label(s.headline,cx,407+16*(1-ease(0,.15,p)),96,ink,'Tight',856);
  if(i===0){art(p,0,t);return;}
  if(i===1){
    const k=ease(.06,.38,p);
    art(1,k,t);
    if(k>.65){
      c.save(); c.globalAlpha=ease(.33,.46,p);
      for(let j=0;j<12;j++)if(p>.32+j*.024)label(String(j+1),x(j),592,34,ink,'Mono');
      bracket(90,942,798,ink,ease(.36,.63,p));
      label('12 pixels',cx,923,119,ink,'Tight');
      if(p>.58)stamp('12 bytes',cx,1080,303,blue);
      c.restore();
    }
    return;
  }
  if(i===2||i===3||i===4){
    const count=i===2?12*ease(.03,.73,p):12;
    const restore=i===4?ease(.04,.77,p)*13:0;
    const raw=i===4?0:i===3?1:ease(.88,1,p);
    for(let j=0;j<12;j++){
      const delay=i===4?ease(j,j+1,restore):1;
      const pulse=i===2?Math.exp(-((count-j-.5)**2)*2):0;
      const y=684-25*pulse;
      block(x(j),684,63,63,'#1c253b1c',4);
      tile(x(j),lerp(960,y,delay),62*delay,colors[j]);
      if(i===2&&j<count)label(String(j<8?j+1:j-7),x(j),590,40,ink,'Mono');
    }
    if(i===2){
      bracket(95,651,791,blue,Math.min(1,count/8));
      if(count>8)bracket(666,937,791,orange,(count-8)/4);
      c.save();c.globalAlpha=1-raw;
      if(count>=8)stamp('8 BLUE',369,921,280,blue);
      if(count>=12)stamp('4 ORANGE',802,921,282,'#c7450c');
      c.restore();
    }
    if(i===3||i===4){
      label(i===4?'RECONSTRUCTED ROW':'12 BYTES',cx,566,35,ink,'Mono');
      for(const x of [370,782]){
        const sign=i===3?1:-1;
        line([[x,760],[x,826]],ink,5);
        line([[x-14,793+15*sign],[x,793+33*sign],[x+14,793+15*sign]],ink,5);
      }
    }
    const q=i===4?1:raw;
    packet(370,1004,'8',blue,q,i===3);packet(782,1004,'4',orange,q,i===3);
    if(i===3&&p>.36)stamp(p<.59?'2 + 2 bytes':'4 bytes',cx,1194,351,green);
    if(i===4&&restore>=12)stamp('12 / 12 match',cx,1194,422,green);
    return;
  }
  const runs=i===5?ease(.06,.38,p):1, copies=i===5?ease(.4,.81,p):1;
  label('12 PIXELS',cx,568,37,ink,'Mono');
  for(let j=0;j<12;j++){
    const flip=ease(j,j+1,runs*12);
    const col=j%2?orange:blue;
    tile(x(j),677-40*Math.sin(Math.PI*flip),62,flip<.5?colors[j]:col);
    const k=ease(j,j+1,copies*12);
    if(k>0){
      line([[x(j),738],[x(j),798]],'#18224266',4);
      const yy=lerp(746,918,k);
      block(x(j),yy,62,132,ink,4);
      block(x(j),yy-31,52,57,'#fffef8');
      block(x(j),yy+31,52,57,col);
      label('1',x(j),yy-31,41,ink,'Mono');
    }
  }
  if(i===5&&copies===1)stamp('12 runs',cx,1143,310);
  if(i===6){
    label('12 × 2 = 24 bytes',cx,1118,84,'#ae3816','Tight');
    if(p>.37)label('Long runs save space.',cx,1224,50,green,'Tight');
  }
}
