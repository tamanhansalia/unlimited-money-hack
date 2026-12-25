// The large near side and the overhead Moon share one orbital angle. The
// orthographic projection keeps the terminator circular at the limb.
import { T, scene, mesh, view, ctx as c, bg, ease, lerp, label, line, glow, gradient, rng, disk, canvas } from './stage.js';

const loader = new T.TextureLoader();
const [moon, earth, clouds] = await Promise.all(['moon_albedo.jpg','earth_day.jpg','earth_clouds.png']
  .map(file => loader.loadAsync('./' + file)));
const tau = 2 * Math.PI;
const gold = '#ffdb8f', silver = '#bfe1ff';
function globe(map, planet = false) {
  const uniforms = {
    surface: {value: map}, clouds: {value: clouds}, planet: {value: planet},
    pos: {value: new T.Vector3()}, sun: {value: new T.Vector3()}, meridian: {value: .5}
  };
  const obj = mesh(scene, new T.PlaneGeometry(2, 2), new T.ShaderMaterial({
    transparent: true, depthTest: false, depthWrite: false, uniforms,
    vertexShader: `
      varying vec2 xy;
      uniform vec3 pos;
      void main() {
        xy=position.xy;
        vec2 mid=(pos.xy/vec2(540.,960.)-1.)*vec2(1.,-1.);
        gl_Position=vec4(mid + pos.z*xy/vec2(540.,960.),0.,1.);
      }`,
    fragmentShader: `
      varying vec2 xy;
      uniform vec3 pos, sun;
      uniform sampler2D surface, clouds;
      uniform float meridian;
      uniform bool planet;
      void main() {
        float r=length(xy);
        if (r>1.) discard;
        vec3 n=vec3(xy,sqrt(max(0.,1.-r*r)));
        vec2 uv=vec2(fract(meridian+atan(n.x,n.z)/6.2831853),.5+asin(n.y)/3.14159265);
        vec3 rock=texture2D(surface,uv).rgb;
        float lit=dot(n,sun);
        float rim=pow(1.-n.z,3.);
        vec3 rgb;
        if (planet) {
          vec3 sea=rock*vec3(1.,1.45,1.8)+vec3(.03,.14,.25);
          sea=mix(sea,vec3(1.),.68*texture2D(clouds,uv).r);
          rgb=sea*(.18+1.07*sqrt(max(0.,lit)))+vec3(.22,.55,1.)*rim;
        } else {
          vec3 shadow=vec3(.027,.048,.088)+rock*vec3(.10,.15,.22);
          vec3 day=(rock*1.32+.08)*vec3(1.05,1.01,.96)*(.42+.69*pow(max(0.,lit),.38));
          rgb=mix(shadow,day,smoothstep(-.007,.013,lit))+rim*vec3(.09,.12,.18);
        }
        gl_FragColor=vec4(rgb,smoothstep(0.,1.,(1.-r)*pos.z));
      }`
  }));
  obj.frustumCulled = false;
  return (x,y,r,angle,meridian=.5) => {
    uniforms.pos.value.set(x,y,r);
    uniforms.sun.value.set(Math.sin(angle),0,-Math.cos(angle));
    uniforms.meridian.value=meridian;
    obj.visible=r>1;
  };
}
const main = globe(moon), overhead = globe(moon), home = globe(earth,true);
const rand=rng(983);
const sky=canvas(1200,2040,(g,w,h)=>{
  g.fillStyle=gradient(g,0,h,['#030711','#0a182e','#060910']); g.fillRect(0,0,w,h);
  for(let j=0;j<65;j++){
    const x=rand()*w;
    glow(g,x,1190-.69*x+rand()*270,120+rand()*250,j%2?'#536fa412':'#725ba710');
  }
  for(let j=0;j<2400;j++){
    const x=rand()*w,y=rand()*h,r=.35+Math.pow(rand(),6)*1.57;
    if(r>1.65)glow(g,x,y,11,'#98ceff75');
    g.globalAlpha=.24+.73*rand();
    disk(g,x,y,r,j%5?'#e6f3ff':'#ffe7ce');
  }
});
function ring(x,y,r,alpha,w=2){
  c.beginPath();c.arc(x,y,r,0,tau);c.strokeStyle=alpha;c.lineWidth=w;c.stroke();
}
export function frame(t,i,p,u,s) {
  view(0,0,10);
  bg.drawImage(sky,-58+22*Math.sin(t*.077),-56+30*Math.cos(t*.07));
  const split=i===0?0:i===1?ease(.06,.38,p):1;
  const a=[.82, .82*(1-ease(.42,1,p)),0,.84*ease(.02,.88,p),
    lerp(.84,tau/4,ease(0,.60,p)),lerp(tau/4,tau/2,ease(0,.61,p)),
    lerp(tau/2,tau-.86,ease(0,.71,p))][i];
  const x=516, y=lerp(852,653,split);
  const r=lerp(i===0?391-52*ease(0,.8,p):339,184,split);
  glow(bg,x,y,r*1.64,'#84bcff46');
  glow(bg,x+Math.sin(a)*r*.7,y,r*1.32,'#ffe6b52b');
  main(x,y,r,a);
  ring(x,y,r+1,'#c0ddff38');
  label('L U N A R   P H A S E S',x,272,33,gold,'Mono');
  label(s.headline,x,369+16*(1-ease(0,.1,p)),94,'#fff9ef','Tight',884);
  const cy=1068, radius=164, mx=x+radius*Math.cos(a), my=cy-radius*Math.sin(a);
  home(x,cy,56*split,tau/4,.38+t*.018);
  overhead(mx,my,32*split,tau/4,.5-a/tau);
  if(!split)return;
  c.globalAlpha=bg.globalAlpha=split;
  label('FROM',201,633,34,silver,'Mono');label('EARTH',201,674,36,silver,'Mono');
  line([[273,652],[307,652]],silver,2);
  glow(bg,1220,cy,515,'#ffc66461');
  glow(bg,x,cy,104,'#268afab2');
  c.save(); c.beginPath(); c.rect(0,0,1080,1920); c.moveTo(mx+32,my); c.arc(mx,my,32,0,tau); c.clip('evenodd');
  ring(x,cy,radius,'#adc9f688',3);
  c.beginPath();c.arc(x,cy,radius,0,-a,true);c.strokeStyle=gold;c.lineWidth=4;c.stroke();
  c.setLineDash([6,9]);line([[x,cy],[mx,my]],silver,3);c.setLineDash([]);
  c.restore();
  ring(mx,my,39,'#ffde95a6');
  for(const j of [-1,0,1]){
    const yy=cy+j*43;
    const ray=bg.createLinearGradient(720,0,1080,0);
    ray.addColorStop(0,'#ffcc6200');ray.addColorStop(1,'#ffc9748c');
    line([[715,yy],[1080,yy]],ray,3,bg);
    const tip=774+116*(1-(t*.85%1));
    line([[tip+15,yy-9],[tip,yy],[tip+15,yy+9]],gold,4);
  }
  label('SUNLIGHT',844,cy-103,33,gold,'Mono');
  label('FROM',201,cy-19,34,silver,'Mono');label('ABOVE',201,cy+22,36,silver,'Mono');
  line([[273,cy],[307,cy]],silver,2);
  label('Diagram not to scale',x,1471,24,'#9eacc4','Mono');
}
